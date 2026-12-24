//! The processing thread: snapshots from the simulated belt, pause, command replies, CSV
//! exports, and a reader that floods the engine.

use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use chrono::{NaiveDateTime, TimeDelta, Timelike};
use clap::Parser;
use mining_sentry_core::flow::{MinuteRow, mode_change_text};
use mining_sentry_core::parser::{Event, Frame};
use mining_sentry_core::settings::{Palette, Settings, SpeedMode};
use mining_sentry_core::tare::TestMode;
use mining_sentry_lib::args::Args;
use mining_sentry_lib::engine::{Engine, EngineCmd, EngineHandle, SourceSpec};
use mining_sentry_lib::logging::Logger;
use mining_sentry_lib::paths::AppPaths;
use mining_sentry_lib::snapshot::MAGIC;
use mining_sentry_lib::sources::{Clock, ReaderMsg};
use mining_sentry_lib::store::{Store, StoreHandle, StoreMsg};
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
        None,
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
        None,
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
    // The reader is stopped a second after the end; the picture stays.
    std::thread::sleep(Duration::from_millis(1200));
    let (head, arrays) = decode(&engine.snapshot()).unwrap();
    assert_eq!(head["link"]["text"], "REPLAY · finished · 30 frames");
    assert_eq!(head["frames_total"], 30);
    let zone_h = f32s(array(&arrays, "zone_h"));
    assert!(
        zone_h[..8].iter().all(|&h| h > 100.0),
        "the load stays on the picture after the reader stopped"
    );
    engine.stop();
}

/// An engine without a source, its folders in `dir`.
fn bare_engine(dir: &Path) -> Engine {
    let args = Args::try_parse_from(["MiningSentry"]).unwrap();
    let log = Logger::open(&dir.join("test.log"));
    Engine::new(
        Settings::default(),
        &args,
        paths_in(dir),
        StoreHandle::disabled(),
        log,
        None,
    )
}

/// A frame of `res` x `res` zones, all at `mm`.
fn frame(sensor: u8, res: u8, mm: f32) -> Frame {
    Frame {
        sensor,
        res,
        values: vec![mm; usize::from(res) * usize::from(res)],
    }
}

#[test]
fn a_silent_sensor_shows_no_data() {
    let dir = scratch("silent");
    let mut engine = bare_engine(&dir.0);
    let (tx, rx) = crossbeam_channel::unbounded();
    let wall = chrono::Local::now().naive_local();
    engine.command(EngineCmd::SetSpeed(500.0), 10.0, wall);
    // S2's first zone reads closer than the highest load can be: an outlier in every frame.
    let send = |sensor: u8, t: f64| {
        let mut frame = frame(sensor, 8, 700.0);
        if sensor == 2 {
            frame.values[0] = 50.0;
        }
        tx.send(ReaderMsg::Event(Event::Frame(frame), t)).unwrap();
    };
    let blocked = |arrays: &Arrays| array(arrays, "blocked").iter().filter(|&&b| b == 1).count();
    for k in 0..120 {
        let t = 10.0 + k as f64 * 0.1;
        for s in 1..=3 {
            send(s, t);
        }
        engine.drain(&rx);
        engine.tick(t, wall);
    }
    let (head, arrays) = decode(&engine.encode(21.95, wall)).unwrap();
    assert_eq!(head["running"], true);
    assert!(head["totals"]["total_mm3"].as_f64().unwrap() > 0.0);
    assert_eq!(
        array(&arrays, "blocked")[64],
        1,
        "S2's first zone is blocked"
    );
    assert_eq!(blocked(&arrays), 1);
    let blocked_text = head["warnings"]["blocked"].clone();
    assert!(blocked_text.is_string());
    assert!(
        head["warnings"]["active"].as_array().unwrap().contains(
            &serde_json::json!({"key": "blocked:2", "text": blocked_text, "tone": "bad"})
        )
    );
    // S2 falls silent for two seconds: its blocked zone goes away.
    for k in 120..140 {
        let t = 10.0 + k as f64 * 0.1;
        send(1, t);
        send(3, t);
        engine.drain(&rx);
        engine.tick(t, wall);
    }
    let (head, arrays) = decode(&engine.encode(23.95, wall)).unwrap();
    assert_eq!(head["sensors"][1]["health"][0], "● NO DATA 2s");
    assert_eq!(head["sensors"][1]["health"][1], "bad");
    assert!(
        head["warnings"]["active"].as_array().unwrap().contains(
            &serde_json::json!({"key": "no-data:2", "text": "S2 NO DATA", "tone": "bad"})
        )
    );
    assert_eq!(head["fresh"], true);
    assert_eq!(blocked(&arrays), 0, "a silent sensor shows nothing blocked");
    // All silent: nothing is fresh, nothing is counted.
    engine.tick(26.0, wall);
    let (head, _) = decode(&engine.encode(26.0, wall)).unwrap();
    assert_eq!(head["fresh"], false);
    assert_eq!(head["running"], false);
    let total = head["totals"]["total_mm3"].as_f64().unwrap();
    for t in [27.0, 28.0, 29.0] {
        engine.tick(t, wall);
    }
    let (head, _) = decode(&engine.encode(29.0, wall)).unwrap();
    assert_eq!(head["totals"]["total_mm3"].as_f64().unwrap(), total);
    // Frames again: everything resumes.
    for s in 1..=3 {
        send(s, 29.1);
    }
    engine.drain(&rx);
    engine.tick(29.1, wall);
    let (head, _) = decode(&engine.encode(29.1, wall)).unwrap();
    assert_eq!(head["fresh"], true);
    assert_eq!(head["sensors"][1]["health"][1], "ok");
}

