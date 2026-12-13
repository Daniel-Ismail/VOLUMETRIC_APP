mod common;

use mining_sentry_core::parser::{Event, Frame, FrameParser, Mode};
use serde_json::Value;

use common::{load, num};

fn mode(name: &str) -> Mode {
    match name {
        "SENSOR OUTPUT" => Mode::SensorOutput,
        "STATUS PAGE" => Mode::StatusPage,
        "SILENT" => Mode::Silent,
        other => panic!("unknown mode {other:?}"),
    }
}

fn expected_event(v: &Value) -> Event {
    if let Some(f) = v.get("frame") {
        let values = f["values"]
            .as_array()
            .unwrap()
            .iter()
            .flat_map(|row| row.as_array().unwrap().iter().map(|x| num(x) as f32))
            .collect();
        Event::Frame(Frame {
            sensor: f["sensor"].as_u64().unwrap() as u8,
            res: f["res"].as_u64().unwrap() as u8,
            values,
        })
    } else if let Some(s) = v.get("speed") {
        let spread = match &s["spread"] {
            Value::Null => None,
            x => Some(num(x)),
        };
        Event::Speed {
            mm_s: num(&s["mm_s"]),
            spread,
        }
    } else if let Some(m) = v.get("mode") {
        Event::Mode(mode(m.as_str().unwrap()))
    } else {
        panic!("unknown event {v}")
    }
}

#[test]
fn parser_matches_the_viewer() {
    let vectors = load("parser");
    let cases = vectors["cases"].as_array().unwrap();
    assert!(!cases.is_empty());
    for case in cases {
        let name = case["name"].as_str().unwrap();
        let mut p = FrameParser::new();
        let got: Vec<Event> = case["input"]["lines"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|l| p.feed_line(l.as_str().unwrap()))
            .collect();
        let want: Vec<Event> = case["expected"]["events"]
            .as_array()
            .unwrap()
            .iter()
            .map(expected_event)
            .collect();
        assert_eq!(got, want, "{name}: events");
        assert_eq!(
            u64::from(p.bad_frames),
            case["expected"]["bad_frames"].as_u64().unwrap(),
            "{name}: bad_frames"
        );
    }
}

#[test]
fn garbage_never_panics() {
    let mut p = FrameParser::new();
    let mut rng = 0x9E3779B97F4A7C15u64;
    let bytes: Vec<u8> = (0..65536)
        .map(|_| {
            rng ^= rng << 13;
            rng ^= rng >> 7;
            rng ^= rng << 17;
            rng as u8
        })
        .collect();
    let (mut out, mut raw) = (Vec::new(), Vec::new());
    p.feed_bytes(&bytes, &mut out, &mut raw);
    p.feed_bytes(b"Sensor 1 results:\n", &mut out, &mut raw);
    for _ in 0..8 {
        p.feed_bytes(b"800 800 800 800 800 800 800 800\n", &mut out, &mut raw);
    }
    assert!(matches!(out.last(), Some(Event::Frame(f)) if f.sensor == 1 && f.res == 8));
}

#[test]
fn frame_index_counts_from_0() {
    let frame = |sensor| Frame {
        sensor,
        res: 4,
        values: vec![0.0; 16],
    };
    assert_eq!(frame(1).index(3), Some(0));
    assert_eq!(frame(3).index(3), Some(2));
    assert_eq!(frame(0).index(3), None);
    assert_eq!(frame(4).index(3), None);
    assert_eq!(FrameParser::default().bad_frames, 0);
}

#[test]
fn clear_partial_drops_only_the_unfinished_line() {
    let mut p = FrameParser::new();
    let (mut out, mut raw) = (Vec::new(), Vec::new());
    // A frame in progress, then half a row from a connection that ended.
    p.feed_bytes(
        b"Sensor 2 results:\n10 20 30 40\n123 456",
        &mut out,
        &mut raw,
    );
    p.clear_partial();
    p.feed_bytes(b"50 60 70 80\n1 2 3 4\n5 6 7 8\n", &mut out, &mut raw);
    assert_eq!(
        out,
        vec![Event::Frame(Frame {
            sensor: 2,
            res: 4,
            values: vec![
                10.0, 20.0, 30.0, 40.0, 50.0, 60.0, 70.0, 80.0, 1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0,
                8.0
            ],
        })]
    );
    assert_eq!(raw[2], "50 60 70 80");
    assert_eq!(p.bad_frames, 0);

    // A clean frame after a cleared partial line arrives whole.
    p.feed_bytes(b"123 456", &mut out, &mut raw);
    p.clear_partial();
    let frame = b"Sensor 1 results:\n1 2 3 4\n1 2 3 4\n1 2 3 4\n9 9 9 9\n";
    p.feed_bytes(frame, &mut out, &mut raw);
    assert!(matches!(
        out.last(),
        Some(Event::Frame(f)) if f.sensor == 1 && f.values[0] == 1.0 && f.values[15] == 9.0
    ));
    assert_eq!(p.bad_frames, 0);
}
