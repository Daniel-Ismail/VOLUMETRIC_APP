mod common;

use mining_sentry_core::motion::{BeltMotion, shift_1d, upsample};
use serde_json::Value;

use common::{load, num};

/// A res x res grid of heights from a vector file, row-major.
fn grid(v: &Value) -> Vec<f64> {
    v.as_array()
        .unwrap()
        .iter()
        .flat_map(|row| row.as_array().unwrap().iter().map(num))
        .collect()
}

fn close(a: f64, b: f64) -> bool {
    if b.is_nan() {
        return a.is_nan();
    }
    (a - b).abs() <= 1e-9 * b.abs().max(1.0)
}

#[test]
fn upsample_matches_the_reference() {
    let fine = upsample(&[0., 0., 100., 0., 0., 0., 0., 0.], 4);
    assert_eq!(fine.len(), 29);
    let expected = [
        0.0, -2.34375, -6.25, -7.03125, 0.0, 22.65625, 56.25, 86.71875, 100.0, 86.71875, 56.25,
        22.65625, 0.0,
    ];
    for (i, (a, b)) in fine.iter().zip(expected.iter()).enumerate() {
        assert!((a - b).abs() <= 1e-12, "sample {i}: {a} against {b}");
    }
}

#[test]
fn shift_matches_the_reference() {
    let p0 = upsample(&[300., 320., 500., 340., 310., 300., 450., 300.], 4);
    let mut p1 = vec![p0[0]; 3];
    p1.extend_from_slice(&p0[..p0.len() - 3]);
    let (shift, corr) = shift_1d(&p0, &p1, 21, 5.0);
    assert!((shift - 3.011933476390998).abs() <= 1e-9, "shift {shift}");
    assert!((corr - 0.9430261073976359).abs() <= 1e-9, "corr {corr}");

    assert_eq!(shift_1d(&p0, &p0, 21, 5.0), (0.0, 1.0));

    let ramp: Vec<f64> = (0..29).map(|i| 10.0 * i as f64).collect();
    let raised: Vec<f64> = ramp.iter().map(|v| v + 5.0).collect();
    let (shift, corr) = shift_1d(&ramp, &raised, 21, 5.0);
    assert!(shift.is_nan(), "shift {shift}");
    assert_eq!(corr, 1.0);
}

#[test]
fn motion_matches_the_viewer() {
    let vectors = load("motion");
    let cases = vectors["cases"].as_array().unwrap();
    assert_eq!(cases.len(), 21);
    for case in cases {
        let name = case["name"].as_str().unwrap();
        let input = &case["input"];
        let mut motion = BeltMotion::new(
            num(&input["zone_mm"]),
            input["res"].as_u64().unwrap() as usize,
        );
        let frames = input["frames"].as_array().unwrap();
        let checks = case["expected"]["after_frames"].as_array().unwrap();
        let mut next = checks.iter().peekable();
        for (index, frame) in frames.iter().enumerate() {
            let frame = frame.as_array().unwrap();
            let t = num(&frame[0]);
            let sensor = frame[1].as_u64().unwrap() as usize;
            motion.update(sensor, &grid(&frame[2]), t);
            while let Some(check) = next.next_if(|c| c["frame"].as_u64() == Some(index as u64)) {
                let speed = num(&check["speed_mms"]);
                assert!(
                    close(motion.speed_mms, speed),
                    "{name}, frame {index}: speed {} against {speed}",
                    motion.speed_mms
                );
                let spread = num(&check["spread_mms"]);
                assert!(
                    close(motion.spread_mms, spread),
                    "{name}, frame {index}: spread {} against {spread}",
                    motion.spread_mms
                );
                assert_eq!(
                    motion.axis.name(),
                    check["axis"].as_str().unwrap(),
                    "{name}, frame {index}: axis"
                );
                assert_eq!(
                    i64::from(motion.direction),
                    check["direction"].as_i64().unwrap(),
                    "{name}, frame {index}: direction"
                );
                assert_eq!(
                    motion.label(),
                    check["label"].as_str().unwrap(),
                    "{name}, frame {index}: label"
                );
            }
        }
        assert!(next.next().is_none(), "{name}: checks left over");
    }
}