/// Every array of a snapshot sized for the resolution and geometry its head names.
fn assert_one_shape(head: &Value) {
    let n = head["n"].as_u64().unwrap();
    let res = head["res"].as_u64().unwrap();
    let (nx, ny) = (head["nx"].as_u64().unwrap(), head["ny"].as_u64().unwrap());
    for desc in head["arrays"].as_array().unwrap() {
        let want = match desc["name"].as_str().unwrap() {
            "surface" => nx * ny,
            "profile" | "xs" => nx,
            "ys" => ny,
            _ => n * res * res,
        };
        assert_eq!(desc["count"].as_u64().unwrap(), want, "{desc} at res {res}");
    }
}

#[test]
fn a_resolution_switch_never_mixes_shapes() {
    let dir = scratch("resolution");
    let mut engine = bare_engine(&dir.0);
    let (tx, rx) = crossbeam_channel::unbounded();
    let wall = chrono::Local::now().naive_local();
    let mut t = 10.0;
    let mut step = |engine: &mut Engine, frames: Vec<Frame>| {
        for f in frames {
            tx.send(ReaderMsg::Event(Event::Frame(f), t)).unwrap();
        }
        engine.drain(&rx);
        engine.tick(t, wall);
        let (head, _) = decode(&engine.encode(t, wall)).unwrap();
        assert_one_shape(&head);
        t += 0.1;
        head
    };
    for _ in 0..5 {
        let head = step(&mut engine, (1..=3).map(|s| frame(s, 8, 700.0)).collect());
        assert_eq!(head["res"], 8);
    }
    let head8 = step(&mut engine, Vec::new());
    // Three 4x4 frames in a row switch the resolution; every snapshot on the way has one shape.
    for s in 1..=3 {
        let head = step(&mut engine, vec![frame(s, 4, 700.0)]);
        assert_eq!(head["res"], if s < 3 { 8 } else { 4 });
    }
    for _ in 0..3 {
        step(&mut engine, (1..=3).map(|s| frame(s, 4, 700.0)).collect());
    }
    let (head, arrays) = decode(&engine.encode(t, wall)).unwrap();
    assert_eq!(head["res"], 4);
    assert_one_shape(&head);
    assert_eq!(array(&arrays, "zone_h").len(), 3 * 16 * 4);
    let surface = head["nx"].as_u64().unwrap() * head["ny"].as_u64().unwrap();
    assert_eq!(array(&arrays, "surface").len() as u64, surface * 4);
    assert_ne!(
        (head["nx"].clone(), head["ny"].clone()),
        (head8["nx"].clone(), head8["ny"].clone()),
        "the geometry follows the resolution"
    );
}

