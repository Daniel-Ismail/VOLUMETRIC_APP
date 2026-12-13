mod common;

use mining_sentry_core::geometry::Geometry;
use mining_sentry_core::track::{BeltTrack, TrackState, load_centre_mm};

use common::{load, num};

fn close(a: f64, b: f64) -> bool {
    if b.is_nan() {
        return a.is_nan();
    }
    (a - b).abs() <= 1e-9
}

fn mm_text(mm: f64) -> String {
    format!("{:.0} mm", mm)
}

#[test]
fn track_matches_the_viewer() {
    let vectors = load("track");
    for case in vectors["cases"].as_array().unwrap() {
        let name = case["name"].as_str().unwrap();
        let input = &case["input"];
        let mut track = BeltTrack::new(
            num(&input["max_mm"]),
            num(&input["wobble_mm"]),
            num(&input["window_s"]),
            num(&input["tau_s"]),
        );
        let steps = input["steps"].as_array().unwrap();
        let expected = case["expected"]["steps"].as_array().unwrap();
        assert_eq!(steps.len(), expected.len(), "{name}");
        for (i, (step, want)) in steps.iter().zip(expected).enumerate() {
            if step.get("set_centre").is_some() {
                track.set_centre();
            } else {
                track.update(num(&step["centre_mm"]), num(&step["t"]));
            }
            let at = format!("{name} step {i}");
            assert_eq!(track.state.name(), want["state"].as_str().unwrap(), "{at}");
            assert!(
                close(track.offset_mm(), num(&want["offset_mm"])),
                "{at} offset"
            );
            assert!(close(track.pp_mm, num(&want["pp_mm"])), "{at} pp");
            assert_eq!(track.text(&mm_text), want["text"].as_str().unwrap(), "{at}");
        }
    }
    // Ties round to even, like the viewer's own formatting.
    assert_eq!(mm_text(12.5), "12 mm");
    assert_eq!(mm_text(13.5), "14 mm");
}

#[test]
fn gap_and_reset() {
    let mut track = BeltTrack::default();
    track.update(10.0, 0.0);
    track.update(f64::NAN, 5.0);
    assert_eq!(track.centre_mm, 10.0);
    assert_eq!(track.state, TrackState::Ok);
    track.update(f64::NAN, 10.5);
    assert!(track.centre_mm.is_nan());
    assert_eq!(track.state, TrackState::None);
    assert_eq!(track.text(&mm_text), "no load");
    track.update(-7.0, 11.0);
    assert_eq!(track.centre_mm, -7.0);
}

#[test]
fn load_centre_of_a_flat_layer_is_zero() {
    let geo = Geometry::new(3, 8, 800.0, 300.0, 4);
    let n = geo.nx * geo.ny;
    let flat = vec![100.0_f32; n];
    assert!(load_centre_mm(&flat, &geo, 15.0).abs() < 1e-3);

    let mut right = vec![0.0_f32; n];
    for r in 0..geo.ny {
        for c in geo.nx / 2..geo.nx {
            right[r * geo.nx + c] = 100.0;
        }
    }
    assert!(load_centre_mm(&right, &geo, 15.0) > 0.0);

    assert!(load_centre_mm(&vec![0.0_f32; n], &geo, 15.0).is_nan());
}
