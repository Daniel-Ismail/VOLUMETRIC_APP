//! The window record: its file, the monitors it fits, and which geometries it takes.

use std::fs;
use std::path::PathBuf;
use std::time::{Duration, Instant};

use mining_sentry_lib::window_state::{
    SAVE_INTERVAL, WindowRecord, WindowTracker, fits, fitted, load, save,
};

/// A scratch folder, removed when the guard is dropped.
struct Scratch(PathBuf);

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn scratch(name: &str) -> Scratch {
    let dir = std::env::temp_dir().join(format!(
        "mining-sentry-window-{name}-{}",
        std::process::id()
    ));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    Scratch(dir)
}

fn normal(x: i32, y: i32, w: u32, h: u32) -> WindowRecord {
    WindowRecord {
        x,
        y,
        w,
        h,
        maximised: false,
    }
}

fn maximised(r: WindowRecord) -> WindowRecord {
    WindowRecord {
        maximised: true,
        ..r
    }
}

const PLACE: WindowRecord = WindowRecord {
    x: 100,
    y: 100,
    w: 1440,
    h: 900,
    maximised: false,
};
/// What a maximised window reports on Windows.
const FULL: WindowRecord = WindowRecord {
    x: -8,
    y: -8,
    w: 1936,
    h: 1056,
    maximised: false,
};

#[test]
fn window_record_round_trips_and_fits() {
    let dir = scratch("record");
    let path = dir.0.join("window.json");
    assert_eq!(load(&path), None);
    for r in [PLACE, maximised(normal(-1900, 20, 1280, 720))] {
        save(&path, &r).unwrap();
        assert_eq!(load(&path), Some(r));
    }
    assert!(!dir.0.join("window.json.tmp").exists());

    let one = [(0, 0, 1920, 1080)];
    assert!(fits(&normal(100, 100, 1440, 900), &one));
    assert!(!fits(&normal(3000, 0, 1440, 900), &one));
    assert!(!fits(&normal(0, 0, 1000, 700), &one));
}

#[test]
fn a_record_needs_its_title_strip_on_one_monitor() {
    let one = [(0, 0, 1920, 1080)];
    // A hundred pixels of the strip's width, to either side.
    assert!(fits(&normal(1820, 0, 1440, 900), &one));
    assert!(!fits(&normal(1821, 0, 1440, 900), &one));
    assert!(fits(&normal(-1340, 0, 1440, 900), &one));
    assert!(!fits(&normal(-1341, 0, 1440, 900), &one));
    // Half the strip's height is enough to grab the title bar; Windows itself can put the top
    // a little above the monitor.
    for (y, ok) in [(-10, true), (-20, true), (-21, false), (-30, false)] {
        assert_eq!(fits(&normal(100, y, 1440, 900), &one), ok, "{y}");
    }
    assert!(fits(&normal(100, 1060, 1440, 900), &one));
    assert!(!fits(&normal(100, 1061, 1440, 900), &one));
    assert!(!fits(&normal(-1340, -800, 1440, 900), &one));
    // Sixty pixels on each of two monitors are on neither.
    let gap = [(0, 0, 160, 1080), (1480, 0, 1920, 1080)];
    assert!(!fits(&normal(100, 0, 1440, 900), &gap));
    // A second monitor on the left, and no monitor at all.
    let two = [(0, 0, 1920, 1080), (-1920, 0, 1920, 1080)];
    assert!(fits(&normal(-1800, 0, 1440, 900), &two));
    assert!(!fits(&normal(-1800, 0, 1440, 900), &one));
    assert!(!fits(&PLACE, &[]));
    assert!(!fits(&normal(0, 0, 1280, 719), &one));
    assert!(!fits(&normal(i32::MAX, i32::MAX, u32::MAX, u32::MAX), &one));
}

#[test]
fn a_record_larger_than_every_monitor_is_cut_to_the_largest() {
    let laptop = (0, 0, 1366, 768);
    let desk = (1366, 0, 1920, 1080);
    // From a 2560 by 1440 monitor: the whole window is on the laptop's.
    let large = normal(300, 200, 2400, 1300);
    let cut = fitted(large, &[laptop]);
    assert_eq!(cut, normal(0, 0, 1366, 768));
    assert!(fits(&cut, &[laptop]));
    // The largest of two, wherever the record was; the flag stays.
    assert_eq!(
        fitted(maximised(large), &[laptop, desk]),
        maximised(normal(1366, 0, 1920, 1080))
    );
    // Too wide alone: the height stays, and the place as far as the window lies within.
    assert_eq!(
        fitted(normal(1500, 100, 2000, 800), &[laptop, desk]),
        normal(1366, 100, 1920, 800)
    );
    assert_eq!(
        fitted(normal(1500, 600, 2000, 800), &[laptop, desk]),
        normal(1366, 280, 1920, 800)
    );
    // Not below the smallest window: the title bar is on the monitor all the same.
    let small = [(100, 50, 1024, 600)];
    let cut = fitted(large, &small);
    assert_eq!(cut, normal(100, 50, 1280, 720));
    assert!(fits(&cut, &small));
    assert!(fits(
        &fitted(normal(i32::MIN, i32::MAX, u32::MAX, u32::MAX), &small),
        &small
    ));
    // A window that one of the monitors holds is left as it is, off the screen or not.
    for r in [PLACE, normal(3000, 0, 1440, 900), normal(0, 0, 1000, 700)] {
        assert_eq!(fitted(r, &[laptop, desk]), r);
    }
    // A window below the smallest in one direction is no record, too large or not.
    assert!(!fits(
        &fitted(normal(0, 0, 3000, 100), &[laptop]),
        &[laptop]
    ));
    assert_eq!(fitted(large, &[]), large);
}