/// A finished minute at the start of `minute`'s minute.
fn minute_row(minute: NaiveDateTime, vol_m3: f64) -> MinuteRow {
    MinuteRow {
        minute: minute.with_second(0).unwrap().with_nanosecond(0).unwrap(),
        vol_m3,
        live_s: 60.0,
        mass_t: None,
        speed_mms: 500.0,
        centre_mm: None,
        wander_mm: None,
    }
}

#[test]
fn the_history_never_mixes_sources() {
    let dir = scratch("history");
    let wall = chrono::Local::now().naive_local();
    let real = minute_row(wall - TimeDelta::hours(2), 1.5);
    {
        let mut db = Store::open(&paths_in(&dir.0).db_path()).unwrap();
        db.apply(&[StoreMsg::Minute {
            row: real.clone(),
            warn_s: 0,
        }])
        .unwrap();
    }
    let mut engine = bare_engine(&dir.0);
    let serial = || {
        EngineCmd::Connect(SourceSpec::Serial {
            port: "no-such-port".into(),
            baud: 115_200,
        })
    };
    // The simulated belt starts from nothing and finishes a minute of its own.
    engine.command(EngineCmd::Connect(SourceSpec::Demo), 1.0, wall);
    assert!(engine.volume_log().rows.is_empty());
    engine.tick(1.0, wall);
    engine.tick(2.0, wall + TimeDelta::seconds(61));
    assert_eq!(engine.volume_log().rows.len(), 1);
    assert_ne!(engine.volume_log().rows[0], real);
    // A serial port: the database's minutes only, the simulated one is gone.
    engine.command(serial(), 3.0, wall);
    assert_eq!(engine.volume_log().rows, vec![real.clone()]);
    // A replay starts from nothing again; the next serial port reads the database afresh.
    engine.command(
        EngineCmd::Connect(SourceSpec::Replay(dir.0.join("none.csv"))),
        4.0,
        wall,
    );
    assert!(engine.volume_log().rows.is_empty());
    engine.command(serial(), 5.0, wall);
    assert_eq!(engine.volume_log().rows, vec![real]);
    engine.command(EngineCmd::Stop, 6.0, wall);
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

/// The tare terminal's lines of a snapshot head.
fn tare_log(head: &Value) -> Vec<String> {
    head["tare"]["log"]
        .as_array()
        .unwrap()
        .iter()
        .map(|l| l.as_str().unwrap().to_string())
        .collect()
}

#[test]
fn a_settings_file_that_could_not_be_read_opens_the_tare_log() {
    let dir = scratch("settings-message");
    let args = Args::try_parse_from(["MiningSentry", "--demo"]).unwrap();
    let log = Logger::open(&dir.0.join("test.log"));
    let message = "! could not read settings.json: expected value at line 1 column 1";
    let engine = EngineHandle::start(
        Settings::default(),
        &args,
        paths_in(&dir.0),
        StoreHandle::disabled(),
        log,
        Some(message.to_string()),
    );
    let (head, _) = wait_for(&engine, Duration::from_secs(3), |_| true);
    assert_eq!(tare_log(&head), vec![message.to_string()]);
    engine.stop();
}

#[test]
fn a_failed_settings_save_is_told_in_the_tare_log() {
    let dir = scratch("settings-save");
    let mut engine = bare_engine(&dir.0);
    // A folder where the settings file belongs: the rename onto it fails.
    fs::create_dir_all(dir.0.join("data").join("settings.json").join("x")).unwrap();
    let wall = chrono::Local::now().naive_local();
    engine.command(EngineCmd::SetPalette(Palette::Classic), 1.0, wall);
    let (head, _) = decode(&engine.encode(1.0, wall)).unwrap();
    let lines = tare_log(&head);
    assert_eq!(lines.len(), 1, "{lines:?}");
    assert!(
        lines[0].starts_with("! could not save settings: "),
        "{lines:?}"
    );
    let text = fs::read_to_string(dir.0.join("test.log")).unwrap();
    assert!(text.contains("could not save the settings: "), "{text}");
}
