mod common;

use std::time::Duration;

use chrono::{NaiveDate, NaiveDateTime, TimeDelta};
use serde_json::Value;

use mining_sentry_core::flow::MinuteRow;
use mining_sentry_core::parser::{Event, Frame, FrameParser};
use mining_sentry_core::pipeline::{AVG_MAX, Pipeline};
use mining_sentry_core::settings::{Settings, SpeedMode};
use mining_sentry_core::units::{TimeBase, Unit};

use common::{load, num};

/// Relative closeness, with an absolute floor for values near zero.
fn rel(a: f64, b: f64, tol: f64, floor: f64) -> bool {
    (a - b).abs() <= (tol * b.abs()).max(floor)
}

fn wall0() -> NaiveDateTime {
    NaiveDate::from_ymd_opt(2026, 12, 10)
        .unwrap()
        .and_hms_opt(10, 0, 0)
        .unwrap()
}

fn wall_at(start: NaiveDateTime, t: f64) -> NaiveDateTime {
    start + TimeDelta::from_std(Duration::from_secs_f64(t)).unwrap()
}

/// A frame of `res` x `res` distances, all `mm`.
fn flat(sensor: u8, res: u8, mm: f32) -> Frame {
    let r = usize::from(res);
    Frame {
        sensor,
        res,
        values: vec![mm; r * r],
    }
}

fn pipeline() -> Pipeline {
    Pipeline::new(&Settings::default(), 3, 4, wall0())
}

#[test]
fn pipeline_matches_the_flow_vector() {
    let vectors = load("flow");
    let case = &vectors["cases"][0];
    let input = &case["input"];
    let expected = &case["expected"];

    let settings = Settings {
        belt_height_mm: num(&input["H"]),
        spacing_mm: num(&input["W"]),
        units: Unit::parse(input["unit"].as_str().unwrap()).unwrap(),
        time_base: match input["tbase"].as_str().unwrap() {
            "min" => TimeBase::Min,
            "h" => TimeBase::Hour,
            other => panic!("unknown time base {other}"),
        },
        ..Settings::default()
    };
    let n = num(&input["n"]) as usize;
    let start =
        NaiveDateTime::parse_from_str(input["start_wall"].as_str().unwrap(), "%Y-%m-%dT%H:%M:%S")
            .unwrap();
    let matrices: Vec<Vec<f32>> = input["frames"]
        .as_array()
        .unwrap()
        .iter()
        .map(|m| {
            m.as_array()
                .unwrap()
                .iter()
                .flat_map(|row| row.as_array().unwrap().iter().map(|v| num(v) as f32))
                .collect()
        })
        .collect();

    let mut p = Pipeline::new(&settings, n, 4, start);
    let mut parser = FrameParser::new();
    let mut rows: Vec<MinuteRow> = Vec::new();
    let steps = input["steps"].as_array().unwrap();
    let want = expected["steps"].as_array().unwrap();
    assert_eq!(steps.len(), want.len());

    for (k, (step, exp)) in steps.iter().zip(want).enumerate() {
        let t = num(&step["t"]);
        if let Some(v) = step.get("set_speed") {
            p.set_speed(num(v));
        }
        if let Some(v) = step.get("speed_mode") {
            p.set_speed_mode(SpeedMode::parse(v.as_str().unwrap()).unwrap(), t);
        }
        if let Some(v) = step.get("density") {
            p.set_density(Some(num(v)));
        }
        if let Some(v) = step.get("line") {
            match parser.feed_line(v.as_str().unwrap()) {
                Some(Event::Speed { mm_s, spread }) => p.push_speed(mm_s, spread, t),
                other => panic!("step {k}: expected a speed line, got {other:?}"),
            }
        }
        for f in step["frames"].as_array().unwrap() {
            let sensor = f[0].as_u64().unwrap() as u8;
            let idx = f[1].as_u64().unwrap() as usize;
            let frame = Frame {
                sensor,
                res: 8,
                values: matrices[idx].clone(),
            };
            p.push_frame(frame, t);
        }
        rows.extend(p.tick(t, wall_at(start, t)));
        p.render(t);

        let flow = num(&exp["flow_mm3s"]);
        assert!(
            rel(p.flow_mm3s, flow, 1e-6, 1e-3),
            "step {k}: flow {} != {flow}",
            p.flow_mm3s
        );
        let total = num(&exp["total_mm3"]);
        assert!(
            rel(p.integrator.total_mm3, total, 1e-6, 1e-3),
            "step {k}: total {} != {total}",
            p.integrator.total_mm3
        );
        let live = num(&exp["live_s"]);
        assert!(
            (p.integrator.total_live_s - live).abs() <= 1e-9,
            "step {k}: live {} != {live}",
            p.integrator.total_live_s
        );
        let used = num(&exp["speed_used"]);
        if used == 2000.0 || used == 1500.0 || used == 0.0 {
            assert_eq!(p.speed.used(), used, "step {k}: speed");
        } else {
            assert!(
                rel(p.speed.used(), used, 1e-6, 0.0),
                "step {k}: speed {} != {used}",
                p.speed.used()
            );
        }
        assert_eq!(
            p.speed.no_speed_text(),
            exp["no_speed_text"].as_str().unwrap(),
            "step {k}: no speed text"
        );
    }

    let want_rows = expected["minute_rows"].as_array().unwrap();
    assert_eq!(rows.len(), want_rows.len());
    for (row, w) in rows.iter().zip(want_rows) {
        let minute =
            NaiveDateTime::parse_from_str(w["minute"].as_str().unwrap(), "%Y-%m-%dT%H:%M:%S")
                .unwrap();
        assert_eq!(row.minute, minute);
        assert!(rel(row.vol_m3, num(&w["vol_m3"]), 1e-6, 0.0), "{row:?}");
        assert!((row.live_s - num(&w["live_s"])).abs() <= 1e-9, "{row:?}");
        assert!(
            rel(row.speed_mms, num(&w["speed_mms"]), 1e-6, 0.0),
            "{row:?}"
        );
        match &w["mass_t"] {
            Value::Null => assert_eq!(row.mass_t, None, "{row:?}"),
            v => assert!(rel(row.mass_t.unwrap(), num(v), 1e-6, 0.0), "{row:?}"),
        }
        assert!(
            (row.centre_mm.unwrap() - num(&w["centre_mm"])).abs() <= 1e-4,
            "{row:?}"
        );
        assert!(
            (row.wander_mm.unwrap() - num(&w["wander_mm"])).abs() <= 1e-4,
            "{row:?}"
        );
    }
}

