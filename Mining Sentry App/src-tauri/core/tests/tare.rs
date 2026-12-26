mod common;

use mining_sentry_core::filter::{
    DEADBAND_MM, FillMode, FilterSettings, ZoneFilter, apply_deadband,
};
use mining_sentry_core::tare::{Tare, TareTest, TestMode};
use serde_json::{Value, json};

use common::{load, num};

/// A res x res grid of numbers from a vector file, row-major.
fn grid(v: &Value) -> Vec<f64> {
    v.as_array()
        .unwrap()
        .iter()
        .flat_map(|row| row.as_array().unwrap().iter().map(num))
        .collect()
}

/// The tare matrices of a vector file (one grid per sensor), or no matrices for `null`.
fn matrices(v: &Value, n: usize) -> Vec<Option<Vec<f32>>> {
    match v {
        Value::Null => vec![None; n],
        _ => v
            .as_array()
            .unwrap()
            .iter()
            .map(|m| Some(grid(m).iter().map(|&x| x as f32).collect()))
            .collect(),
    }
}

/// Checks the matrices of the active resolution against a vector's; returns the
/// largest deviation in mm.
fn check_matrices(got: &[Option<Vec<f32>>], want: &Value, at: &str) -> f64 {
    let mut worst = 0.0f64;
    let want: Vec<Option<Vec<f64>>> = match want {
        Value::Null => vec![None; got.len()],
        _ => want
            .as_array()
            .unwrap()
            .iter()
            .map(|m| Some(grid(m)))
            .collect(),
    };
    assert_eq!(got.len(), want.len(), "{at}: sensors");
    for (s, (g, w)) in got.iter().zip(&want).enumerate() {
        match (g, w) {
            (None, None) => {}
            (Some(g), Some(w)) => {
                assert_eq!(g.len(), w.len(), "{at}, S{}: zones", s + 1);
                for (z, (&a, &b)) in g.iter().zip(w).enumerate() {
                    if b.is_nan() {
                        assert!(a.is_nan(), "{at}, S{} zone {z}: {a}, want nan", s + 1);
                    } else {
                        let d = (a as f64 - b).abs();
                        worst = worst.max(d);
                        assert!(d <= 0.05, "{at}, S{} zone {z}: {a}, want {b}", s + 1);
                    }
                }
            }
            _ => panic!("{at}, S{}: matrix {g:?}, want {w:?}", s + 1),
        }
    }
    worst
}

