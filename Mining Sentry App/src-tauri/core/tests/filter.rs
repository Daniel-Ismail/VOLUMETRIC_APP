mod common;

use mining_sentry_core::filter::{
    DEADBAND_MM, FillMode, FilterSettings, ZoneFilter, apply_deadband, orient, unorient,
};
use serde_json::Value;

use common::{load, num};

const NAMES: [&str; 3] = ["S1", "S2", "S3"];

/// A res x res grid of numbers from a vector file, row-major.
fn grid(v: &Value) -> Vec<f64> {
    v.as_array()
        .unwrap()
        .iter()
        .flat_map(|row| row.as_array().unwrap().iter().map(num))
        .collect()
}

fn flags(v: &Value) -> Vec<bool> {
    v.as_array()
        .unwrap()
        .iter()
        .flat_map(|row| row.as_array().unwrap().iter().map(|b| b.as_bool().unwrap()))
        .collect()
}

fn counts(v: &Value) -> Vec<u64> {
    v.as_array()
        .unwrap()
        .iter()
        .map(|x| x.as_u64().unwrap())
        .collect()
}

#[test]
fn filter_matches_the_viewer() {
    let vectors = load("filter");
    let cases = vectors["cases"].as_array().unwrap();
    assert_eq!(cases.len(), 10);
    let mut worst = 0.0f64;
    for case in cases {
        let name = case["name"].as_str().unwrap();
        let input = &case["input"];
        let st = &input["settings"];
        let settings = FilterSettings {
            on: st["on"].as_bool().unwrap(),
            max_height_mm: num(&st["max_height_mm"]),
            spike_mm: num(&st["spike_mm"]),
            confirm: st["confirm"].as_u64().unwrap() as u32,
            fill: FillMode::parse(st["fill"].as_str().unwrap()).unwrap(),
            around: st["around"].as_u64().unwrap() as u32,
        };
        let steps = input["steps"].as_array().unwrap();
        let want_steps = case["expected"]["steps"].as_array().unwrap();
        assert_eq!(steps.len(), want_steps.len(), "{name}");
        let res = steps[0][2].as_array().unwrap().len();
        let n = want_steps[0]["stats"]["frames"].as_array().unwrap().len();
        let mut filter = ZoneFilter::new(n, res);

        for (k, (step, want)) in steps.iter().zip(want_steps).enumerate() {
            let at = format!("{name}, step {k}");
            let t = num(&step[0]);
            let sensor = step[1].as_u64().unwrap() as usize;
            let heights: Vec<f32> = grid(&step[2]).iter().map(|&h| h as f32).collect();
            let out = filter.apply(sensor, &heights, t, &settings);

            let want_h = grid(&want["heights"]);
            assert_eq!(out.heights.len(), want_h.len(), "{at}");
            for (z, (&got, &w)) in out.heights.iter().zip(&want_h).enumerate() {
                let d = (got as f64 - w).abs();
                worst = worst.max(d);
                assert!(d <= 0.05, "{at}, zone {z}: height {got}, want {w}");
            }
            assert_eq!(out.removed, flags(&want["removed"]), "{at}: removed");

            let records = want["blocked"].as_array().unwrap();
            let zones = filter.blocked_zones();
            assert_eq!(zones.len(), records.len(), "{at}: blocked zones");
            let mut mine = vec![false; res * res];
            for (z, r) in zones.iter().zip(records) {
                let r = r.as_array().unwrap();
                assert_eq!(z.sensor, r[0].as_u64().unwrap() as usize, "{at}: sensor");
                assert_eq!(z.row, r[1].as_u64().unwrap() as usize, "{at}: row");
                assert_eq!(z.col, r[2].as_u64().unwrap() as usize, "{at}: col");
                assert!(
                    (z.age - num(&r[3])).abs() <= 1e-6,
                    "{at}: age {} want {}",
                    z.age,
                    r[3]
                );
                if z.sensor == sensor {
                    mine[z.row * res + z.col] = true;
                }
            }
            assert_eq!(out.blocked, mine, "{at}: blocked flags of this sensor");
            assert_eq!(out.dirty, want["dirty"].as_bool().unwrap(), "{at}: dirty");
            assert_eq!(
                filter.blocked_text(&NAMES).as_deref(),
                want["blocked_text"].as_str(),
                "{at}: blocked text"
            );

            let ws = &want["stats"];
            let s = filter.stats();
            assert_eq!(s.frames, counts(&ws["frames"]), "{at}: frames");
            assert_eq!(s.zones, counts(&ws["zones"]), "{at}: zones");
            assert_eq!(s.high, counts(&ws["high"]), "{at}: high");
            assert_eq!(s.lone, counts(&ws["lone"]), "{at}: lone");
            assert_eq!(s.confirmed, counts(&ws["confirmed"]), "{at}: confirmed");
            assert_eq!(s.removed, counts(&ws["removed"]), "{at}: removed count");
            let before = |key: &str| match k {
                0 => 0,
                _ => want_steps[k - 1]["stats"][key][sensor].as_u64().unwrap(),
            };
            let this_frame = |key: &str| ws[key][sensor].as_u64().unwrap() - before(key);
            assert_eq!(
                out.stats.high as u64,
                this_frame("high"),
                "{at}: high this frame"
            );
            assert_eq!(
                out.stats.lone as u64,
                this_frame("lone"),
                "{at}: lone this frame"
            );
            assert_eq!(
                out.stats.removed as u64,
                this_frame("removed"),
                "{at}: removed this frame"
            );
            assert_eq!(
                out.stats.confirmed as u64,
                this_frame("confirmed"),
                "{at}: confirmed this frame"
            );
        }
    }
    println!("largest height deviation from the viewer: {worst} mm");
}

