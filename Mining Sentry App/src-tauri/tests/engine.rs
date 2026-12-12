//! The processing thread: snapshots from the simulated belt, pause, command replies, CSV
//! exports, and a reader that floods the engine.

use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use clap::Parser;
use mining_sentry_core::flow::mode_change_text;
use mining_sentry_core::parser::{Event, Frame};
use mining_sentry_core::settings::{Settings, SpeedMode};
use mining_sentry_core::tare::TestMode;
use mining_sentry_lib::args::Args;
use mining_sentry_lib::engine::{Engine, EngineCmd, EngineHandle};
use mining_sentry_lib::logging::Logger;
use mining_sentry_lib::paths::AppPaths;
use mining_sentry_lib::snapshot::MAGIC;
use mining_sentry_lib::sources::{Clock, ReaderMsg};
use mining_sentry_lib::store::StoreHandle;
use serde_json::Value;

/// A scratch folder, removed when the guard is dropped.
struct Scratch(PathBuf);

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn scratch(name: &str) -> Scratch {
    let dir = std::env::temp_dir().join(format!(
        "mining-sentry-engine-{name}-{}",
        std::process::id()
    ));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    Scratch(dir)
}

fn paths_in(dir: &Path) -> AppPaths {
    AppPaths {
        exe_dir: dir.to_path_buf(),
        data_dir: dir.join("data"),
        exports_dir: dir.join("exports"),
        fallback: false,
    }
}

/// An engine over the arguments `argv`, its folders in `dir`.
fn start(dir: &Path, argv: &[&str]) -> EngineHandle {
    let args =
        Args::try_parse_from(std::iter::once("MiningSentry").chain(argv.iter().copied())).unwrap();
    let log = Logger::open(&dir.join("test.log"));
    EngineHandle::start(
        Settings::default(),
        &args,
        paths_in(dir),
        StoreHandle::disabled(),
        log,
    )
}

/// The named arrays of a snapshot, as raw bytes.
type Arrays = Vec<(String, Vec<u8>)>;

/// The head and the named arrays of a snapshot; None for the empty frame.
fn decode(bytes: &[u8]) -> Option<(Value, Arrays)> {
    assert_eq!(&bytes[..4], MAGIC);
    let head_len = u32::from_le_bytes(bytes[4..8].try_into().unwrap()) as usize;
    if head_len == 0 {
        return None;
    }
    let head: Value = serde_json::from_reader(&bytes[8..8 + head_len]).unwrap();
    let mut at = 8 + head_len;
    let mut arrays = Vec::new();
    for desc in head["arrays"].as_array().unwrap() {
        let kind = bytes[at];
        let count = u32::from_le_bytes(bytes[at + 1..at + 5].try_into().unwrap()) as usize;
        at += 5;
        let size = if kind == 1 { 4 } else { 1 };
        assert_eq!(desc["count"].as_u64().unwrap() as usize, count);
        arrays.push((
            desc["name"].as_str().unwrap().to_string(),
            bytes[at..at + count * size].to_vec(),
        ));
        at += count * size;
    }
    assert_eq!(at, bytes.len());
    Some((head, arrays))
}

fn f32s(bytes: &[u8]) -> Vec<f32> {
    bytes
        .chunks(4)
        .map(|b| f32::from_le_bytes(b.try_into().unwrap()))
        .collect()
}

fn array<'a>(arrays: &'a [(String, Vec<u8>)], name: &str) -> &'a [u8] {
    &arrays.iter().find(|(n, _)| n == name).unwrap().1
}

/// The newest snapshot once `ok` holds for its head, within `limit`.
fn wait_for(
    engine: &EngineHandle,
    limit: Duration,
    ok: impl Fn(&Value) -> bool,
) -> (Value, Vec<(String, Vec<u8>)>) {
    let end = Instant::now() + limit;
    loop {
        if let Some((head, arrays)) = decode(&engine.snapshot())
            && ok(&head)
        {
            return (head, arrays);
        }
        assert!(Instant::now() < end, "no such snapshot within {limit:?}");
        std::thread::sleep(Duration::from_millis(20));
    }
}

