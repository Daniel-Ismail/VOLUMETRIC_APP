use mining_sentry_core::demo::{DEMO_FPS, DEMO_SPEED_MMS, DEMO_TROUGH_MM, DemoScene, link_text};
use mining_sentry_core::parser::{Event, Frame, FrameParser};

const H: f64 = 800.0;
const STATE_LINE: &str = "[ToF] state: S1 RUNNING S2 RUNNING S3 RUNNING";

fn scene() -> DemoScene {
    DemoScene::new(3, 8, H, 300.0, 7)
}

/// Runs the lines of one step through the parser and returns its frames.
fn frames_of(parser: &mut FrameParser, lines: &[String]) -> Vec<Frame> {
    lines
        .iter()
        .filter_map(|l| match parser.feed_line(l) {
            Some(Event::Frame(f)) => Some(f),
            _ => None,
        })
        .collect()
}

#[test]
fn constants_and_link_text() {
    assert_eq!(DEMO_SPEED_MMS, 260.0);
    assert_eq!(DEMO_TROUGH_MM, 45.0);
    assert_eq!(DEMO_FPS, 15.0);
    assert_eq!(link_text(), "DEMO \u{b7} simulated belt");
}

#[test]
fn demo_lines_parse_as_frames() {
    let mut demo = scene();
    let mut parser = FrameParser::new();
    for k in 1..=150 {
        let lines = demo.step(k as f64 / DEMO_FPS);
        assert_eq!(lines[0], " SENSOR MATRIX ");
        if k <= 30 {
            let frames = frames_of(&mut parser, &lines);
            assert_eq!(frames.len(), 3, "step {k}");
            for (i, f) in frames.iter().enumerate() {
                assert_eq!(usize::from(f.sensor), i + 1);
                assert_eq!(f.res, 8);
                assert_eq!(f.values.len(), 64);
                assert!(
                    f.values
                        .iter()
                        .all(|&v| (0.0..=(H + 30.0) as f32).contains(&v))
                );
            }
            assert_eq!(parser.bad_frames, 0);
            // The rows are the firmware's: five columns per value and a space.
            let row = &lines[2];
            assert_eq!(row.len(), 8 * 6);
            assert!(row.ends_with(' '));
        }
        let has_state = lines.iter().any(|l| l == STATE_LINE);
        assert_eq!(has_state, k == 150, "step {k}");
    }
}

/// Heights `H - distance` of every valid zone of one step.
fn heights(lines: &[String]) -> Vec<f64> {
    let mut parser = FrameParser::new();
    frames_of(&mut parser, lines)
        .iter()
        .flat_map(|f| f.values.clone())
        .filter(|&d| d > 0.0)
        .map(|d| H - f64::from(d))
        .collect()
}

#[test]
fn demo_has_a_moving_load() {
    let mut demo = scene();
    let mut seen = false;
    for k in 1..=(5 * 15) {
        let h = heights(&demo.step(k as f64 / DEMO_FPS));
        // Most zones of a step are material or belt; the tallest few may be
        // ghosts, so look at the fourth tallest zone.
        let mut sorted = h.clone();
        sorted.sort_by(|a, b| b.total_cmp(a));
        // Ghosts average about 1.15 per step (0.6 % of 192 zones): the fourth
        // tallest zone is material, not a ghost.
        if sorted[3] > 100.0 {
            seen = true;
        }
    }
    assert!(seen, "no load above 100 mm in 5 s");

    let mut empty = scene();
    empty.empty = true;
    let (mut zones, mut spikes) = (0usize, 0usize);
    for k in 1..=(5 * 15) {
        let h = heights(&empty.step(k as f64 / DEMO_FPS));
        zones += 3 * 64;
        let over = h.iter().filter(|&&v| v > 60.0).count();
        // A ghost is a lone spike: never more than a handful in one step.
        assert!(over <= 6, "step {k}: {over} zones above 60 mm");
        spikes += over;
    }
    // Ghosts are drawn with probability 0.6 % per zone.
    let frac = spikes as f64 / zones as f64;
    assert!(frac <= 0.012, "spike fraction {frac}");
}