#[test]
fn orient_and_unorient_are_inverse() {
    let res = 4;
    let values: Vec<f32> = (0..res * res).map(|v| v as f32).collect();
    for code in 0..8 {
        let (swap, flip_x, flip_y) = (code & 1 != 0, code & 2 != 0, code & 4 != 0);
        let shown = orient(&values, res, swap, flip_x, flip_y);
        assert_eq!(
            unorient(&shown, res, swap, flip_x, flip_y),
            values,
            "{swap} {flip_x} {flip_y}"
        );
    }
    assert_eq!(orient(&values, res, false, false, false), values);
    // Swapping rows and columns transposes; FLIP_X mirrors each row; FLIP_Y mirrors the rows.
    assert_eq!(orient(&values, res, true, false, false)[1], values[res]);
    assert_eq!(orient(&values, res, false, true, false)[0], values[res - 1]);
    assert_eq!(
        orient(&values, res, false, false, true)[0],
        values[(res - 1) * res]
    );
    // Swap is applied first, then the flips.
    assert_eq!(
        orient(&values, res, true, true, false)[0],
        values[(res - 1) * res]
    );
}

#[test]
fn bad_frames_do_not_panic() {
    let settings = FilterSettings {
        on: true,
        max_height_mm: 680.0,
        spike_mm: 120.0,
        confirm: 3,
        fill: FillMode::Hold,
        around: 9,
    };
    let mut filter = ZoneFilter::new(3, 8);

    // Wrong length or sensor: passed through, nothing counted.
    let short = vec![100.0f32; 10];
    assert_eq!(filter.apply(0, &short, 0.0, &settings).heights, short);
    let frame = vec![100.0f32; 64];
    assert_eq!(filter.apply(3, &frame, 0.0, &settings).heights, frame);
    assert_eq!(filter.stats().frames, vec![0, 0, 0]);

    // NaN stays NaN and is never an outlier; +inf is too high and filled.
    let mut odd = vec![100.0f32; 64];
    odd[9] = f32::NAN;
    odd[20] = f32::INFINITY;
    let out = filter.apply(0, &odd, 5.0, &settings);
    assert!(out.heights[9].is_nan() && !out.removed[9]);
    assert!(out.removed[20] && out.heights[20] == 100.0);
    // -inf is never an outlier.
    odd[40] = f32::NEG_INFINITY;
    assert!(!filter.apply(0, &odd, 5.1, &settings).removed[40]);

    // Removed since t = 5 s: blocked at 30 s; a clock that jumps back (or NaN) blocks nothing.
    filter.apply(0, &odd, 30.0, &settings);
    assert_eq!(
        filter.blocked_text(&[]).as_deref(),
        Some("S1 R3 C5 blocked 25 s  ·  clean the window")
    );
    for t in [-100.0, f64::NAN] {
        let out = filter.apply(0, &odd, t, &settings);
        assert!(filter.blocked_zones().is_empty() && !out.blocked.iter().any(|&b| b));
    }

    filter.reset(4);
    assert_eq!(filter.stats().frames, vec![0, 0, 0]);
    assert_eq!(
        filter.apply(1, &[50.0; 16], 1.0, &settings).heights,
        vec![50.0; 16]
    );
    assert_eq!(FillMode::parse("AVG"), Some(FillMode::Avg));
    assert_eq!(FillMode::Zero.name(), "ZERO");
}