#[test]
fn demo_engine_publishes_snapshots() {
    let dir = scratch("demo");
    let engine = start(&dir.0, &["--demo"]);
    std::thread::sleep(Duration::from_secs(2));
    let seq0 = engine.seq();
    assert!(seq0 > 0);
    let (head, arrays) = decode(&engine.snapshot()).unwrap();
    assert_eq!(head["link"]["text"], "DEMO · simulated belt");
    assert_eq!(head["n"], 3);
    assert!(head["frames_total"].as_u64().unwrap() >= 30);
    let (nx, ny) = (head["nx"].as_u64().unwrap(), head["ny"].as_u64().unwrap());
    assert_eq!(head["arrays"][0]["name"], "surface");
    assert_eq!(head["arrays"][0]["count"].as_u64().unwrap(), nx * ny);
    let surface = f32s(array(&arrays, "surface"));
    assert_eq!(surface.len() as u64, nx * ny);
    assert!(
        surface.iter().any(|&h| h > 15.0),
        "the demo belt carries a load"
    );
    std::thread::sleep(Duration::from_millis(200));
    assert!(engine.seq() > seq0);
    engine.stop();
}

#[test]
fn pause_freezes_the_picture() {
    let dir = scratch("pause");
    let engine = start(&dir.0, &["--demo"]);
    wait_for(&engine, Duration::from_secs(3), |h| {
        h["frames_total"].as_u64().unwrap() > 10
    });
    engine.send(EngineCmd::Pause(true));
    let (head, arrays) = wait_for(&engine, Duration::from_secs(2), |h| h["paused"] == true);
    let frames0 = head["frames_total"].as_u64().unwrap();
    let zone_h = array(&arrays, "zone_h").to_vec();
    std::thread::sleep(Duration::from_millis(500));
    let (head, arrays) = decode(&engine.snapshot()).unwrap();
    assert!(head["frames_total"].as_u64().unwrap() > frames0);
    assert_eq!(array(&arrays, "zone_h"), &zone_h[..]);
    assert_eq!(head["run_pill"][0], "○  PAUSED");
    engine.stop();
}

#[test]
fn commands_reply() {
    let dir = scratch("commands");
    // A recording that does not exist: nothing on the belt, the engine still answers.
    let missing = dir.0.join("none_frames.csv");
    let engine = start(&dir.0, &["--replay", missing.to_str().unwrap()]);
    let text = engine
        .request(|tx| EngineCmd::SetSpeedMode(SpeedMode::Board, tx))
        .unwrap();
    assert_eq!(text, mode_change_text(SpeedMode::Board));
    let text = engine.request(EngineCmd::SetCentre).unwrap();
    assert_eq!(text, "load centre: nothing on the belt");
    let dash = engine
        .request(|tx| EngineCmd::DashboardData("day".into(), tx))
        .unwrap();
    assert_eq!(dash["tiles"].as_array().unwrap().len(), 7);
    assert_eq!(dash["buckets"].as_array().unwrap().len(), 24);
    let spikes = engine.request(EngineCmd::SpikeData).unwrap();
    assert_eq!(spikes["history"]["high"].as_array().unwrap().len(), 120);
    assert_eq!(spikes["history"]["lone"].as_array().unwrap().len(), 120);
    assert_eq!(engine.settings().speed_mode, SpeedMode::Board);
    engine.stop();
}

#[test]
fn export_writes_csv_files() {
    let dir = scratch("export");
    let engine = start(&dir.0, &["--demo"]);
    let files = engine
        .request(|tx| EngineCmd::ExportCsv("all".into(), tx))
        .unwrap()
        .unwrap();
    assert_eq!(files.len(), 5);
    let sheets = ["Summary", "Minutes", "Hours", "Days", "Settings"];
    for (file, sheet) in files.iter().zip(sheets) {
        let path = Path::new(file);
        assert_eq!(path.parent().unwrap(), dir.0.join("exports"));
        let name = path.file_name().unwrap().to_str().unwrap();
        assert!(name.starts_with("mining_sentry_"), "{name}");
        assert!(name.ends_with(&format!("_{sheet}.csv")), "{name}");
        let text = fs::read_to_string(path).unwrap();
        assert!(text.ends_with("\r\n"));
    }
    engine.stop();
}