#[test]
fn tare_matches_the_viewer() {
    let vectors = load("tare");
    let cases = vectors["cases"].as_array().unwrap();
    assert_eq!(cases.len(), 6);
    let (n, res) = (3, 8);
    let (mut worst_tare, mut worst_sigma, mut worst_h) = (0.0f64, 0.0f64, 0.0f64);
    for case in cases {
        let name = case["name"].as_str().unwrap();
        let input = &case["input"];
        let want = &case["expected"];
        match input["op"].as_str().unwrap() {
            "tare_test" => {
                let target = num(&input["duration"]);
                let mode = match input["mode"].as_str().unwrap() {
                    "s" => TestMode::Seconds(target),
                    "f" => TestMode::Frames(target as u32),
                    other => panic!("{name}: mode {other}"),
                };
                let frames = input["frames"].as_array().unwrap();
                let t0 = num(&frames[0][0]);
                let mut test = TareTest::start(mode, n, t0);
                for (k, f) in frames.iter().enumerate() {
                    let t = num(&f[0]);
                    // The frame header numbers the sensors from 1.
                    let sensor = f[1].as_u64().unwrap() as usize - 1;
                    let values: Vec<f32> = grid(&f[2]).iter().map(|&x| x as f32).collect();
                    test.feed(sensor, &values, t);
                    if k == frames.len() / 2 {
                        let p = test.progress(t);
                        assert!(p > 0.0 && p < 1.0, "{name}: progress {p} half way");
                        assert!(!test.done(t), "{name}: done half way");
                    }
                }
                let t_end = num(&frames[frames.len() - 1][0]);
                assert!(test.done(t_end), "{name}: not done at the end");
                assert_eq!(test.progress(t_end), 1.0, "{name}: progress at the end");

                let tare = test.finish(&Tare::new(n, res));
                assert_eq!(tare.res, res);
                worst_tare = worst_tare.max(check_matrices(&tare.zones, &want["tare"], name));
                let meta = &tare.to_json()[res.to_string()];
                assert_eq!(meta["source"], "tare test", "{name}: source");
                assert_eq!(meta["frames"], want["frames"], "{name}: frames");
                let sigma = meta["sigma"].as_array().unwrap();
                let want_sigma = want["sigma"].as_array().unwrap();
                assert_eq!(sigma.len(), want_sigma.len(), "{name}: sigma");
                for (s, (g, w)) in sigma.iter().zip(want_sigma).enumerate() {
                    let d = (num(g) - num(w)).abs();
                    worst_sigma = worst_sigma.max(d);
                    assert!(d <= 0.005, "{name}, S{}: sigma {g}, want {w}", s + 1);
                }
            }
            "edits" => {
                assert_eq!(input["unit"], "mm");
                let mut tare = Tare::new(n, res);
                tare.zones = matrices(&input["tare"], n);
                let steps = input["steps"].as_array().unwrap();
                let want_steps = want["steps"].as_array().unwrap();
                assert_eq!(steps.len(), want_steps.len(), "{name}");
                for (k, (step, w)) in steps.iter().zip(want_steps).enumerate() {
                    let at = format!("{name}, step {k}");
                    match step["op"].as_str().unwrap() {
                        "edit" => {
                            let sensor = step["sensor"].as_u64().unwrap() as usize;
                            let row = step["row"].as_u64().unwrap() as usize;
                            let col = step["col"].as_u64().unwrap() as usize;
                            let text = step["text"].as_str().unwrap().trim();
                            let mm = match text {
                                "" => None,
                                t => Some(t.replace(',', ".").parse::<f32>().unwrap()),
                            };
                            tare.edit(sensor, row * res + col, mm);
                        }
                        "undo" => assert!(tare.undo(), "{at}: nothing to undo"),
                        "clear" => tare.clear(),
                        other => panic!("{at}: op {other}"),
                    }
                    worst_tare = worst_tare.max(check_matrices(&tare.zones, &w["tare"], &at));
                }
            }
            "heights" => {
                let belt = num(&input["H"]);
                let mut tare = Tare::new(n, res);
                if input["tare_on"].as_bool().unwrap() {
                    tare.zones = matrices(&input["tare"], n);
                }
                let sensor = input["sensor"].as_u64().unwrap() as usize;
                let distances: Vec<f32> = grid(&input["distances"])
                    .iter()
                    .map(|&x| x as f32)
                    .collect();
                let f = &input["filter"];
                let settings = FilterSettings {
                    on: true,
                    max_height_mm: num(&f["max_height_mm"]),
                    spike_mm: num(&f["spike_mm"]),
                    confirm: f["confirm"].as_u64().unwrap() as u32,
                    fill: FillMode::Hold,
                    around: 1,
                };
                let raw = tare.heights(sensor, &distances, belt);
                let mut filter = ZoneFilter::new(n, res);
                let mut heights = filter.apply(sensor, &raw, 0.0, &settings).heights;
                apply_deadband(&mut heights, DEADBAND_MM as f32);
                let want_h = grid(&want["heights"]);
                assert_eq!(heights.len(), want_h.len(), "{name}");
                for (z, (&g, &w)) in heights.iter().zip(&want_h).enumerate() {
                    let d = (g as f64 - w).abs();
                    worst_h = worst_h.max(d);
                    assert!(d <= 0.05, "{name}, zone {z}: height {g}, want {w}");
                    if distances[z] == 0.0 {
                        assert_eq!(g, 0.0, "{name}, zone {z}: distance 0");
                    }
                }
            }
            other => panic!("{name}: op {other}"),
        }
    }
    println!("largest tare deviation from the viewer: {worst_tare} mm");
    println!("largest sigma deviation from the viewer: {worst_sigma} mm");
    println!("largest height deviation from the viewer: {worst_h} mm");
}