/// Two sensors at res 8 with some zones always too high: S1 has `n1`, S2 has `n2`.
fn two_sensor_frames(n1: usize, n2: usize) -> (Vec<f32>, Vec<f32>) {
    let mut a = vec![100.0f32; 64];
    let mut b = vec![100.0f32; 64];
    for z in 0..n1 {
        a[z * 3] = f32::INFINITY;
    }
    for z in 0..n2 {
        b[z * 4 + 1] = f32::INFINITY;
    }
    (a, b)
}

const TWO_SENSOR_SETTINGS: FilterSettings = FilterSettings {
    on: true,
    max_height_mm: 680.0,
    spike_mm: 120.0,
    confirm: 3,
    fill: FillMode::Avg,
    around: 1,
};

#[test]
fn several_sensors_and_a_silent_one() {
    let s = TWO_SENSOR_SETTINGS;

    // Both sending, neither window dirty.
    let (a, b) = two_sensor_frames(2, 3);
    let mut filter = ZoneFilter::new(2, 8);
    let mut t = 0.0;
    while t <= 12.0 {
        filter.apply(0, &a, t, &s);
        filter.apply(1, &b, t + 0.1, &s);
        t += 0.5;
    }
    assert_eq!(
        filter.blocked_text(&NAMES).as_deref(),
        Some("blocked zones S1 2  S2 3  ·  clean the windows")
    );

    // Both sending, a quarter of S2's zones blocked.
    let (a, b) = two_sensor_frames(2, 16);
    let mut filter = ZoneFilter::new(2, 8);
    let mut t = 0.0;
    let mut last = None;
    while t <= 12.0 {
        filter.apply(0, &a, t, &s);
        last = Some(filter.apply(1, &b, t + 0.1, &s));
        t += 0.5;
    }
    assert!(last.unwrap().dirty);
    assert_eq!(
        filter.blocked_text(&NAMES).as_deref(),
        Some("WINDOW DIRTY S2  ·  blocked zones S1 2  S2 16")
    );
    assert_eq!(filter.blocked_zones().len(), 18);

    // S2 stops sending after t = 12.1 s: its zones stay listed for less than
    // STALE_S, then drop out, and the window is no longer reported dirty.
    let out = filter.apply(0, &a, 13.5, &s);
    assert!(out.dirty);
    assert_eq!(filter.blocked_zones().len(), 18);
    let out = filter.apply(0, &a, 13.6, &s);
    assert!(!out.dirty);
    let zones = filter.blocked_zones();
    assert_eq!(zones.len(), 2);
    assert!(zones.iter().all(|z| z.sensor == 0));
    assert_eq!(
        filter.blocked_text(&NAMES).as_deref(),
        Some("S1 2 zones blocked 14 s  ·  clean the window")
    );

    // S2 sends again: its zones are back at once, still blocked since t = 0.1 s.
    let out = filter.apply(1, &b, 14.0, &s);
    assert!(out.dirty);
    assert_eq!(filter.blocked_zones().len(), 18);
}

#[test]
fn deadband_zeroes_low_zones_and_keeps_nan() {
    let mut h = [f32::NAN, 14.9, 15.0, 100.0, -3.0, 0.0];
    apply_deadband(&mut h, DEADBAND_MM as f32);
    assert!(h[0].is_nan());
    assert_eq!(&h[1..], &[0.0, 15.0, 100.0, 0.0, 0.0]);
}