#[test]
fn flood_never_stalls_the_engine() {
    let dir = scratch("flood");
    let args = Args::try_parse_from(["MiningSentry"]).unwrap();
    let log = Logger::open(&dir.0.join("test.log"));
    let mut engine = Engine::new(
        Settings::default(),
        &args,
        paths_in(&dir.0),
        StoreHandle::disabled(),
        log,
    );
    let (tx, rx) = crossbeam_channel::unbounded();
    let t = Clock::now();
    for k in 0..5000u32 {
        let frame = Frame {
            sensor: (k % 3 + 1) as u8,
            res: 8,
            values: vec![800.0; 64],
        };
        tx.send(ReaderMsg::Event(Event::Frame(frame), t)).unwrap();
    }
    let started = Instant::now();
    let dropped = engine.drain(&rx);
    engine.tick(Clock::now(), chrono::Local::now().naive_local());
    assert!(started.elapsed() < Duration::from_secs(2));
    assert_eq!(dropped, 4400);
    assert_eq!(engine.dropped_frames(), 4400);
    // Dropped frames were received: the frame count has them, as the viewer's does.
    assert_eq!(engine.pipeline().frames_total, 5000);
    assert!(rx.is_empty());
}

/// A recording of frames: one row per frame, as the board sent it.
fn frames_file(dir: &Path, frames: usize) -> PathBuf {
    let path = dir.join("belt_frames.csv");
    let mut text = mining_sentry_core::recording::frames_header().join(",") + "\r\n";
    for k in 0..frames {
        let t = k as f64 * 0.05;
        for sensor in 1..=3 {
            let values: Vec<String> = (0..64)
                .map(|z| if z < 8 { "600" } else { "800" }.to_string())
                .collect();
            text += &format!(
                "2026-12-12 10:00:00.000,{t:.3},{sensor},8,{}\r\n",
                values.join(",")
            );
        }
    }
    fs::write(&path, text).unwrap();
    path
}

#[test]
fn a_finished_replay_keeps_its_picture() {
    let dir = scratch("replay");
    let path = frames_file(&dir.0, 10);
    let engine = start(&dir.0, &["--replay", path.to_str().unwrap()]);
    let (head, arrays) = wait_for(&engine, Duration::from_secs(5), |h| {
        h["link"]["text"] == "REPLAY · finished · 30 frames"
    });
    assert_eq!(head["link"]["ok"], true);
    assert_eq!(head["link"]["replay"], true);
    assert_eq!(head["frames_total"], 30);
    let zone_h = f32s(array(&arrays, "zone_h"));
    assert!(
        zone_h[..8].iter().all(|&h| h > 100.0),
        "the load stays on the picture"
    );
    std::thread::sleep(Duration::from_millis(1200));
    let (head, _) = decode(&engine.snapshot()).unwrap();
    assert_eq!(head["link"]["text"], "REPLAY · finished · 30 frames");
    assert_eq!(head["frames_total"], 30);
    engine.stop();
}