#[test]
fn resolution_switch_needs_three_frames() {
    let mut p = pipeline();
    let n = p.n;
    let mut t = 0.0;
    for _ in 0..3 {
        for s in 1..=3 {
            p.push_frame(flat(s, 8, 700.0), t);
        }
        p.tick(t, wall_at(wall0(), t));
        p.render(t);
        t += 0.1;
    }
    assert_eq!(p.res, 8);

    for _ in 0..2 {
        p.push_frame(flat(1, 4, 700.0), t);
        p.tick(t, wall_at(wall0(), t));
        p.render(t);
        t += 0.1;
        assert_eq!(p.res, 8);
        assert_eq!(p.zone_h.len(), n * 64);
    }

    p.push_frame(flat(1, 4, 700.0), t);
    p.tick(t, wall_at(wall0(), t));
    p.render(t);
    t += 0.1;
    assert_eq!(p.res, 4);
    assert_eq!(p.zone_h.len(), n * 16);
    assert_eq!(p.geo.res, 4);
    assert_eq!(p.surface.len(), p.geo.nx * p.geo.ny);

    p.push_frame(flat(2, 8, 700.0), t);
    p.tick(t, wall_at(wall0(), t));
    p.render(t);
    assert_eq!(p.res, 4);
    assert_eq!(p.zone_h.len(), n * 16);
}

#[test]
fn a_stale_sensor_is_not_fresh() {
    let mut p = pipeline();
    p.set_speed(2000.0);
    // Sensor 1 has one zone 790 mm tall (10 mm from the sensor): above MAX HEIGHT,
    // removed by the filter in every frame.
    let mut high = flat(1, 8, 700.0);
    high.values[9] = 10.0;
    p.push_frame(high.clone(), 0.0);
    p.push_frame(flat(2, 8, 700.0), 0.0);
    p.push_frame(flat(3, 8, 700.0), 0.0);
    p.tick(0.0, wall_at(wall0(), 0.0));
    assert!(p.fresh);

    p.tick(1.4, wall_at(wall0(), 1.4));
    assert!(p.fresh);
    assert!(p.running());
    p.tick(1.5, wall_at(wall0(), 1.5));
    assert!(!p.fresh);
    assert!(!p.running());

    for k in 2..=11 {
        let t = f64::from(k);
        p.push_frame(high.clone(), t);
        p.tick(t, wall_at(wall0(), t));
        assert!(p.fresh);
        assert!(p.running());
    }
    p.slow(11.0);
    let blocked = p.filter.blocked_zones();
    assert_eq!(blocked.len(), 1);
    assert_eq!(
        (blocked[0].sensor, blocked[0].row, blocked[0].col),
        (0, 1, 1)
    );

    p.tick(13.0, wall_at(wall0(), 13.0));
    p.slow(13.0);
    assert!(p.filter.blocked_zones().is_empty());
    assert!(!p.fresh);
}