#[test]
fn the_refresh_drops_a_silent_sensor_without_other_frames() {
    let s = TWO_SENSOR_SETTINGS;
    let (a, _) = two_sensor_frames(16, 0);
    let mut filter = ZoneFilter::new(2, 8);
    let mut t = 0.0;
    while t <= 11.0 {
        filter.apply(0, &a, t, &s);
        t += 0.5;
    }
    assert!(filter.dirty());
    assert_eq!(
        filter.blocked_text(&NAMES).as_deref(),
        Some("S1 WINDOW DIRTY  ·  16 zones blocked 11 s")
    );
    // The last frame came at 11 s; the once-a-second refresh clears it at 12.5 s.
    filter.update_blocked(12.4);
    assert!(filter.dirty());
    filter.update_blocked(12.5);
    assert!(!filter.dirty());
    assert!(filter.blocked_zones().is_empty());
    assert_eq!(filter.blocked_text(&NAMES), None);
}

#[test]
fn outlier_zones_follow_the_last_frame() {
    let s = FilterSettings {
        on: true,
        max_height_mm: 680.0,
        spike_mm: 120.0,
        confirm: 3,
        fill: FillMode::Zero,
        around: 1,
    };
    let mut f = ZoneFilter::new(1, 2);
    assert_eq!(f.outlier_zones(), vec![false; 4]);
    f.apply(0, &[750.0, 0.0, 0.0, 0.0], 1.0, &s);
    assert_eq!(f.outlier_zones(), vec![true, false, false, false]);
    f.apply(0, &[0.0, 0.0, 0.0, 0.0], 1.1, &s);
    assert_eq!(f.outlier_zones(), vec![false; 4]);
}

#[test]
fn set_aside_sensors_are_left_out_of_the_blocked_text() {
    let s = TWO_SENSOR_SETTINGS;
    let (dirty, few) = two_sensor_frames(16, 2);
    let mut f = ZoneFilter::new(3, 8);
    let mut t = 0.0;
    while t <= 10.0 {
        f.apply(0, &dirty, t, &s);
        f.apply(1, &[100.0; 64], t, &s);
        f.apply(2, &few, t, &s);
        t += 0.5;
    }
    let both = "WINDOW DIRTY S1  ·  blocked zones S1 16  S3 2";
    assert_eq!(f.blocked_text(&NAMES).as_deref(), Some(both));
    assert!(f.dirty());

    let without_s1 = [true, false, false];
    assert_eq!(
        f.blocked_text_for(&NAMES, &without_s1).as_deref(),
        Some("S3 2 zones blocked 10 s  ·  clean the window")
    );
    assert!(!f.dirty_for(&without_s1));
    assert!(f.dirty_for(&[false, true, true]));
    assert_eq!(f.blocked_text_for(&NAMES, &[true; 3]), None);
    assert!(!f.dirty_for(&[true; 3]));

    // A list of another length leaves nothing out.
    assert_eq!(f.blocked_text_for(&NAMES, &[true]).as_deref(), Some(both));
    assert!(f.dirty_for(&[true]));
}

#[test]
fn blocked_age_is_that_of_the_longest_blocked_zone() {
    let s = TWO_SENSOR_SETTINGS;
    let mut f = ZoneFilter::new(2, 8);
    // Zone 0 of S1 is blocked from 0 s on, zone 9 from 3 s on; S2 is clear.
    let mut t = 0.0;
    while t <= 14.0 {
        let mut frame = vec![100.0; 64];
        frame[0] = 750.0;
        if t >= 3.0 {
            frame[9] = 750.0;
        }
        f.apply(0, &frame, t, &s);
        f.apply(1, &[100.0; 64], t, &s);
        if t == 9.5 {
            assert_eq!(f.blocked_age(0, t), 0.0, "not blocked yet");
        }
        t += 0.5;
    }
    assert_eq!(f.blocked_zones().len(), 2);
    assert_eq!(f.blocked_age(0, 14.5), 14.5);
    assert_eq!(f.blocked_age(1, 14.5), 0.0);
    assert_eq!(f.blocked_age(2, 14.5), 0.0, "no such sensor");
}