#[test]
fn settings_json_roundtrips() {
    let mut tare = Tare::new(3, 8);
    let mut m: Vec<f32> = (0..64).map(|z| 790.0 + z as f32 * 0.25).collect();
    m[5] = f32::NAN;
    tare.zones = vec![Some(m.clone()), Some(vec![f32::NAN; 64]), Some(m)];
    tare.edit(1, 9, Some(755.5));
    let mut tare = tare.for_resolution(4);
    tare.edit(2, 15, Some(801.25));
    tare.edit(0, 0, Some(10.0));

    let saved = tare.to_json();
    assert_eq!(saved["4"]["source"], "typed");
    assert!(saved["8"]["edited"].is_string());
    assert!(saved["8"]["dist"][1][0][0].is_null());
    assert_eq!(saved["8"]["dist"][1][1][1], json!(755.5));

    let back = Tare::from_json(&saved, 3, 4);
    assert_eq!(back, tare);
    assert_eq!(back.to_json(), saved);
    assert_eq!(back.for_resolution(8), tare.for_resolution(8));
}

#[test]
fn bad_input_does_not_panic() {
    let mut tare = Tare::new(3, 8);
    tare.zones = vec![Some(vec![790.0; 64]); 3];
    let belt = 800.0;

    // A frame that is not res x res uses the belt height; NaN and inf distances give 0.
    assert_eq!(tare.heights(0, &[700.0; 10], belt), vec![100.0; 10]);
    let mut frame = vec![700.0f32; 64];
    frame[1] = f32::NAN;
    frame[2] = f32::INFINITY;
    frame[3] = f32::NEG_INFINITY;
    frame[4] = -5.0;
    let h = tare.heights(0, &frame, belt);
    assert_eq!(&h[..6], &[90.0, 0.0, 0.0, 0.0, 0.0, 90.0]);
    // A sensor the tare does not know uses the belt height; heights stay within 0..belt.
    assert_eq!(tare.heights(7, &[700.0; 64], belt), vec![100.0; 64]);
    assert_eq!(tare.heights(0, &[-1e30; 64], belt), vec![0.0; 64]);
    tare.zones[1] = Some(vec![900.0; 64]);
    assert_eq!(tare.heights(1, &[1.0; 64], belt), vec![belt as f32; 64]);
    assert_eq!(tare.heights(0, &[700.0; 64], f64::NAN), vec![0.0; 64]);

    // Out-of-range edits change nothing and leave nothing to undo.
    for (s, z, mm) in [(3, 0, Some(500.0)), (0, 64, Some(500.0)), (0, 0, Some(9.0))] {
        tare.edit(s, z, mm);
    }
    tare.edit(0, 0, Some(10001.0));
    tare.edit(0, 0, Some(f32::NAN));
    assert!(!tare.undo());

    // Frames of the wrong length or sensor and odd readings are skipped or invalid.
    let mut test = TareTest::start(TestMode::Frames(3), 3, 0.0);
    test.feed(5, &[800.0; 64], 0.0);
    test.feed(0, &[800.0; 63], 0.0);
    test.feed(0, &[], 0.0);
    assert_eq!(test.progress(0.0), 0.0);
    for _ in 0..3 {
        let mut f = vec![800.0f32; 64];
        f[0] = f32::INFINITY;
        f[1] = f32::NAN;
        test.feed(0, &f, 0.0);
    }
    assert!(test.done(0.0));
    let out = test.finish(&Tare::new(3, 8));
    let z = out.zones[0].as_ref().unwrap();
    assert!(z[0].is_nan() && z[1].is_nan() && z[2] == 800.0);
    assert!(out.zones[1].as_ref().unwrap().iter().all(|v| v.is_nan()));

    // Too few frames: nothing changes.
    let mut test = TareTest::start(TestMode::Seconds(f64::NAN), 3, 0.0);
    assert!(test.done(0.0) && test.progress(f64::NAN) == 1.0);
    test.feed(0, &[800.0; 64], 0.0);
    assert_eq!(test.finish(&tare), tare);
    TareTest::start(TestMode::Seconds(5.0), 3, 0.0).cancel();

    // Malformed settings entries are skipped.
    let bad = json!({
        "8": {"dist": [[[1.0]]]},
        "x": {"dist": []},
        "4": [1, 2],
        "16": {"when": "now"},
        "2": {"dist": [[[1, "a"], [1, 2]], [[1, 2], [3, 4]], [[1, 2], [3, 4]]]},
        "1": {"dist": [[[1.5]], [[null]], [[2]]], "source": "typed"}
    });
    let t = Tare::from_json(&bad, 3, 8);
    assert!(t.zones.iter().all(|z| z.is_none()));
    let one = t.for_resolution(1);
    assert_eq!(one.zones[0], Some(vec![1.5]));
    assert_eq!(one.zones[2], Some(vec![2.0]));
    assert_eq!(Tare::from_json(&json!("tare"), 3, 8), Tare::new(3, 8));
}