#[test]
fn a_file_that_is_no_record_is_none() {
    let dir = scratch("broken");
    let path = dir.0.join("window.json");
    for text in [
        "",
        "{\"x\": 1",
        "[]",
        "{\"x\": 1, \"y\": 2}",
        "{\"x\": 1, \"y\": 2, \"w\": -5, \"h\": 900, \"maximised\": false}",
    ] {
        fs::write(&path, text).unwrap();
        assert_eq!(load(&path), None, "{text}");
    }
    assert!(save(&dir.0.join("missing").join("window.json"), &PLACE).is_err());
}

#[test]
fn a_maximised_geometry_is_never_the_normal_one() {
    let dir = scratch("maximised");
    let mut t = WindowTracker::new(dir.0.join("window.json"), Some(PLACE));
    // The window is told as maximised at once.
    t.seen(maximised(FULL));
    assert_eq!(t.record(), Some(maximised(PLACE)));
    // Back to normal, then maximised with the new position told before the state.
    let moved = normal(140, 90, 1500, 950);
    t.seen(moved);
    assert_eq!(t.record(), Some(moved));
    t.seen(FULL);
    t.seen(maximised(FULL));
    t.seen(maximised(FULL));
    assert_eq!(t.record(), Some(maximised(moved)));
    // The same after it was minimised, which has no size.
    t.seen(normal(-32000, -32000, 0, 0));
    assert_eq!(t.record(), Some(maximised(moved)));
    t.seen(FULL);
    t.seen(maximised(FULL));
    assert_eq!(t.record(), Some(maximised(moved)));
    // A window never seen in its normal place has nothing to store.
    let mut t = WindowTracker::new(dir.0.join("window.json"), None);
    t.seen(FULL);
    t.seen(maximised(FULL));
    assert_eq!(t.record(), None);
}

#[test]
fn the_record_is_written_at_most_every_two_seconds() {
    let dir = scratch("cadence");
    let path = dir.0.join("window.json");
    assert_eq!(SAVE_INTERVAL, Duration::from_secs(2));
    let mut t = WindowTracker::new(path.clone(), Some(PLACE));
    let t0 = Instant::now();
    let ms = |n| t0 + Duration::from_millis(n);
    let first = normal(200, 150, 1440, 900);
    t.seen(first);
    assert!(t.save_due(t0).unwrap());
    assert_eq!(load(&path), Some(first));
    let moved = normal(300, 200, 1440, 900);
    t.seen(moved);
    assert!(!t.save_due(ms(1999)).unwrap());
    assert_eq!(load(&path), Some(first));
    assert!(t.save_due(ms(2000)).unwrap());
    assert_eq!(load(&path), Some(moved));
    // The exit does not wait.
    t.seen(maximised(FULL));
    assert!(!t.save_due(ms(2001)).unwrap());
    t.save_now().unwrap();
    assert_eq!(load(&path), Some(maximised(moved)));
    // Unchanged: the file is left alone, at the exit too.
    fs::remove_file(&path).unwrap();
    assert!(!t.save_due(ms(9000)).unwrap());
    t.save_now().unwrap();
    assert!(!path.exists());
}

#[test]
fn the_default_place_does_not_replace_the_record() {
    let dir = scratch("default");
    let path = dir.0.join("window.json");
    // The record of a monitor that is not there now.
    let away = normal(-1800, 40, 1500, 950);
    save(&path, &away).unwrap();
    let mut t = WindowTracker::new(path.clone(), None);
    let t0 = Instant::now();
    assert!(!t.save_due(t0).unwrap());
    // The window at its default place, told more than once, and minimised.
    for seen in [PLACE, PLACE, normal(-32000, -32000, 0, 0)] {
        t.seen(seen);
        assert!(!t.save_due(t0).unwrap());
    }
    t.save_now().unwrap();
    assert_eq!(load(&path), Some(away));
    // The user moves it.
    let moved = normal(101, 100, 1440, 900);
    t.seen(moved);
    assert!(t.save_due(t0).unwrap());
    assert_eq!(load(&path), Some(moved));
}

#[test]
fn a_start_maximised_at_the_default_place_does_not_replace_the_record() {
    let dir = scratch("default-maximised");
    let path = dir.0.join("window.json");
    let away = normal(-1800, 40, 1500, 950);
    save(&path, &away).unwrap();
    let mut t = WindowTracker::new(path.clone(), Some(maximised(PLACE)));
    let t0 = Instant::now();
    // The app maximises the window: its new position is told before its state.
    for seen in [FULL, maximised(FULL)] {
        t.seen(seen);
    }
    assert!(!t.save_due(t0).unwrap());
    t.save_now().unwrap();
    assert_eq!(load(&path), Some(away));
    // The user restores it.
    t.seen(PLACE);
    assert!(t.save_due(t0).unwrap());
    assert_eq!(load(&path), Some(PLACE));
}

#[test]
fn a_failed_write_is_tried_again_later() {
    let dir = scratch("failed");
    let folder = dir.0.join("data");
    let path = folder.join("window.json");
    let mut t = WindowTracker::new(path.clone(), None);
    let t0 = Instant::now();
    let secs = |n| t0 + Duration::from_secs(n);
    t.seen(PLACE);
    let moved = normal(300, 200, 1440, 900);
    t.seen(moved);
    assert!(t.save_due(t0).is_err());
    fs::create_dir_all(&folder).unwrap();
    // Between two tries nothing is written, and that is no success.
    assert!(!t.save_due(secs(1)).unwrap());
    assert!(!path.exists());
    assert!(t.save_due(secs(2)).unwrap());
    assert_eq!(load(&path), Some(moved));
    // A later failure is told again.
    fs::remove_dir_all(&folder).unwrap();
    t.seen(PLACE);
    assert!(t.save_due(secs(4)).is_err());
}
