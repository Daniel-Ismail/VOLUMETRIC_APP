mod common;

use std::time::Duration;

use chrono::{NaiveDate, NaiveDateTime, TimeDelta};
use serde_json::Value;

use mining_sentry_core::filter::FilterSettings;
use mining_sentry_core::flow::MinuteRow;
use mining_sentry_core::parser::{Event, Frame, FrameParser};
use mining_sentry_core::pipeline::{AVG_MAX, Pipeline};
use mining_sentry_core::settings::{Settings, SpeedMode};
use mining_sentry_core::status::sensor_health;
use mining_sentry_core::tare::TestMode;
use mining_sentry_core::units::{TimeBase, Unit};

use common::{load, num};

// Frames 1 to 18 of the flow vector carry load where two sensors overlap. The reference
// averages the overlaps; this version weights them by the distance to the cone edge. The
// stages after the fusion are therefore checked within these bounds from the first step
// where that load counts, and exactly before it.
const FIRST_WEIGHTED_STEP: usize = 1057;
/// Relative bound of the flow.
const FLOW_TOL: f64 = 5e-3;
/// Relative bound of the running total.
const TOTAL_TOL: f64 = 1e-3;
/// Relative bound of a minute's volume.
const MINUTE_VOLUME_TOL: f64 = 2e-3;
/// Relative bound of a minute's mass.
const MINUTE_MASS_TOL: f64 = 2e-3;
/// Bound of a minute's load centre, mm.
const CENTRE_TOL_MM: f64 = 1.5;
/// Bound of a minute's wander, mm.
const WANDER_TOL_MM: f64 = 2.0;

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

        // Exact up to the loaded overlaps, then within the bounds explained at the constants.
        let (flow_tol, total_tol) = if k < FIRST_WEIGHTED_STEP {
            (1e-6, 1e-6)
        } else {
            (FLOW_TOL, TOTAL_TOL)
        };
        let flow = num(&exp["flow_mm3s"]);
        assert!(
            rel(p.flow_mm3s, flow, flow_tol, 1e-3),
            "step {k}: flow {} != {flow}",
            p.flow_mm3s
        );
        let total = num(&exp["total_mm3"]);
        assert!(
            rel(p.integrator.total_mm3, total, total_tol, 1e-3),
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
    for (i, (row, w)) in rows.iter().zip(want_rows).enumerate() {
        // The first minute ends before the loaded overlaps, so it stays exact.
        let (vol_tol, mass_tol, centre_tol, wander_tol) = if i == 0 {
            (1e-6, 1e-6, 1e-4, 1e-4)
        } else {
            (
                MINUTE_VOLUME_TOL,
                MINUTE_MASS_TOL,
                CENTRE_TOL_MM,
                WANDER_TOL_MM,
            )
        };
        let minute =
            NaiveDateTime::parse_from_str(w["minute"].as_str().unwrap(), "%Y-%m-%dT%H:%M:%S")
                .unwrap();
        assert_eq!(row.minute, minute);
        assert!(rel(row.vol_m3, num(&w["vol_m3"]), vol_tol, 0.0), "{row:?}");
        assert!((row.live_s - num(&w["live_s"])).abs() <= 1e-9, "{row:?}");
        assert!(
            rel(row.speed_mms, num(&w["speed_mms"]), 1e-6, 0.0),
            "{row:?}"
        );
        match &w["mass_t"] {
            Value::Null => assert_eq!(row.mass_t, None, "{row:?}"),
            v => assert!(rel(row.mass_t.unwrap(), num(v), mass_tol, 0.0), "{row:?}"),
        }
        assert!(
            (row.centre_mm.unwrap() - num(&w["centre_mm"])).abs() <= centre_tol,
            "{row:?}"
        );
        assert!(
            (row.wander_mm.unwrap() - num(&w["wander_mm"])).abs() <= wander_tol,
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

/// An 8 x 8 frame of S1, every zone at `mm` except the listed `(zone, mm)` readings.
fn s1_frame(res: u8, mm: f32, except: &[(usize, f32)]) -> Frame {
    let mut frame = flat(1, res, mm);
    for &(z, v) in except {
        frame.values[z] = v;
    }
    frame
}

#[test]
fn the_avg_view_averages_valid_readings_of_the_newest_size() {
    // Belt height 800 mm, MAX HEIGHT 680 mm (0.85 of it): a reading counts when it is above 0
    // and `base - reading <= 680`; the base is 800 with the tare off.
    let mut p = pipeline();
    assert_eq!(p.filter_settings.max_height_mm, 680.0);
    assert!(p.avg_matrix(0).is_empty(), "nothing before the first frame");
    p.set_avg_samples(5);
    // Zone 1 reads 0 once, zone 2 reads 10 mm once (a height of 790 > 680), zone 5 never
    // reads anything valid; a 4 x 4 frame sits between the 8 x 8 ones.
    p.push_frame(s1_frame(8, 700.0, &[(1, 0.0), (5, 0.0)]), 0.0);
    p.push_frame(s1_frame(4, 500.0, &[]), 0.1);
    p.push_frame(s1_frame(8, 600.0, &[(2, 10.0), (5, 0.0)]), 0.2);
    p.push_frame(s1_frame(8, 650.0, &[(5, -1.0)]), 0.3);
    let avg = p.avg_matrix(0);
    assert_eq!(avg.len(), 64);
    assert_eq!(p.avg_used(0), 3, "the 8 x 8 frames only");
    assert_eq!(avg[0], 650.0, "(700 + 600 + 650) / 3");
    assert_eq!(avg[1], 625.0, "the 0 reading is left out: (600 + 650) / 2");
    assert_eq!(
        avg[2], 675.0,
        "the 10 mm reading is left out: (700 + 650) / 2"
    );
    assert!(avg[5].is_nan(), "nothing valid is left");
    assert_eq!(avg[63], 650.0);

    // The last 3 frames are the 4 x 4 one and two 8 x 8 ones: two are averaged.
    p.set_avg_samples(3);
    assert_eq!(p.avg_used(0), 2);
    assert_eq!(p.avg_matrix(0)[0], 625.0, "(600 + 650) / 2");

    // A tare set in zone 0 only (1300 mm); with it on, the zones not set use the belt height.
    // Zone 0's heights are 600, 700 and 650: the 600 mm reading (700 > 680) is left out.
    p.set_avg_samples(5);
    p.tare_edit(0, 0, Some(1300.0));
    p.set_tare_on(false);
    assert_eq!(
        p.avg_matrix(0)[0],
        650.0,
        "the tare off: measured from 800 mm"
    );
    p.set_tare_on(true);
    assert!(p.tare.zones[0].as_ref().unwrap()[1].is_nan());
    let avg = p.avg_matrix(0);
    assert_eq!(avg[0], 675.0, "(700 + 650) / 2");
    assert_eq!(avg[1], 625.0, "a zone without a tare uses the belt height");
    assert_eq!(avg[2], 675.0);
    assert!(avg[5].is_nan());

    // A 4 x 4 frame is the newest: the tare is of another resolution, the base is the belt
    // height, and the two 4 x 4 frames are averaged.
    p.push_frame(s1_frame(4, 450.0, &[]), 0.4);
    let avg = p.avg_matrix(0);
    assert_eq!(avg.len(), 16);
    assert_eq!(p.avg_used(0), 2);
    assert_eq!(avg[0], 475.0, "(500 + 450) / 2, measured from 800 mm");

    // The count of frames stays within 1..=1000.
    p.set_avg_samples(0);
    assert_eq!(p.avg_samples, 1);
    p.set_avg_samples(5000);
    assert_eq!(p.avg_samples, 1000);
}

#[test]
fn a_tare_test_without_frames_leaves_the_tare() {
    let mut p = pipeline();
    let before = p.tare.clone();
    p.tare_start(TestMode::Seconds(0.5), 10.0);
    assert_eq!(p.tare_check(10.2), None, "not due yet");
    assert!(p.tare_test.is_some());
    assert_eq!(
        p.tare_check(10.6).as_deref(),
        Some("! no sensor frames came in \u{b7} tare NOT changed")
    );
    assert!(p.tare_test.is_none());
    assert_eq!(p.tare, before);
    assert_eq!(p.tare_check(11.0), None, "no test any more");
}

#[test]
fn a_cancelled_tare_test_leaves_the_tare() {
    let mut p = pipeline();
    let before = p.tare.clone();
    p.tare_start(TestMode::Seconds(0.5), 10.0);
    for k in 0..5 {
        p.push_frame(flat(1, 8, 700.0), 10.05 + f64::from(k) * 0.05);
    }
    p.tick(10.3, wall0());
    p.tare_cancel();
    assert!(p.tare_test.is_none());
    assert_eq!(p.tare_check(11.0), None);
    assert_eq!(p.tare, before);
}

#[test]
fn the_frame_rate_and_the_card_text() {
    let mut p = pipeline();
    assert_eq!(p.rate_hz(0, 10.0), 0.0);
    assert_eq!(
        sensor_health(p.age_s(0, 10.0), p.rate_hz(0, 10.0)).0,
        "○ no data"
    );
    // 16 frames 1/15 s apart: 15 gaps in one second.
    for k in 0..16 {
        p.push_frame(flat(1, 8, 700.0), 10.0 + f64::from(k) / 15.0);
    }
    let now = 11.05;
    assert!((p.rate_hz(0, now) - 15.0).abs() < 1e-9);
    assert_eq!(
        sensor_health(p.age_s(0, now), p.rate_hz(0, now)).0,
        "● 15.0 Hz"
    );
    // Frames older than two seconds are not counted: at 12.5 s the last 8 (7 gaps in 7/15 s).
    assert!((p.rate_hz(0, 12.5) - 15.0).abs() < 1e-9);
    p.push_frame(flat(1, 8, 700.0), 12.0);
    assert!((p.rate_hz(0, 12.5) - 8.0 / (12.0 - 10.0 - 8.0 / 15.0)).abs() < 1e-9);
    // Silent for three seconds: no rate, NO DATA.
    assert_eq!(p.rate_hz(0, 15.0), 0.0);
    assert_eq!(
        sensor_health(p.age_s(0, 15.0), p.rate_hz(0, 15.0)).0,
        "● NO DATA 3s"
    );
    assert_eq!(p.rate_hz(1, 11.05), 0.0, "S2 sent nothing");
}

#[test]
fn bad_frames_take_the_parser_count() {
    let mut p = pipeline();
    assert_eq!(p.bad_frames, 0);
    p.note_bad_frames(2);
    assert_eq!(p.bad_frames, 2);
    // The count is the parser's running total: the newest replaces the last.
    p.note_bad_frames(5);
    assert_eq!(p.bad_frames, 5);
}

/// Sends one frame of S1, S2 and S3 at `t` through a tick and a render.
fn show(p: &mut Pipeline, frames: [Frame; 3], t: f64) {
    for frame in frames {
        p.push_frame(frame, t);
    }
    p.tick(t, wall_at(wall0(), t));
    p.render(t);
}

/// The zones of `valid` that are not valid.
fn invalid(valid: &[bool]) -> Vec<usize> {
    (0..valid.len()).filter(|&z| !valid[z]).collect()
}

#[test]
fn invalid_zones_follow_the_readings() {
    let mut p = pipeline();
    assert_eq!(p.valid, vec![true; 3 * 64]);
    let mut t = 0.0;
    let mut send = |p: &mut Pipeline, frame: Frame| {
        p.push_frame(frame, t);
        p.tick(t, wall_at(wall0(), t));
        t += 0.1;
    };

    // No reading: the board sends 0; NaN and infinity count the same.
    for mm in [0.0, -5.0, f32::NAN, f32::INFINITY] {
        send(&mut p, s1_frame(8, 700.0, &[(10, mm)]));
        assert_eq!(invalid(&p.valid), vec![10], "distance {mm}");
        send(&mut p, s1_frame(8, 700.0, &[(10, 700.0)]));
        assert_eq!(invalid(&p.valid), Vec::<usize>::new(), "after {mm}");
    }

    // A zone 500 mm above its neighbours is removed until it has been seen three times.
    p.set_filter(FilterSettings {
        max_height_mm: 800.0,
        confirm: 3,
        ..p.filter_settings
    });
    let spike = s1_frame(8, 700.0, &[(20, 200.0)]);
    send(&mut p, spike.clone());
    assert_eq!(invalid(&p.valid), vec![20]);

    // A frozen picture keeps its flags, whatever comes in or changes.
    p.set_paused(true);
    send(&mut p, flat(1, 8, 700.0));
    p.set_filter(FilterSettings {
        on: false,
        ..p.filter_settings
    });
    assert_eq!(invalid(&p.valid), vec![20]);
    p.set_paused(false);

    // With the filter off nothing is removed.
    send(&mut p, spike);
    assert_eq!(invalid(&p.valid), Vec::<usize>::new());

    // A new source starts with every zone valid.
    send(&mut p, s1_frame(8, 700.0, &[(10, 0.0)]));
    p.connect_reset(t);
    assert_eq!(p.valid, vec![true; 3 * 64]);
}

#[test]
fn render_fills_the_display_surface() {
    let mut p = pipeline();
    assert!(p.display.is_empty() && p.surface.is_empty());
    let mut box_on_s2 = flat(2, 8, 700.0);
    for row in 2..6 {
        box_on_s2.values[row * 8 + 2..row * 8 + 6].fill(500.0);
    }
    for k in 0..5 {
        let frames = [flat(1, 8, 700.0), box_on_s2.clone(), flat(3, 8, 700.0)];
        show(&mut p, frames, f64::from(k) * 0.1);
    }
    assert_eq!(p.display.len(), p.surface.len());
    let belt = p.geo.h_mm as f32;
    let mut moved = 0;
    for (i, (d, s)) in p.display.iter().zip(&p.surface).enumerate() {
        assert_eq!(d.is_finite(), s.is_finite(), "point {i}");
        assert!(d.is_nan() || (0.0..=belt).contains(d), "point {i}: {d}");
        moved += usize::from((d - s).abs() > 1.0);
    }
    assert!(moved > 0, "the display is the fused surface");

    // A sensor set aside leaves the display as it leaves the surface.
    assert!(p.set_aside(0, true));
    assert!(p.display.iter().any(|h| h.is_nan()));
    for (i, (d, s)) in p.display.iter().zip(&p.surface).enumerate() {
        assert_eq!(d.is_nan(), s.is_nan(), "point {i}");
    }
}

#[test]
fn a_sensor_set_aside_keeps_its_own_figures() {
    let mut p = pipeline();
    let mut box_on_s3 = flat(3, 8, 700.0);
    for z in [27, 28, 35, 36] {
        box_on_s3.values[z] = 500.0;
    }
    show(
        &mut p,
        [flat(1, 8, 700.0), flat(2, 8, 700.0), box_on_s3],
        0.0,
    );
    let nan = |p: &Pipeline| -> Vec<bool> { p.surface.iter().map(|h| h.is_nan()).collect() };
    let before = nan(&p);
    let figures = p.sensor_figures.clone();
    let volume = p.kpis.vol_mm3;
    let names: Vec<String> = p.kpis.volume_row.iter().map(|(n, _)| n.clone()).collect();
    assert_eq!(
        names,
        ["S1", "S2", "S3", "S1+S2", "S2+S3", "S1+S3", "S1+S2+S3"]
    );
    assert!(figures.iter().all(|f| f.share_pct > 0.0), "{figures:?}");
    // One frame of the smoothing: 0.65 of 300 mm and of 100 mm.
    assert!((figures[2].peak_mm - 195.0).abs() < 1e-3);
    assert!((figures[0].peak_mm - 65.0).abs() < 1e-3);

    assert!(p.set_aside(2, true));
    assert!(!p.set_aside(2, true), "unchanged");
    assert!(!p.set_aside(3, true), "no such sensor");
    assert_eq!(p.aside, [false, false, true]);

    let mut only_s3 = 0;
    for (i, h) in p.surface.iter().enumerate() {
        let seen_by = p.geo.point_sensors(i);
        let lost = seen_by.is_empty() || seen_by == [2];
        only_s3 += usize::from(seen_by == [2]);
        assert_eq!(h.is_nan(), lost, "point {i} seen by {seen_by:?}");
    }
    assert!(only_s3 > 0);

    let own = &p.sensor_figures;
    assert!(own[2].vol_mm3 > own[0].vol_mm3);
    assert_eq!(own[2].vol_mm3, figures[2].vol_mm3);
    assert_eq!(own[2].peak_mm, figures[2].peak_mm);
    assert_eq!(own[2].share_pct, 0.0);
    assert!((own[0].share_pct + own[1].share_pct - 100.0).abs() < 1e-9);

    // The singles are the sensors' own; the pairs and the whole leave S3 out.
    let row = &p.kpis.volume_row;
    let row_names: Vec<&String> = row.iter().map(|(n, _)| n).collect();
    assert_eq!(row_names, names.iter().collect::<Vec<_>>());
    assert_eq!(row[2].1, own[2].vol_mm3);
    assert!(p.kpis.vol_mm3 < volume);
    assert!(rel(row[6].1, p.kpis.vol_mm3, 1e-6, 0.0));
    assert_eq!(row[6].1, row[3].1, "S1+S2+S3 is S1+S2");
    assert!(rel(row[5].1, row[0].1, 1e-9, 0.0), "S1+S3 is S1");

    // Every sensor set aside: nothing on the picture, nothing counted.
    assert!(p.set_aside(0, true) && p.set_aside(1, true));
    assert!(p.surface.iter().all(|h| h.is_nan()));
    assert_eq!((p.kpis.vol_mm3, p.xsec_mm2, p.flow_mm3s), (0.0, 0.0, 0.0));
    assert!(p.sensor_figures.iter().all(|f| f.share_pct == 0.0));

    for s in 0..3 {
        assert!(p.set_aside(s, false));
    }
    assert_eq!(nan(&p), before);
    assert_eq!(p.sensor_figures, figures);
    assert_eq!(p.kpis.vol_mm3, volume);
}

#[test]
fn blocked_zones_are_counted_per_sensor() {
    let mut p = pipeline();
    // S2 has two zones 790 mm tall, removed in every frame.
    let mut high = flat(2, 8, 700.0);
    high.values[9] = 10.0;
    high.values[30] = 10.0;
    for k in 0..=11 {
        let t = f64::from(k);
        show(
            &mut p,
            [flat(1, 8, 700.0), high.clone(), flat(3, 8, 700.0)],
            t,
        );
    }
    let blocked: Vec<u32> = p.sensor_figures.iter().map(|f| f.blocked).collect();
    assert_eq!(blocked, [0, 2, 0]);
    assert_eq!(invalid(&p.valid), [64 + 9, 64 + 30]);
    // With the filter off the zones are not removed, but still blocked.
    p.set_filter(FilterSettings {
        on: false,
        ..p.filter_settings
    });
    show(&mut p, [flat(1, 8, 700.0), high, flat(3, 8, 700.0)], 12.0);
    assert_eq!(invalid(&p.valid), [64 + 9, 64 + 30]);
}

#[test]
fn a_sensor_set_aside_gives_no_speed_reading() {
    // A bump 200 mm high that moves one row a frame under S1.
    let run = |aside: bool| {
        let mut p = pipeline();
        p.set_aside(0, aside);
        for k in 0..8 {
            let t = k as f64 * 0.1;
            let bump: Vec<(usize, f32)> = (0..8).map(|col| (k * 8 + col, 500.0)).collect();
            p.push_frame(s1_frame(8, 700.0, &bump), t);
            p.tick(t, wall_at(wall0(), t));
        }
        assert!(p.fresh, "a sensor set aside still counts as live");
        p.motion.samples.len()
    };
    assert!(run(false) > 0);
    assert_eq!(run(true), 0);
}

#[test]
fn set_aside_survives_a_resolution_switch() {
    let mut p = pipeline();
    show(&mut p, [1, 2, 3].map(|s| flat(s, 8, 700.0)), 0.0);
    assert!(p.set_aside(1, true));
    let mut t = 0.1;
    for res in [4u8, 8] {
        for _ in 0..3 {
            show(&mut p, [1, 2, 3].map(|s| flat(s, res, 700.0)), t);
            assert_eq!(p.aside, [false, true, false]);
            assert_eq!(p.zone_h.len(), p.n * p.res * p.res);
            assert_eq!(p.valid.len(), p.zone_h.len());
            assert_eq!(p.geo_active().res, p.res);
            assert_eq!(p.surface.len(), p.geo_active().nx * p.geo_active().ny);
            assert_eq!(p.sensor_figures[1].share_pct, 0.0);
            t += 0.1;
        }
        assert_eq!(p.res, usize::from(res));
    }
    p.set_geometry(900.0, 400.0);
    assert_eq!(p.geo_active().h_mm, 900.0);
    assert_eq!(p.sensor_figures[1].share_pct, 0.0);
    p.connect_reset(t);
    assert_eq!(p.aside, [false, true, false]);
}

#[test]
fn the_history_keeps_load_and_flow_per_second() {
    let mut p = pipeline();
    p.set_speed(2000.0);
    let mut want = Vec::new();
    for k in 0..5u8 {
        let t = 100.3 + f64::from(k);
        let mm = 700.0 - 20.0 * f32::from(k);
        show(&mut p, [1, 2, 3].map(|s| flat(s, 8, mm)), t);
        p.slow(t);
        want.push((t, p.kpis.vol_mm3, p.flow_mm3s));
    }
    assert_eq!(p.hist.len(), 5);
    for (sample, &(t, load, flow)) in p.hist.iter().zip(&want) {
        assert_eq!(
            (sample.t, sample.load_mm3, sample.flow_mm3s),
            (t, load, flow)
        );
        assert!(load > 0.0 && flow > 0.0);
    }

    let (load, flow) = p.spark(104.3, 180);
    assert_eq!((load.len(), flow.len()), (180, 180));
    assert!(load[..175].iter().chain(&flow[..175]).all(|v| v.is_nan()));
    for (k, &(_, l, f)) in want.iter().enumerate() {
        assert_eq!((load[175 + k], flow[175 + k]), (l as f32, f as f32));
    }

    // Two samples in one second: the newer one counts; two seconds later it has moved on.
    p.slow(104.9);
    p.hist.back_mut().unwrap().load_mm3 = 7.0;
    assert_eq!(p.spark(104.95, 3).0[2], 7.0);
    let (load, _) = p.spark(106.0, 3);
    assert_eq!(load[0], 7.0);
    assert!(load[1].is_nan() && load[2].is_nan());
    // Samples after `now` are left out.
    assert_eq!(p.spark(100.5, 2).0[1], want[0].1 as f32);
    assert!(p.spark(104.3, 0).0.is_empty());
}

#[test]
fn forget_figures_clears_what_the_last_frames_and_render_gave() {
    let mut p = pipeline();
    p.track.max_mm = 70.0;
    p.track.wobble_mm = 40.0;
    p.track.ref_mm = 12.0;
    p.set_speed(500.0);
    p.push_frame(flat(1, 8, 500.0), 0.0);
    p.tick(0.0, wall0());
    p.render(0.0);
    assert!(p.kpis.vol_mm3 > 0.0 && p.flow_mm3s > 0.0);
    assert!(p.track.offset_mm().is_finite());
    p.motion.speed_mms = 260.0;
    p.integrator.total_mm3 = 5.0;

    p.forget_figures();
    let fresh = pipeline();
    assert_eq!(p.kpis.peak_mm, 0.0);
    assert_eq!(
        (p.kpis.vol_mm3, p.kpis.mean_mm, p.kpis.occ_pct),
        (0.0, 0.0, 0.0)
    );
    assert_eq!(p.sensor_figures, fresh.sensor_figures);
    assert_eq!((p.xsec_mm2, p.flow_mm3s), (0.0, 0.0));
    assert!(p.track.offset_mm().is_nan());
    assert!(!p.motion.speed_mms.is_finite() || p.motion.speed_mms == 0.0);
    // The limits, the set centre, the typed speed and the total stay.
    assert_eq!(
        (p.track.max_mm, p.track.wobble_mm, p.track.ref_mm),
        (70.0, 40.0, 12.0)
    );
    assert_eq!(p.speed.used(), 500.0);
    assert_eq!(p.integrator.total_mm3, 5.0);
}