#[test]
fn belt_emptied_under_load() {
    // A tare test starts while items are on the belt: they vanish at once,
    // and the load comes back when the test ends.
    let mut demo = scene();
    let mut k = 0;
    let mut loaded = false;
    while k < 3 * 15 {
        k += 1;
        let mut h = heights(&demo.step(k as f64 / DEMO_FPS));
        h.sort_by(|a, b| b.total_cmp(a));
        loaded |= h[3] > 100.0;
    }
    assert!(loaded, "no load on the belt before emptying");

    demo.empty = true;
    for _ in 0..30 {
        k += 1;
        let h = heights(&demo.step(k as f64 / DEMO_FPS));
        let over = h.iter().filter(|&&v| v > 60.0).count();
        assert!(over <= 6, "step {k}: {over} zones above 60 mm while empty");
    }

    demo.empty = false;
    let mut back = false;
    for _ in 0..(5 * 15) {
        k += 1;
        let mut h = heights(&demo.step(k as f64 / DEMO_FPS));
        h.sort_by(|a, b| b.total_cmp(a));
        back |= h[3] > 100.0;
    }
    assert!(back, "no load after the belt was emptied");
}

#[test]
fn empty_belt_shows_the_trough() {
    let mut demo = scene();
    demo.empty = true;
    let mut parser = FrameParser::new();
    let mut edge = Vec::new();
    let mut middle = Vec::new();
    for k in 1..=30 {
        for f in frames_of(&mut parser, &demo.step(k as f64 / DEMO_FPS)) {
            for (i, &d) in f.values.iter().enumerate() {
                if d <= 0.0 || d < (H as f32) - 60.0 {
                    continue; // invalid zone or ghost
                }
                let col = i % 8;
                match (f.sensor, col) {
                    (1, 0) | (3, 7) => edge.push(H - f64::from(d)),
                    (2, _) => middle.push(H - f64::from(d)),
                    _ => {}
                }
            }
        }
    }
    let mean = |v: &[f64]| v.iter().sum::<f64>() / v.len() as f64;
    assert!(mean(&middle).abs() < 2.0, "middle {}", mean(&middle));
    assert!(
        mean(&edge) > 30.0 && mean(&edge) < DEMO_TROUGH_MM,
        "edge {}",
        mean(&edge)
    );
}

/// Height maps (rows along the belt) of sensor 2 at steps `dt` apart, from
/// a scene paced at that interval.
fn maps(dt: f64, steps: usize) -> Vec<Vec<f64>> {
    let mut demo = scene();
    let mut parser = FrameParser::new();
    (1..=steps)
        .map(|k| {
            let f = frames_of(&mut parser, &demo.step(k as f64 * dt));
            f[1].values.iter().map(|&d| H - f64::from(d)).collect()
        })
        .collect()
}

/// The shift in rows (0..=3) that best matches each map to the next one.
fn best_shift(maps: &[Vec<f64>]) -> usize {
    let cost = |k: usize| -> f64 {
        maps.windows(2)
            .map(|w| {
                let mut sum = 0.0;
                for r in 0..8 - k {
                    for c in 0..8 {
                        sum += (w[0][r * 8 + c] - w[1][(r + k) * 8 + c]).abs();
                    }
                }
                sum / ((8 - k) * 8) as f64
            })
            .sum()
    };
    (0..=3)
        .min_by(|&a, &b| cost(a).total_cmp(&cost(b)))
        .unwrap()
}

#[test]
fn load_moves_along_the_belt() {
    // One zone is 82.8 mm at 800 mm: the belt moves one row in 0.319 s.
    let row_s = 2.0 * H * 22.5f64.to_radians().tan() / 8.0 / DEMO_SPEED_MMS;
    assert_eq!(best_shift(&maps(row_s, 60)), 1);
}

#[test]
fn slow_caller_does_not_slow_the_belt() {
    // Paced at half the rate, the load moves two rows per call.
    let row_s = 2.0 * H * 22.5f64.to_radians().tan() / 8.0 / DEMO_SPEED_MMS;
    assert_eq!(best_shift(&maps(2.0 * row_s, 30)), 2);
}

#[test]
fn demo_is_deterministic() {
    let mut a = scene();
    let mut b = scene();
    for k in 1..=60 {
        let t = k as f64 / DEMO_FPS;
        assert_eq!(a.step(t), b.step(t));
    }
    let mut c = DemoScene::new(3, 8, H, 300.0, 8);
    let mut d = scene();
    assert_ne!(c.step(0.1), d.step(0.1));
}

#[test]
fn four_by_four_frames() {
    let mut demo = DemoScene::new(3, 4, H, 300.0, 7);
    let mut parser = FrameParser::new();
    let frames = frames_of(&mut parser, &demo.step(0.5));
    assert_eq!(frames.len(), 3);
    assert!(frames.iter().all(|f| f.res == 4 && f.values.len() == 16));
    demo.set_geometry(3, 8, H, 300.0);
    let frames = frames_of(&mut parser, &demo.step(0.6));
    assert!(frames.iter().all(|f| f.res == 8));
}