#[test]
fn test_summary_and_running_means() {
    // Sensor 0: four steady 2x2 frames and one far reading in zone 0; sensor 1: two frames
    // (too few); zone 3 of sensor 0 never reads.
    let mut test = TareTest::start(TestMode::Seconds(5.0), 2, 0.0);
    assert!(test.running_means(2).is_none());
    for k in 0..4 {
        let z0 = if k == 3 { 900.0 } else { 500.0 };
        test.feed(0, &[z0, 600.0, 700.0, 0.0], 0.1);
    }
    test.feed(1, &[400.0, 400.0, 400.0, 400.0], 0.1);
    test.feed(1, &[402.0, 402.0, 402.0, 402.0], 0.2);
    assert_eq!(test.frames_done(), 2);

    let means = test.running_means(2).unwrap();
    assert_eq!(means.len(), 8);
    assert_eq!(means[0], 600.0);
    assert_eq!(means[1], 600.0);
    assert!(means[3].is_nan());
    assert_eq!(means[4], 401.0);

    let summary = test.summary();
    assert_eq!(summary.len(), 2);
    let s0 = &summary[0];
    assert_eq!(
        (s0.res, s0.sensor, s0.frames, s0.dropped, s0.unset),
        (2, 0, 4, 1, 1)
    );
    // Zone means 500, 600, 700 (the 900 mm reading dropped); every kept zone is steady.
    assert!((s0.mean_mm.unwrap() - 600.0).abs() < 1e-9);
    assert!(s0.sigma_mm.unwrap().abs() < 1e-9);
    let s1 = &summary[1];
    assert_eq!((s1.sensor, s1.frames), (1, 2));
    assert!(s1.mean_mm.is_none() && s1.sigma_mm.is_none());
}

#[test]
fn no_summary_without_enough_frames() {
    let mut test = TareTest::start(TestMode::Frames(10), 1, 0.0);
    test.feed(0, &[500.0; 4], 0.1);
    assert!(test.summary().is_empty());
}

#[test]
fn a_tare_taken_replaces_its_resolutions_only_and_can_be_undone() {
    let mut own = Tare::new(1, 4);
    own.edit(0, 0, Some(700.0));
    let mut own = own.for_resolution(8);
    own.edit(0, 0, Some(701.0));
    let before = own.to_json();
    let zones = vec![vec![812.5; 8]; 8];
    let file = serde_json::json!({
        "8": {"when": "x", "dist": [zones]},
        "4": {"dist": [[[1.0]]]},
        "y": 1
    });
    assert_eq!(own.take(&file), [8]);
    let after = own.to_json();
    assert_eq!(after["8"], file["8"]);
    assert_eq!(after["4"], before["4"]);
    // The same again is taken, but there is nothing more to undo.
    assert_eq!(own.take(&file), [8]);
    assert!(own.undo());
    assert_eq!(own.to_json(), before);
    assert_eq!(own.take(&serde_json::Value::Null), [0usize; 0]);
}