#[test]
fn the_queue_keeps_the_last_600_frames() {
    let mut p = pipeline();
    for k in 0..1000 {
        p.push_frame(flat(1, 8, 700.0), f64::from(k) * 0.001);
    }
    assert_eq!(p.frames_total, 1000);
    assert!(p.history[0].len() <= AVG_MAX);
    p.tick(1.0, wall_at(wall0(), 1.0));
    assert_eq!(p.filter.stats().frames[0], 600);

    for k in 0..50 {
        p.push_raw_line(format!("line {k}"));
    }
    assert_eq!(p.raw_lines.len(), 12);
    assert_eq!(p.raw_lines.back().unwrap(), "line 49");
}

#[test]
fn paused_frames_update_statistics_only() {
    let mut p = pipeline();
    // MAX HEIGHT at the belt height, so a 790 mm zone is a lone spike, not too high.
    let mut fs = p.filter_settings;
    fs.max_height_mm = 800.0;
    p.set_filter(fs);
    for s in 1..=3 {
        p.push_frame(flat(s, 8, 700.0), 0.0);
    }
    p.tick(0.0, wall_at(wall0(), 0.0));
    p.render(0.0);
    assert_eq!(p.zone_h[0], 65.0);

    p.set_paused(true);
    let before = p.zone_h.clone();
    let mut spike = flat(1, 8, 700.0);
    spike.values[27] = 10.0;
    p.push_frame(spike, 0.1);
    p.tick(0.1, wall_at(wall0(), 0.1));
    assert_eq!(p.filter.stats().lone[0], 1);
    assert_eq!(p.zone_h, before);
    assert!(!p.view_pending());

    p.refilter_frozen();
    assert!(p.zone_h.iter().all(|&h| h == 100.0));
}

#[test]
fn a_geometry_change_keeps_the_spike_statistics() {
    let mut p = pipeline();
    // MAX HEIGHT at the belt height, so a 790 mm zone is a lone spike, not too high.
    let mut fs = p.filter_settings;
    fs.max_height_mm = 800.0;
    p.set_filter(fs);
    let mut spike = flat(1, 8, 700.0);
    spike.values[27] = 10.0;
    p.push_frame(spike, 0.0);
    p.push_frame(flat(2, 8, 700.0), 0.0);
    p.push_frame(flat(3, 8, 700.0), 0.0);
    p.tick(0.0, wall_at(wall0(), 0.0));
    p.render(0.0);
    let before = p.filter.stats().clone();
    assert_eq!(before.lone[0], 1);
    assert_eq!(before.frames, vec![1, 1, 1]);

    p.set_geometry(900.0, 300.0);
    assert_eq!(p.geo.h_mm, 900.0);
    assert_eq!(p.filter.stats(), &before);
    assert_eq!(p.filter.stats().res, 8);
    assert!(p.filter.blocked_zones().is_empty());

    // A resolution switch starts the statistics again; the switching frame is the
    // first one counted.
    let mut t = 0.1;
    for _ in 0..3 {
        p.push_frame(flat(1, 4, 700.0), t);
        p.tick(t, wall_at(wall0(), t));
        t += 0.1;
    }
    assert_eq!(p.res, 4);
    let stats = p.filter.stats();
    assert_eq!(stats.res, 4);
    assert_eq!(stats.frames, vec![1, 0, 0]);
    assert_eq!(stats.lone, vec![0, 0, 0]);
}

#[test]
fn a_resolution_switch_and_a_connect_reset_count_from_their_time() {
    let mut p = pipeline();
    assert_eq!(p.filter.stats().since_t, 0.0);
    p.push_frame(flat(1, 8, 700.0), 0.0);
    p.tick(0.0, wall_at(wall0(), 0.0));

    // The switch happens on the third 4 x 4 frame, processed at 2.25 s.
    for (t, now) in [(1.0, 1.05), (1.5, 1.55), (2.0, 2.25)] {
        p.push_frame(flat(1, 4, 700.0), t);
        p.tick(now, wall_at(wall0(), now));
    }
    assert_eq!(p.res, 4);
    assert_eq!(p.filter.stats().since_t, 2.25);
    assert_eq!(p.filter.stats().per_sec, [(2, 0, 0)]);

    p.connect_reset(7.5);
    let stats = p.filter.stats();
    assert_eq!(stats.since_t, 7.5);
    assert_eq!(stats.res, 4);
    assert_eq!(stats.frames, vec![0, 0, 0]);
    assert!(stats.per_sec.is_empty());
}