#[test]
fn a_silent_sensor_shows_no_data() {
    let dir = scratch("silent");
    let args = Args::try_parse_from(["MiningSentry"]).unwrap();
    let log = Logger::open(&dir.0.join("test.log"));
    let mut engine = Engine::new(
        Settings::default(),
        &args,
        paths_in(&dir.0),
        StoreHandle::disabled(),
        log,
    );
    let (tx, rx) = crossbeam_channel::unbounded();
    let wall = chrono::Local::now().naive_local();
    let send = |sensor: u8, t: f64| {
        let frame = Frame {
            sensor,
            res: 8,
            values: vec![700.0; 64],
        };
        tx.send(ReaderMsg::Event(Event::Frame(frame), t)).unwrap();
    };
    for k in 0..10 {
        let t = 10.0 + k as f64 * 0.1;
        for s in 1..=3 {
            send(s, t);
        }
        engine.drain(&rx);
        engine.tick(t, wall);
    }
    // S2 falls silent for two seconds.
    for k in 10..30 {
        let t = 10.0 + k as f64 * 0.1;
        send(1, t);
        send(3, t);
        engine.drain(&rx);
        engine.tick(t, wall);
    }
    let (head, _) = decode(&engine.encode(12.95, wall)).unwrap();
    assert_eq!(head["sensors"][1]["health"][0], "● NO DATA 2s");
    assert_eq!(head["sensors"][1]["health"][1], "bad");
    assert!(
        head["warnings"]["active"]
            .as_array()
            .unwrap()
            .contains(&Value::from("S2 NO DATA"))
    );
    assert_eq!(head["fresh"], true);
    // All silent: nothing is fresh, nothing is counted.
    engine.tick(15.0, wall);
    let (head, _) = decode(&engine.encode(15.0, wall)).unwrap();
    assert_eq!(head["fresh"], false);
    assert_eq!(head["running"], false);
    // Frames again: everything resumes.
    for s in 1..=3 {
        send(s, 15.1);
    }
    engine.drain(&rx);
    engine.tick(15.1, wall);
    let (head, _) = decode(&engine.encode(15.1, wall)).unwrap();
    assert_eq!(head["fresh"], true);
    assert_eq!(head["sensors"][1]["health"][1], "ok");
}

#[test]
fn recording_writes_frames_and_key_figures() {
    let dir = scratch("recording");
    let engine = start(&dir.0, &["--demo"]);
    let frames = engine.request(EngineCmd::RecordingStart).unwrap().unwrap();
    assert!(frames.ends_with("_frames.csv"));
    assert!(Path::new(&frames).starts_with(dir.0.join("data").join("recordings")));
    wait_for(&engine, Duration::from_secs(2), |h| {
        h["run_pill"][0] == "●  REC"
    });
    std::thread::sleep(Duration::from_millis(1500));
    let text = engine.request(EngineCmd::RecordingStop).unwrap().unwrap();
    assert!(text.starts_with("recording saved  ·  recording_"), "{text}");
    let rows = fs::read_to_string(&frames).unwrap();
    let mut lines = rows.split("\r\n");
    assert!(
        lines
            .next()
            .unwrap()
            .starts_with("time,t_s,sensor,res,d00,")
    );
    assert!(lines.filter(|l| !l.is_empty()).count() >= 15);
    let kpi = fs::read_to_string(frames.replace("_frames.csv", "_kpi.csv")).unwrap();
    assert!(kpi.starts_with("time,t_s,peak_mm,"));
    assert!(kpi.lines().count() >= 2, "a row of key figures a second");
    assert!(engine.request(EngineCmd::RecordingStop).unwrap().is_err());
    engine.stop();
}

#[test]
fn a_tare_test_sets_the_tare() {
    let dir = scratch("tare");
    let engine = start(&dir.0, &["--demo"]);
    wait_for(&engine, Duration::from_secs(3), |h| {
        h["frames_total"].as_u64().unwrap() > 3
    });
    let text = engine
        .request(|tx| EngineCmd::TareStart(TestMode::Seconds(0.5), tx))
        .unwrap();
    assert_eq!(text, "> TARE TEST 0.5 s · keep the belt EMPTY");
    let (head, _) = wait_for(&engine, Duration::from_secs(3), |h| {
        h["tare"]["exists"] == true
    });
    let log: Vec<&str> = head["tare"]["log"]
        .as_array()
        .unwrap()
        .iter()
        .map(|l| l.as_str().unwrap())
        .collect();
    assert!(log.iter().any(|l| l.contains("8x8 S1 avg ")), "{log:?}");
    assert!(
        log.last().unwrap().ends_with("tare saved → settings.json"),
        "{log:?}"
    );
    assert_eq!(head["tare"]["tab_text"], "TARE  ●");
    let saved: Value =
        serde_json::from_reader(fs::File::open(dir.0.join("data").join("settings.json")).unwrap())
            .unwrap();
    assert!(saved["tare"]["8"]["dist"].is_array());
    let text = engine.request(EngineCmd::TareClear).unwrap();
    assert_eq!(text, "8x8 tare cleared (UNDO brings it back)");
    let text = engine.request(EngineCmd::TareUndo).unwrap();
    assert_eq!(text, "undone · previous tare back");
    engine.stop();
}
