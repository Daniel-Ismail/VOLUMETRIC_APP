//! The processing thread: snapshots from the simulated belt, pause, command replies, CSV
//! exports, and a reader that floods the engine.

use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use chrono::{Local, NaiveDate, NaiveDateTime, TimeDelta, TimeZone, Timelike};
use clap::Parser;
use mining_sentry_core::flow::{MinuteRow, mode_change_text};
use mining_sentry_core::parser::{Event, Frame};
use mining_sentry_core::settings::{Palette, Settings, SpeedMode};
use mining_sentry_core::tare::TestMode;
use mining_sentry_lib::args::Args;
use mining_sentry_lib::engine::{Engine, EngineCmd, EngineHandle, SourceSpec};
use mining_sentry_lib::exports::{ReportJob, write_report, write_workbook};
use mining_sentry_lib::logging::Logger;
use mining_sentry_lib::paths::AppPaths;
use mining_sentry_lib::settings_file::load_settings;
use mining_sentry_lib::snapshot::MAGIC;
use mining_sentry_lib::sources::{Clock, ReaderMsg};
use mining_sentry_lib::store::{SecondRow, Store, StoreHandle, StoreMsg};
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
fn export_workbook_writes_a_file() {
    let dir = scratch("workbook");
    let mut engine = bare_engine(&dir.0);
    let wall = at(10, 0, 0);
    let job = ask(&mut engine, 10.0, wall, |tx| {
        EngineCmd::ExportWorkbook("24h".into(), tx)
    })
    .unwrap();
    assert_eq!(job.sheets.len(), 5);
    // The engine neither writes nor tells anything before the file is there.
    assert!(!dir.0.join("exports").exists());
    assert!(export_events(&mut engine).is_empty());
    let path = write_workbook(&job).unwrap();
    let path = Path::new(&path);
    assert_eq!(path, job.path);
    assert_eq!(path.parent().unwrap(), dir.0.join("exports"));
    let name = path.file_name().unwrap().to_str().unwrap();
    assert_eq!(
        name,
        wall.format("workbook_last_24h_%Y%m%d_%H%M%S.xlsx")
            .to_string()
    );
    assert!(fs::read(path).unwrap().starts_with(b"PK"));
    engine.command(EngineCmd::WorkbookWritten(job.path.clone()), 10.0, wall);
    let (head, _) = decode(&engine.encode(10.0, wall)).unwrap();
    assert_eq!(recent(&head)[0], ("export", name));

    let refused = ask(&mut engine, 10.0, wall, |tx| {
        EngineCmd::ExportWorkbook("year".into(), tx)
    });
    assert_eq!(refused, Err("no such period: year".to_string()));
}

#[test]
fn a_long_workbook_is_composed_within_the_reply_limit() {
    let dir = scratch("workbook-long");
    let mut db = Store::open(&paths_in(&dir.0).db_path()).unwrap();
    let wall = at(10, 0, 0);
    // Every minute of the 31 days the volume history holds.
    let minutes: Vec<_> = (1..=31 * 24 * 60)
        .map(|k| minute_row(wall - TimeDelta::minutes(k), 0.5))
        .collect();
    db.import_minutes(&minutes).unwrap();
    drop(db);
    let (mut engine, store) = stored_engine(&dir.0, Settings::default());
    engine.command(EngineCmd::Connect(serial_spec()), 10.0, wall);
    let started = Instant::now();
    let job = ask(&mut engine, 10.0, wall, |tx| {
        EngineCmd::ExportWorkbook("all".into(), tx)
    })
    .unwrap();
    let took = started.elapsed();
    assert!(took < Duration::from_secs(2), "{took:?}");
    assert!(job.sheets[1].rows.len() >= minutes.len());
    engine.command(EngineCmd::Stop, 11.0, wall);
    store.flush_and_stop();
}

/// The report job of the last 24 hours at 10:00:00, and the name its files share.
fn report_job(engine: &mut Engine) -> (ReportJob, String) {
    let wall = at(10, 0, 0);
    let job = ask(engine, 10.0, wall, |tx| {
        EngineCmd::ExportReport("24h".into(), tx)
    })
    .unwrap();
    let base = wall.format("report_last_24h_%Y%m%d_%H%M%S").to_string();
    (job, base)
}

/// The export events of the engine's next snapshot.
fn export_events(engine: &mut Engine) -> Vec<String> {
    let (head, _) = decode(&engine.encode(10.0, at(10, 0, 1))).unwrap();
    recent(&head)
        .iter()
        .filter(|(kind, _)| *kind == "export")
        .map(|(_, text)| text.to_string())
        .collect()
}

#[test]
fn export_report_replies_with_a_job() {
    let dir = scratch("report-job");
    let mut engine = bare_engine(&dir.0);
    let (job, base) = report_job(&mut engine);
    let exports = dir.0.join("exports");
    assert!(job.svg.starts_with("<svg"));
    assert!(job.svg.contains("LAST 24 H"));
    assert_eq!(job.pdf, exports.join(format!("{base}.pdf")));
    assert_eq!(job.png, exports.join(format!("{base}.png")));
    // The engine neither writes nor tells anything before the files are there.
    assert!(!exports.exists());
    assert!(export_events(&mut engine).is_empty());

    let refused = ask(&mut engine, 10.0, at(10, 0, 0), |tx| {
        EngineCmd::ExportReport("year".into(), tx)
    });
    assert_eq!(refused, Err("no such period: year".to_string()));
}

#[test]
fn export_report_writes_pdf_and_png() {
    let dir = scratch("report");
    let mut engine = bare_engine(&dir.0);
    let (job, base) = report_job(&mut engine);
    let files = write_report(&job).unwrap();
    assert_eq!(
        files,
        [&job.pdf, &job.png].map(|path| path.display().to_string())
    );
    assert!(fs::read(&job.pdf).unwrap().starts_with(b"%PDF-"));
    assert!(fs::read(&job.png).unwrap().starts_with(b"\x89PNG"));

    engine.command(EngineCmd::ReportWritten(job.pdf), 10.0, at(10, 0, 1));
    assert_eq!(export_events(&mut engine), [format!("{base}.*")]);
}

#[test]
fn a_report_without_its_png_leaves_no_pdf() {
    let dir = scratch("report-half");
    let mut engine = bare_engine(&dir.0);
    let (job, _) = report_job(&mut engine);
    // A folder in the place of the picture: it cannot be written.
    fs::create_dir_all(&job.png).unwrap();
    let error = write_report(&job).unwrap_err();
    assert!(error.starts_with("could not save: "), "{error}");
    assert!(!job.pdf.exists());
}

#[test]
fn a_failed_second_report_leaves_the_first() {
    let dir = scratch("report-twice");
    let mut engine = bare_engine(&dir.0);
    let (job, _) = report_job(&mut engine);
    write_report(&job).unwrap();
    let pdf = fs::read(&job.pdf).unwrap();
    // Two of the same second have the same names; the picture of this one cannot be put in place.
    fs::remove_file(&job.png).unwrap();
    fs::create_dir(&job.png).unwrap();
    let error = write_report(&job).unwrap_err();
    assert!(error.starts_with("could not save: "), "{error}");
    assert!(job.pdf.exists(), "the first report's PDF is gone");
    assert_eq!(fs::read(&job.pdf).unwrap().len(), pdf.len());
    let mut left: Vec<_> = fs::read_dir(dir.0.join("exports"))
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .collect();
    left.sort();
    assert_eq!(left, [job.pdf, job.png], "nothing else is left behind");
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
    unstored_engine(dir, Settings::default())
}

/// An engine without a source that writes no rows, its folders in `dir`.
fn unstored_engine(dir: &Path, settings: Settings) -> Engine {
    let args = Args::try_parse_from(["MiningSentry"]).unwrap();
    let log = Logger::open(&dir.join("test.log"));
    Engine::new(
        settings,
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
fn the_snapshot_carries_the_display_surface() {
    let dir = scratch("display");
    let mut engine = bare_engine(&dir.0);
    let (tx, rx) = crossbeam_channel::unbounded();
    for sensor in 1..=3 {
        let mut frame = frame(sensor, 8, 700.0);
        for row in 2..6 {
            frame.values[row * 8 + 2..row * 8 + 6].fill(500.0);
        }
        tx.send(ReaderMsg::Event(Event::Frame(frame), 100.0))
            .unwrap();
    }
    engine.drain(&rx);
    let wall = chrono::Local::now().naive_local();
    engine.tick(100.0, wall);
    let (_, arrays) = decode(&engine.encode(100.0, wall)).unwrap();
    let bits = |v: &[f32]| -> Vec<u32> { v.iter().map(|h| h.to_bits()).collect() };
    let sent = bits(&f32s(array(&arrays, "surface")));
    let pipe = engine.pipeline();
    assert!(sent == bits(&pipe.display), "not the display surface");
    assert!(sent != bits(&pipe.surface), "nothing was clamped");
    let profile = f32s(array(&arrays, "profile"));
    assert_eq!(bits(&profile), bits(&pipe.kpis.profile));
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
    assert!(head["warnings"]["active"].as_array().unwrap().contains(
        &serde_json::json!({"key": "blocked:2", "text": blocked_text, "tone": "bad",
                "since_ms": local_ms(wall)})
    ));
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
    assert!(head["warnings"]["active"].as_array().unwrap().contains(
        &serde_json::json!({"key": "no-data:2", "text": "S2 NO DATA", "tone": "bad",
                "since_ms": local_ms(wall)})
    ));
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
            "spark_load" | "spark_flow" => 180,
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
    let settings = dir.0.join("data").join("settings.json");
    fs::remove_file(&settings).unwrap();
    fs::create_dir_all(settings.join("x")).unwrap();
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

/// Unix ms of the local wall time `t`, as the snapshot carries times.
fn local_ms(t: NaiveDateTime) -> i64 {
    Local
        .from_local_datetime(&t)
        .earliest()
        .unwrap()
        .timestamp_millis()
}

/// `h:m:s` on 24 December 2026.
fn at(h: u32, m: u32, s: u32) -> NaiveDateTime {
    NaiveDate::from_ymd_opt(2026, 12, 24)
        .unwrap()
        .and_hms_opt(h, m, s)
        .unwrap()
}

/// A serial port that is not there: the source is of the serial kind and sends nothing.
fn serial_spec() -> SourceSpec {
    SourceSpec::Serial {
        port: "no-such-port".into(),
        baud: 115_200,
    }
}

/// An engine that writes to the database in `dir`, and the way to its store thread.
fn stored_engine(dir: &Path, settings: Settings) -> (Engine, StoreHandle) {
    let args = Args::try_parse_from(["MiningSentry"]).unwrap();
    let log = Logger::open(&dir.join("test.log"));
    let paths = paths_in(dir);
    let store = StoreHandle::spawn(Store::open(&paths.db_path()).unwrap(), log.clone());
    let engine = Engine::new(settings, &args, paths, store.clone(), log, None);
    (engine, store)
}

/// The first column of `sql`'s rows in the database in `dir`; None for NULL.
fn column(dir: &Path, sql: &str) -> Vec<Option<String>> {
    let conn = rusqlite::Connection::open(paths_in(dir).db_path()).unwrap();
    let mut stmt = conn.prepare(sql).unwrap();
    let rows = stmt.query_map([], |r| r.get(0)).unwrap();
    rows.map(Result::unwrap).collect()
}

/// Has the store write what is waiting, until `sql` gives `want`.
fn stored(dir: &Path, store: &StoreHandle, sql: &str, want: &[Option<&str>]) {
    store.flush(Duration::from_secs(2));
    let end = Instant::now() + Duration::from_secs(5);
    loop {
        let got = column(dir, sql);
        if got.iter().map(Option::as_deref).eq(want.iter().copied()) {
            return;
        }
        assert!(Instant::now() < end, "{sql}: {got:?}, not {want:?}");
        std::thread::sleep(Duration::from_millis(20));
    }
}

/// One tick at `now`, after a frame at 700 mm from each of `sensors`.
fn tick_with(engine: &mut Engine, sensors: &[u8], now: f64, wall: NaiveDateTime) {
    let (tx, rx) = crossbeam_channel::unbounded();
    for &s in sensors {
        let event = Event::Frame(frame(s, 8, 700.0));
        tx.send(ReaderMsg::Event(event, now)).unwrap();
    }
    engine.drain(&rx);
    engine.tick(now, wall);
}

/// The keys of the warnings in force.
fn active_keys(head: &Value) -> Vec<&str> {
    let active = head["warnings"]["active"].as_array().unwrap();
    active.iter().map(|w| w["key"].as_str().unwrap()).collect()
}

/// The recent events as (kind, text), newest first.
fn recent(head: &Value) -> Vec<(&str, &str)> {
    let events = head["events_recent"].as_array().unwrap();
    events
        .iter()
        .map(|e| (e["kind"].as_str().unwrap(), e["text"].as_str().unwrap()))
        .collect()
}

#[test]
fn the_snapshot_carries_sensor_figures_events_and_sparks() {
    let dir = scratch("figures");
    let engine = start(&dir.0, &["--demo"]);
    std::thread::sleep(Duration::from_secs(3));
    let (head, arrays) = decode(&engine.snapshot()).unwrap();
    let sensors = head["sensors"].as_array().unwrap();
    assert_eq!(sensors.len(), 3);
    let texts = [
        "left · x \u{2212}300 mm",
        "centre · x 0 mm",
        "right · x 300 mm",
    ];
    let mut share = 0.0;
    for (sensor, text) in sensors.iter().zip(texts) {
        assert!(sensor["vol_mm3"].as_f64().unwrap() >= 0.0);
        assert_eq!(sensor["blocked"], 0);
        assert_eq!(sensor["blocked_s"], 0.0);
        assert_eq!(sensor["aside"], false);
        assert_eq!(sensor["pos_text"], text);
        share += sensor["share_pct"].as_f64().unwrap();
    }
    assert!((share - 100.0).abs() < 0.01, "{share}");
    let sum = |key: &str| -> f64 { sensors.iter().map(|s| s[key].as_f64().unwrap()).sum() };
    assert!(sum("vol_mm3") > 0.0, "the demo belt carries a load");
    assert!(sum("peak_mm") > 15.0);
    assert_eq!(head["aside"], serde_json::json!([false, false, false]));
    assert_eq!(head["site_name"], "");
    assert_eq!(head["recording_frames"], 0);
    assert_eq!(recent(&head)[0], ("source", "DEMO · simulated belt"));
    assert!(head["events_recent"][0]["t_ms"].as_i64().unwrap() > 0);
    let names: Vec<&str> = head["arrays"]
        .as_array()
        .unwrap()
        .iter()
        .map(|a| a["name"].as_str().unwrap())
        .collect();
    assert_eq!(names[10..], ["tare_live", "spark_load", "spark_flow"]);
    for name in ["spark_load", "spark_flow"] {
        let values = f32s(array(&arrays, name));
        assert_eq!(values.len(), 180);
        assert!(values[0].is_nan(), "nothing from before the start");
        assert!(values[176..].iter().any(|v| v.is_finite()), "{name}");
    }
    engine.stop();
}

#[test]
fn warning_spans_are_stored_and_closed() {
    let dir = scratch("spans");
    let (mut engine, store) = stored_engine(&dir.0, Settings::default());
    let wall = |k: u32| at(10, 0, k);
    engine.command(EngineCmd::Connect(serial_spec()), 10.0, wall(0));
    engine.command(EngineCmd::SetSpeed(500.0), 10.0, wall(0));
    let now = |k: u32| 10.0 + f64::from(k);
    for k in 0..=5 {
        tick_with(&mut engine, &[1, 2, 3], now(k), wall(k));
    }
    // S2 stops after 5 s; two seconds later its silence is a warning.
    for k in 6..=8 {
        tick_with(&mut engine, &[1, 3], now(k), wall(k));
    }
    let (head, _) = decode(&engine.encode(now(8), wall(8))).unwrap();
    assert_eq!(
        head["warnings"]["active"],
        serde_json::json!([{"key": "no-data:2", "text": "S2 NO DATA", "tone": "bad",
            "since_ms": local_ms(wall(7))}])
    );
    let span = "SELECT key || '|' || text || '|' || began || '|' || COALESCE(ended, 'open')
        FROM warnings ORDER BY id";
    let open = "no-data:2|S2 NO DATA|2026-12-24 10:00:07|open";
    stored(&dir.0, &store, span, &[Some(open)]);
    // Its frames resume.
    tick_with(&mut engine, &[1, 2, 3], now(9), wall(9));
    let (head, _) = decode(&engine.encode(now(9), wall(9))).unwrap();
    assert!(active_keys(&head).is_empty());
    let ended = "no-data:2|S2 NO DATA|2026-12-24 10:00:07|2026-12-24 10:00:09";
    stored(&dir.0, &store, span, &[Some(ended)]);
    let warned = "SELECT t || ' ' || warn FROM seconds WHERE warn <> '' ORDER BY t";
    let rows = [
        Some("2026-12-24 10:00:07 no-data:2"),
        Some("2026-12-24 10:00:08 no-data:2"),
    ];
    stored(&dir.0, &store, warned, &rows);

    // A warning that stands when the source changes to the simulated belt ends there.
    engine.command(EngineCmd::SetSpeed(0.0), now(10), wall(10));
    tick_with(&mut engine, &[1, 2, 3], now(10), wall(10));
    engine.command(EngineCmd::Connect(SourceSpec::Demo), now(11), wall(11));
    let no_speed = "SELECT began || '|' || ended FROM warnings WHERE key = 'no-speed'";
    let row = "2026-12-24 10:00:10|2026-12-24 10:00:11";
    stored(&dir.0, &store, no_speed, &[Some(row)]);
    engine.command(EngineCmd::Stop, now(12), wall(12));
    store.flush_and_stop();
}

#[test]
fn per_sensor_seconds_and_warn_s_are_written() {
    let dir = scratch("sensor-seconds");
    let (mut engine, store) = stored_engine(&dir.0, Settings::default());
    // No belt speed is typed: the no-speed warning stands all the time.
    engine.command(EngineCmd::Connect(serial_spec()), 10.0, at(10, 0, 56));
    tick_with(&mut engine, &[1, 2, 3], 11.0, at(10, 0, 57));
    tick_with(&mut engine, &[1, 2, 3], 12.0, at(10, 0, 58));
    // Two renders in the third second.
    let mut vols = Vec::new();
    let mut loads = Vec::new();
    for t in [12.5, 13.0] {
        tick_with(&mut engine, &[1, 2, 3], t, at(10, 0, 59));
        vols.push(engine.pipeline().sensor_figures[1].vol_mm3);
        loads.push(engine.pipeline().kpis.vol_mm3);
    }
    assert!(
        vols[1] > vols[0],
        "the heights are still settling: {vols:?}"
    );
    let count = "SELECT CAST(COUNT(*) AS TEXT) FROM sensor_seconds";
    stored(&dir.0, &store, count, &[Some("9")]);
    let sensors = "SELECT CAST(sensor AS TEXT) FROM sensor_seconds
        WHERE t = '2026-12-24 10:00:57' ORDER BY sensor";
    stored(&dir.0, &store, sensors, &[Some("1"), Some("2"), Some("3")]);

    let conn = rusqlite::Connection::open(paths_in(&dir.0).db_path()).unwrap();
    let (vol, peak, blocked, rate): (f64, f64, i64, f64) = conn
        .query_row(
            "SELECT vol_mm3, peak_mm, blocked, rate_hz FROM sensor_seconds
             WHERE t = '2026-12-24 10:00:59' AND sensor = 2",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .unwrap();
    assert!(
        (vol - (vols[0] + vols[1]) / 2.0).abs() < 1.0,
        "{vol} {vols:?}"
    );
    assert_eq!(peak, engine.pipeline().sensor_figures[1].peak_mm);
    assert_eq!(blocked, 0);
    assert_eq!(rate, engine.pipeline().rate_hz(1, 13.0));
    assert!(rate > 0.0);
    let (load, warn): (f64, String) = conn
        .query_row(
            "SELECT load_mm3, warn FROM seconds WHERE t = '2026-12-24 10:00:59'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert!((load - (loads[0] + loads[1]) / 2.0).abs() < 1.0);
    assert_eq!(warn, "no-speed");
    let blank = "SELECT t FROM seconds WHERE load_mm3 IS NULL";
    stored(&dir.0, &store, blank, &[]);

    // The next minute begins: the finished one carries its three seconds with a warning.
    tick_with(&mut engine, &[1, 2, 3], 14.0, at(10, 1, 0));
    let minutes = "SELECT minute || '|' || warn_s FROM minutes ORDER BY minute";
    stored(&dir.0, &store, minutes, &[Some("2026-12-24 10:00|3")]);
    // A second without a render has no load of its own.
    engine.tick(15.0, at(10, 1, 1));
    stored(&dir.0, &store, blank, &[Some("2026-12-24 10:01:01")]);
    // The counter started again with the minute: 10:01:00 to 10:01:02.
    engine.tick(16.0, at(10, 1, 2));
    engine.tick(17.0, at(10, 2, 0));
    let last = "SELECT minute || '|' || warn_s FROM minutes ORDER BY minute DESC LIMIT 1";
    stored(&dir.0, &store, last, &[Some("2026-12-24 10:01|3")]);
    engine.command(EngineCmd::Stop, 18.0, at(10, 2, 1));
    store.flush_and_stop();
}

/// The total (mm³) and its start of a snapshot head.
fn total_of(head: &Value) -> (f64, i64) {
    let totals = &head["totals"];
    (
        totals["total_mm3"].as_f64().unwrap(),
        totals["since_wall_ms"].as_i64().unwrap(),
    )
}

#[test]
fn the_total_survives_a_restart() {
    let dir = scratch("total");
    let settings_path = paths_in(&dir.0).settings_path();
    {
        let mut db = Store::open(&paths_in(&dir.0).db_path()).unwrap();
        let row = |t, vol_m3| StoreMsg::Minute {
            row: minute_row(t, vol_m3),
            warn_s: 0,
        };
        db.apply(&[
            row(at(9, 59, 0), 7.0),
            row(at(10, 0, 0), 0.5),
            row(at(10, 5, 0), 1.5),
        ])
        .unwrap();
    }
    let settings = Settings {
        total_since: Some(at(10, 0, 0)),
        ..Settings::default()
    };
    let (mut engine, store) = stored_engine(&dir.0, settings);
    engine.command(EngineCmd::Connect(serial_spec()), 10.0, at(10, 20, 0));
    let total = &engine.pipeline().integrator;
    assert!((total.total_mm3 - 2e9).abs() < 1.0);
    assert_eq!(total.total_live_s, 120.0);
    assert_eq!(total.total_since, at(10, 0, 0));
    // The first second does not carry the restored volume.
    engine.tick(11.0, at(10, 20, 1));
    let vol = "SELECT CAST(vol_mm3 AS TEXT) FROM seconds";
    stored(&dir.0, &store, vol, &[Some("0.0")]);

    engine.command(EngineCmd::ResetTotal, 12.0, at(10, 30, 0));
    assert_eq!(engine.pipeline().integrator.total_mm3, 0.0);
    let saved = fs::read_to_string(&settings_path).unwrap();
    assert!(
        saved.contains("\"total_since\": \"2026-12-24T10:30:00\""),
        "{saved}"
    );
    let events = "SELECT t || '|' || text FROM events WHERE kind = 'total'";
    stored(
        &dir.0,
        &store,
        events,
        &[Some("2026-12-24 10:30:00|Total reset")],
    );

    // A total reset on the simulated belt stays in memory.
    engine.command(EngineCmd::Connect(SourceSpec::Demo), 13.0, at(10, 31, 0));
    engine.command(EngineCmd::ResetTotal, 14.0, at(10, 32, 0));
    let (head, _) = decode(&engine.encode(14.0, at(10, 32, 0))).unwrap();
    assert_eq!(total_of(&head), (0.0, local_ms(at(10, 32, 0))));
    assert_eq!(recent(&head)[0], ("total", "Total reset"));
    assert_eq!(
        load_settings(&settings_path).0.total_since,
        Some(at(10, 30, 0))
    );
    engine.command(EngineCmd::Stop, 15.0, at(10, 33, 0));
    store.flush_and_stop();

    // The next start, also while no serial port is there: what came after the reset.
    let mut db = Store::open(&paths_in(&dir.0).db_path()).unwrap();
    db.apply(&[StoreMsg::Minute {
        row: minute_row(at(10, 35, 0), 0.25),
        warn_s: 0,
    }])
    .unwrap();
    drop(db);
    let (mut engine, store) = stored_engine(&dir.0, load_settings(&settings_path).0);
    let default = SourceSpec::Default {
        port: None,
        baud: 115_200,
    };
    engine.command(EngineCmd::Connect(default), 10.0, at(10, 40, 0));
    assert!((engine.pipeline().integrator.total_mm3 - 0.25e9).abs() < 1.0);
    // A second still on its way to the database at the next connect is not missed.
    store.send(StoreMsg::Second(SecondRow {
        t_wall: at(10, 40, 1),
        flow_mm3s: 1e9,
        speed_mms: 500.0,
        vol_mm3: 1e9,
        live: true,
        centre_mm: None,
        peak_mm: Some(0.0),
        mean_mm: Some(0.0),
        occ_pct: Some(0.0),
        load_mm3: None,
        warn: String::new(),
    }));
    engine.command(EngineCmd::Connect(serial_spec()), 10.5, at(10, 40, 2));
    assert!((engine.pipeline().integrator.total_mm3 - 1.25e9).abs() < 1.0);
    engine.command(EngineCmd::Stop, 11.0, at(10, 41, 0));
    store.flush_and_stop();

    // A start in the future gives way to the time of the connect.
    let settings = Settings {
        total_since: Some(at(12, 0, 0)),
        ..Settings::default()
    };
    let (mut engine, store) = stored_engine(&dir.0, settings);
    engine.command(EngineCmd::Connect(serial_spec()), 10.0, at(10, 5, 0));
    let total = &engine.pipeline().integrator;
    assert_eq!((total.total_mm3, total.total_live_s), (0.0, 0.0));
    assert_eq!(total.total_since, at(10, 5, 0));
    assert_eq!(
        load_settings(&settings_path).0.total_since,
        Some(at(10, 5, 0))
    );
    engine.command(EngineCmd::Stop, 11.0, at(10, 6, 0));
    store.flush_and_stop();
}

/// An engine whose database cannot be opened, with a typed belt speed and a total that is saved
/// to count from 9:00.
fn engine_without_database(dir: &Path) -> Engine {
    // A folder in the place of the database.
    fs::create_dir_all(paths_in(dir).db_path()).unwrap();
    let settings = Settings {
        total_since: Some(at(9, 0, 0)),
        ..Settings::default()
    };
    let mut engine = unstored_engine(dir, settings);
    engine.command(EngineCmd::SetSpeed(500.0), 10.0, at(10, 0, 0));
    engine
}

/// Connects `spec` and has three seconds of load counted; the total then.
fn count_some(engine: &mut Engine, spec: SourceSpec) -> f64 {
    engine.command(EngineCmd::Connect(spec), 10.0, at(10, 0, 0));
    for k in 1..=3 {
        tick_with(engine, &[1, 2, 3], 10.0 + f64::from(k), at(10, 0, k));
    }
    let total = engine.pipeline().integrator.total_mm3;
    assert!(total > 0.0);
    total
}

/// What the log says of a connect without a database.
fn no_database_lines(dir: &Path) -> Vec<String> {
    let log = fs::read_to_string(dir.join("test.log")).unwrap();
    log.lines()
        .filter_map(|l| l.find("no database: ").map(|i| l[i..].to_string()))
        .collect()
}

/// The total restarts at the serial port that takes the place of `spec`.
fn restarts_at_the_switch(name: &str, spec: impl FnOnce(&Path) -> SourceSpec, line: &str) {
    let dir = scratch(name);
    let mut engine = engine_without_database(&dir.0);
    let spec = spec(&dir.0);
    count_some(&mut engine, spec);
    engine.command(EngineCmd::Connect(serial_spec()), 40.0, at(10, 20, 0));
    let total = &engine.pipeline().integrator;
    assert_eq!(total.total_mm3, 0.0);
    assert_eq!(total.total_live_s, 0.0);
    assert_eq!(total.total_since, at(10, 20, 0));
    assert_eq!(no_database_lines(&dir.0), [line]);
    engine.command(EngineCmd::Stop, 41.0, at(10, 20, 1));
}

#[test]
fn without_a_database_the_total_restarts_at_the_switch_from_demo() {
    restarts_at_the_switch(
        "total-no-db-demo",
        |_| SourceSpec::Demo,
        "no database: total restarted at the switch from DEMO",
    );
}

#[test]
fn without_a_database_the_total_restarts_at_the_switch_from_a_replay() {
    restarts_at_the_switch(
        "total-no-db-replay",
        |dir| SourceSpec::Replay(frames_file(dir, 5)),
        "no database: total restarted at the switch from REPLAY",
    );
}

#[test]
fn without_a_database_a_serial_reconnect_keeps_the_total() {
    let dir = scratch("total-no-db-serial");
    let mut engine = engine_without_database(&dir.0);
    let counted = count_some(&mut engine, serial_spec());
    let since = engine.pipeline().integrator.total_since;
    // The first connect of the program is no reconnect.
    assert!(no_database_lines(&dir.0).is_empty());
    engine.command(EngineCmd::Connect(serial_spec()), 40.0, at(10, 20, 0));
    let total = &engine.pipeline().integrator;
    assert_eq!(total.total_mm3, counted);
    assert_eq!(total.total_since, since);
    assert_eq!(
        no_database_lines(&dir.0),
        ["no database: total kept across the reconnect"]
    );
    engine.command(EngineCmd::Stop, 41.0, at(10, 20, 1));
}

#[test]
fn a_missing_start_of_the_total_becomes_now() {
    let dir = scratch("total-since");
    let before = Local::now().naive_local() - TimeDelta::seconds(1);
    let _engine = bare_engine(&dir.0);
    let saved = load_settings(&paths_in(&dir.0).settings_path()).0;
    let since = saved.total_since.expect("saved at the start");
    assert!(since >= before && since <= Local::now().naive_local());
}

#[test]
fn a_settings_file_that_could_not_be_read_is_not_replaced_at_the_start() {
    let dir = scratch("settings-kept");
    let args = Args::try_parse_from(["MiningSentry"]).unwrap();
    let log = Logger::open(&dir.0.join("test.log"));
    let path = paths_in(&dir.0).settings_path();
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(&path, "{\"tare\": ").unwrap();
    let (settings, message) = load_settings(&path);
    assert!(message.is_some());
    let store = StoreHandle::disabled();
    let _engine = Engine::new(settings, &args, paths_in(&dir.0), store, log, message);
    assert_eq!(fs::read_to_string(&path).unwrap(), "{\"tare\": ");
}

#[test]
fn the_daily_reset_fires_once() {
    let dir = scratch("daily");
    let yesterday = at(10, 0, 0) - TimeDelta::days(1);
    let settings = Settings {
        daily_reset: Some((6, 0)),
        total_since: Some(yesterday),
        ..Settings::default()
    };
    {
        let mut db = Store::open(&paths_in(&dir.0).db_path()).unwrap();
        db.apply(&[StoreMsg::Minute {
            row: minute_row(yesterday, 1.0),
            warn_s: 0,
        }])
        .unwrap();
    }
    let (mut engine, store) = stored_engine(&dir.0, settings);
    engine.command(EngineCmd::Connect(serial_spec()), 10.0, at(6, 0, 29));
    assert!((engine.pipeline().integrator.total_mm3 - 1e9).abs() < 1.0);
    let six = at(6, 0, 0);
    // The first second resets, the next ones change nothing.
    for k in 0..3 {
        let wall = at(6, 0, 30 + k);
        engine.tick(11.0 + f64::from(k), wall);
        let (head, _) = decode(&engine.encode(11.0 + f64::from(k), wall)).unwrap();
        assert_eq!(total_of(&head), (0.0, local_ms(six)));
        assert_eq!(recent(&head), vec![("total", "Daily total reset")]);
        let saved = load_settings(&paths_in(&dir.0).settings_path()).0;
        assert_eq!(saved.total_since, Some(six));
    }
    let events = "SELECT kind || '|' || text FROM events";
    stored(&dir.0, &store, events, &[Some("total|Daily total reset")]);
    engine.command(EngineCmd::Stop, 14.0, at(6, 1, 0));
    store.flush_and_stop();
}

#[test]
fn turning_the_daily_reset_on_leaves_the_total_alone() {
    let dir = scratch("daily-armed");
    let path = paths_in(&dir.0).settings_path();
    let yesterday = at(10, 0, 0) - TimeDelta::days(1);
    {
        let mut db = Store::open(&paths_in(&dir.0).db_path()).unwrap();
        db.apply(&[StoreMsg::Minute {
            row: minute_row(yesterday, 1.0),
            warn_s: 0,
        }])
        .unwrap();
    }
    let settings = Settings {
        total_since: Some(yesterday),
        ..Settings::default()
    };
    let (mut engine, store) = stored_engine(&dir.0, settings);
    engine.command(EngineCmd::Connect(serial_spec()), 10.0, at(14, 0, 0));
    let patch = |value| move |reply| EngineCmd::SettingsPatch(value, reply);
    let kept = |engine: &Engine| {
        let total = &engine.pipeline().integrator;
        assert!((total.total_mm3 - 1e9).abs() < 1.0, "{}", total.total_mm3);
        assert_eq!(total.total_since, yesterday);
    };

    // 06:00 has passed today: turning it on at 14:00 does not restart the total.
    let on = patch(serde_json::json!({
        "daily_reset": "06:00",
        "daily_reset_since": "2020-01-01T00:00:00"
    }));
    let reply = ask(&mut engine, 10.0, at(14, 0, 0), on);
    assert_eq!(reply.rejected, ["daily_reset_since"]);
    assert_eq!(reply.settings["daily_reset_since"], "2026-12-24T14:00:00");
    engine.tick(11.0, at(14, 0, 1));
    kept(&engine);
    // Nor does another time that has passed; other settings do not touch the moment.
    let earlier = patch(serde_json::json!({"daily_reset": "13:00"}));
    ask(&mut engine, 12.0, at(14, 5, 0), earlier);
    engine.tick(13.0, at(14, 5, 1));
    kept(&engine);
    let other = patch(serde_json::json!({"site_name": "North pit", "daily_reset": "13:00"}));
    let reply = ask(&mut engine, 14.0, at(14, 6, 0), other);
    assert_eq!(reply.settings["daily_reset_since"], "2026-12-24T14:05:00");
    let off = patch(serde_json::json!({"daily_reset": null}));
    let reply = ask(&mut engine, 15.0, at(14, 7, 0), off);
    assert_eq!(reply.settings["daily_reset_since"], "2026-12-24T14:07:00");
    let on = patch(serde_json::json!({"daily_reset": "06:00"}));
    ask(&mut engine, 16.0, at(14, 8, 0), on);
    engine.tick(17.0, at(23, 59, 59));
    kept(&engine);
    engine.command(EngineCmd::Stop, 18.0, at(23, 59, 59));
    store.flush_and_stop();

    // The app was off at the next 06:00: the start catches it up.
    let (mut engine, store) = stored_engine(&dir.0, load_settings(&path).0);
    let day = TimeDelta::days(1);
    let (six, nine) = (at(6, 0, 0) + day, at(9, 0, 0) + day);
    engine.command(EngineCmd::Connect(serial_spec()), 10.0, nine);
    engine.tick(11.0, nine + TimeDelta::seconds(1));
    let total = &engine.pipeline().integrator;
    assert_eq!((total.total_mm3, total.total_since), (0.0, six));
    assert_eq!(load_settings(&path).0.total_since, Some(six));
    engine.command(EngineCmd::Stop, 12.0, nine);
    store.flush_and_stop();
}

#[test]
fn a_daily_reset_set_in_the_future_counts_from_the_connect() {
    let dir = scratch("daily-future");
    let settings = Settings {
        total_since: Some(at(9, 0, 0)),
        daily_reset: Some((11, 0)),
        daily_reset_since: Some(at(9, 0, 0) + TimeDelta::days(400)),
        ..Settings::default()
    };
    // The clock was set back since.
    let (mut engine, store) = stored_engine(&dir.0, settings);
    engine.command(EngineCmd::Connect(serial_spec()), 10.0, at(10, 0, 0));
    let saved = load_settings(&paths_in(&dir.0).settings_path()).0;
    assert_eq!(saved.daily_reset_since, Some(at(10, 0, 0)));
    engine.tick(11.0, at(10, 59, 59));
    assert_eq!(engine.pipeline().integrator.total_since, at(9, 0, 0));
    engine.tick(12.0, at(11, 0, 1));
    assert_eq!(engine.pipeline().integrator.total_since, at(11, 0, 0));
    engine.command(EngineCmd::Stop, 13.0, at(11, 0, 2));
    store.flush_and_stop();
}

#[test]
fn a_new_source_starts_the_sparklines_afresh() {
    let dir = scratch("sparks");
    let mut engine = bare_engine(&dir.0);
    let finite = |engine: &mut Engine, now: f64, wall| {
        let (_, arrays) = decode(&engine.encode(now, wall)).unwrap();
        ["spark_load", "spark_flow"].map(|name| {
            let values = f32s(array(&arrays, name));
            values.iter().filter(|v| v.is_finite()).count()
        })
    };
    engine.command(EngineCmd::Connect(SourceSpec::Demo), 10.0, at(10, 0, 0));
    for k in 1..=3 {
        tick_with(&mut engine, &[1, 2, 3], 10.0 + f64::from(k), at(10, 0, k));
    }
    assert_eq!(finite(&mut engine, 13.0, at(10, 0, 3)), [3, 3]);
    engine.command(EngineCmd::Connect(serial_spec()), 13.5, at(10, 0, 3));
    assert!(engine.pipeline().hist.is_empty());
    assert_eq!(finite(&mut engine, 13.5, at(10, 0, 3)), [0, 0]);
    tick_with(&mut engine, &[1, 2, 3], 14.0, at(10, 0, 4));
    assert_eq!(finite(&mut engine, 14.0, at(10, 0, 4)), [1, 1]);
    engine.command(EngineCmd::Stop, 15.0, at(10, 0, 5));
}

/// Applies the command `f` builds around a reply channel and takes the reply.
fn ask<T>(
    engine: &mut Engine,
    now: f64,
    wall: NaiveDateTime,
    f: impl FnOnce(crossbeam_channel::Sender<T>) -> EngineCmd,
) -> T {
    let (tx, rx) = crossbeam_channel::bounded(1);
    engine.command(f(tx), now, wall);
    rx.try_recv().unwrap()
}

#[test]
fn set_aside_and_recording_delete_reply() {
    let dir = scratch("aside");
    let (mut engine, store) = stored_engine(&dir.0, Settings::default());
    let wall = |k: u32| at(10, 0, k);
    let now = |k: u32| 10.0 + f64::from(k);
    engine.command(EngineCmd::Connect(serial_spec()), now(0), wall(0));
    engine.command(EngineCmd::SetSpeed(500.0), now(0), wall(0));
    let started = ask(&mut engine, now(0), wall(0), EngineCmd::RecordingStart).unwrap();
    for k in 0..=2 {
        tick_with(&mut engine, &[1, 2, 3], now(k), wall(k));
    }
    let aside = |sensor, on| move |reply| EngineCmd::SetAside { sensor, on, reply };
    let text = ask(&mut engine, now(2), wall(2), aside(1, true));
    assert_eq!(text, "S2 set aside");
    let text = ask(&mut engine, now(2), wall(2), aside(8, true));
    assert_eq!(text, "S9: no such sensor");
    // S2 falls silent without a warning.
    for k in 3..=5 {
        tick_with(&mut engine, &[1, 3], now(k), wall(k));
    }
    let (head, arrays) = decode(&engine.encode(now(5), wall(5))).unwrap();
    assert_eq!(head["aside"], serde_json::json!([false, true, false]));
    assert_eq!(head["sensors"][1]["aside"], true);
    assert_eq!(head["sensors"][0]["aside"], false);
    assert_eq!(head["sensors"][1]["share_pct"], 0.0);
    assert!(head["sensors"][1]["vol_mm3"].as_f64().unwrap() > 0.0);
    assert!(active_keys(&head).is_empty(), "{:?}", active_keys(&head));
    // Three frames in each of the first three seconds, then two.
    assert_eq!(head["recording_frames"], 15);
    let file = Path::new(&started).file_name().unwrap().to_str().unwrap();
    let events = vec![("sensor", "S2 set aside"), ("recording", file)];
    assert_eq!(recent(&head)[..2], events);
    let ground = f32s(array(&arrays, "surface"));
    assert!(ground.iter().any(|h| h.is_finite()));
    let text = ask(&mut engine, now(5), wall(5), aside(1, false));
    assert_eq!(text, "S2 in use");
    let (head, _) = decode(&engine.encode(now(5), wall(5))).unwrap();
    assert_eq!(active_keys(&head), vec!["no-data:2"]);

    let delete = |id| move |reply| EngineCmd::RecordingDelete { id, reply };
    let running = ask(&mut engine, now(5), wall(5), delete(1));
    assert_eq!(running, Err("the recording is still running".to_string()));
    ask(&mut engine, now(5), wall(5), EngineCmd::RecordingStop).unwrap();
    let rows = "SELECT CAST(frames AS TEXT) FROM recordings";
    stored(&dir.0, &store, rows, &[Some("15")]);
    let twin = started.replace("_frames.csv", "_kpi.csv");
    assert!(Path::new(&started).exists() && Path::new(&twin).exists());
    let unknown = ask(&mut engine, now(5), wall(5), delete(99));
    assert_eq!(unknown, Err("no recording 99".to_string()));
    // One of the two files is gone already: not an error.
    fs::remove_file(&twin).unwrap();
    let deleted = ask(&mut engine, now(5), wall(5), delete(1));
    assert_eq!(deleted, Ok("recording 1 deleted".to_string()));
    assert!(!Path::new(&started).exists());
    stored(&dir.0, &store, rows, &[]);

    // A second recording, deleted with both its files.
    let started = ask(&mut engine, now(7), wall(7), EngineCmd::RecordingStart).unwrap();
    ask(&mut engine, now(8), wall(8), EngineCmd::RecordingStop).unwrap();
    stored(&dir.0, &store, rows, &[Some("0")]);
    let deleted = ask(&mut engine, now(8), wall(8), delete(2));
    assert_eq!(deleted, Ok("recording 2 deleted".to_string()));
    let twin = started.replace("_frames.csv", "_kpi.csv");
    assert!(!Path::new(&started).exists() && !Path::new(&twin).exists());
    let (head, _) = decode(&engine.encode(now(8), wall(8))).unwrap();
    assert_eq!(head["recording_frames"], 0);
    assert_eq!(
        recent(&head)[..2],
        [
            ("recording", "recording 2 deleted"),
            ("recording", "recording stopped · 0 frames"),
        ]
    );
    assert_eq!(recent(&head).len(), 8, "the last eight");
    engine.command(EngineCmd::Stop, now(9), wall(9));
    store.flush_and_stop();
}

#[test]
fn settings_exports_and_the_tare_leave_events() {
    let dir = scratch("events");
    let mut engine = bare_engine(&dir.0);
    let wall = at(10, 0, 0);
    let since = load_settings(&paths_in(&dir.0).settings_path())
        .0
        .total_since;
    let patch = |value| move |reply| EngineCmd::SettingsPatch(value, reply);
    let reply = ask(
        &mut engine,
        10.0,
        wall,
        patch(serde_json::json!({
            "daily_reset": "06:00",
            "site_name": "North pit",
            "total_since": "2020-01-01T00:00:00",
            "settings_version": 2
        })),
    );
    let mut rejected = reply.rejected.clone();
    rejected.sort();
    assert_eq!(rejected, ["settings_version", "total_since"]);
    let saved = load_settings(&paths_in(&dir.0).settings_path()).0;
    assert_eq!(saved.total_since, since);
    assert_eq!(saved.daily_reset, Some((6, 0)));
    // The same again changes nothing and leaves no event.
    let same = serde_json::json!({"site_name": "North pit"});
    ask(&mut engine, 10.0, wall, patch(same));
    let path = ask(&mut engine, 10.0, wall, EngineCmd::ExportSpikeCsv).unwrap();
    let file = Path::new(&path).file_name().unwrap().to_str().unwrap();
    let frames = TestMode::Seconds(1.0);
    ask(&mut engine, 10.0, wall, |tx| {
        EngineCmd::TareStart(frames, tx)
    });
    engine.tick(11.5, wall);
    let (head, _) = decode(&engine.encode(11.5, wall)).unwrap();
    assert_eq!(head["site_name"], "North pit");
    assert_eq!(
        recent(&head),
        vec![
            ("tare", "! no sensor frames came in · tare NOT changed"),
            ("export", file),
            ("settings", "daily_reset, site_name"),
        ]
    );
    assert_eq!(head["events_recent"][0]["t_ms"], local_ms(wall));
}

#[test]
fn simulated_figures_never_reach_the_database() {
    let dir = scratch("simulated");
    let settings = Settings {
        total_since: Some(at(9, 0, 0)),
        ..Settings::default()
    };
    let (mut engine, store) = stored_engine(&dir.0, settings);
    engine.command(EngineCmd::SetSpeed(500.0), 10.0, at(10, 0, 10));
    engine.command(EngineCmd::Connect(SourceSpec::Demo), 10.0, at(10, 0, 10));
    tick_with(&mut engine, &[1, 2, 3], 11.0, at(10, 0, 11));
    // S2 is silent: seconds with volume and with a warning.
    for k in 2..=5 {
        tick_with(&mut engine, &[1, 3], 10.0 + f64::from(k), at(10, 0, 10 + k));
    }
    // A render that no second's row has taken yet.
    tick_with(&mut engine, &[1, 3], 15.5, at(10, 0, 15));
    let simulated = engine.pipeline().integrator.running_minute_vol_mm3();
    assert!(simulated > 0.0);

    // A serial port within the same minute.
    engine.command(EngineCmd::Connect(serial_spec()), 16.0, at(10, 0, 16));
    assert_eq!(engine.pipeline().integrator.total_mm3, 0.0);
    assert_eq!(engine.pipeline().integrator.running_minute_vol_mm3(), 0.0);
    tick_with(&mut engine, &[1, 2, 3], 17.0, at(10, 0, 17));
    let load = engine.pipeline().kpis.vol_mm3;
    let figures = engine.pipeline().sensor_figures[0];
    tick_with(&mut engine, &[1, 2, 3], 18.0, at(10, 0, 18));
    tick_with(&mut engine, &[1, 2, 3], 19.0, at(10, 0, 19));
    let (counted, live_s) = {
        let total = &engine.pipeline().integrator;
        (total.total_mm3, total.total_live_s)
    };
    assert!(counted > 0.0);
    // The minute ends: its row holds the serial port's part only.
    tick_with(&mut engine, &[1, 2, 3], 20.0, at(10, 1, 0));
    assert!(store.flush(Duration::from_secs(2)));
    let conn = rusqlite::Connection::open(paths_in(&dir.0).db_path()).unwrap();
    let (vol_m3, live, warn_s): (f64, f64, i64) = conn
        .query_row(
            "SELECT vol_m3, live_s, warn_s FROM minutes WHERE minute = '2026-12-24 10:00'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .unwrap();
    assert!((vol_m3 * 1e9 - counted).abs() < 1.0, "{vol_m3} {counted}");
    assert!((live - live_s).abs() < 1e-9);
    assert_eq!(warn_s, 0);
    let first = "WHERE t = (SELECT MIN(t) FROM seconds)";
    let load_mm3: f64 = conn
        .query_row(&format!("SELECT load_mm3 FROM seconds {first}"), [], |r| {
            r.get(0)
        })
        .unwrap();
    assert!((load_mm3 - load).abs() < 1.0, "{load_mm3} {load}");
    let (vol_mm3, peak_mm): (f64, f64) = conn
        .query_row(
            &format!("SELECT vol_mm3, peak_mm FROM sensor_seconds {first} AND sensor = 1"),
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert!((vol_mm3 - figures.vol_mm3).abs() < 1.0);
    assert_eq!(peak_mm, figures.peak_mm);

    // The next connect reads the same total back.
    let total = engine.pipeline().integrator.total_mm3;
    engine.command(EngineCmd::Connect(serial_spec()), 21.0, at(10, 1, 1));
    let restored = engine.pipeline().integrator.total_mm3;
    assert!((restored - total).abs() < 1.0, "{restored} {total}");
    // From one serial port to the next the running minute goes on.
    let running = engine.pipeline().integrator.running_minute_vol_mm3();
    assert!(running > 0.0);
    engine.command(EngineCmd::Connect(SourceSpec::Demo), 22.0, at(10, 1, 2));
    assert_eq!(engine.pipeline().integrator.running_minute_vol_mm3(), 0.0);
    engine.command(EngineCmd::Stop, 23.0, at(10, 1, 3));
    store.flush_and_stop();
}

#[test]
fn a_serial_reconnect_keeps_the_warned_seconds_of_the_minute() {
    let dir = scratch("warned");
    let (mut engine, store) = stored_engine(&dir.0, Settings::default());
    // No belt speed is typed: every second has a warning.
    engine.command(EngineCmd::Connect(serial_spec()), 10.0, at(10, 0, 10));
    engine.tick(11.0, at(10, 0, 11));
    engine.tick(12.0, at(10, 0, 12));
    engine.command(EngineCmd::Connect(serial_spec()), 12.5, at(10, 0, 12));
    engine.tick(13.0, at(10, 0, 13));
    engine.tick(14.0, at(10, 1, 0));
    let minutes = "SELECT minute || '|' || warn_s FROM minutes";
    stored(&dir.0, &store, minutes, &[Some("2026-12-24 10:00|3")]);
    engine.command(EngineCmd::Stop, 15.0, at(10, 1, 1));
    store.flush_and_stop();
}

#[test]
fn a_pause_carries_no_simulated_figure_to_the_database() {
    let dir = scratch("paused");
    let (mut engine, store) = stored_engine(&dir.0, Settings::default());
    engine.command(EngineCmd::SetSpeed(500.0), 10.0, at(10, 0, 10));
    engine.command(EngineCmd::Connect(SourceSpec::Demo), 10.0, at(10, 0, 10));
    // A load at the left only: the belt wanders.
    for k in 1..=3 {
        tick_with(&mut engine, &[1], 10.0 + f64::from(k), at(10, 0, 10 + k));
    }
    assert!(engine.pipeline().kpis.peak_mm > 0.0);
    assert!(engine.pipeline().track.offset_mm() < -50.0);
    engine.command(EngineCmd::Pause(true), 13.5, at(10, 0, 13));

    engine.command(EngineCmd::Connect(serial_spec()), 14.0, at(10, 0, 14));
    for (t, wall) in [
        (15.0, at(10, 0, 15)),
        (16.0, at(10, 0, 16)),
        (17.0, at(10, 1, 0)),
    ] {
        tick_with(&mut engine, &[1, 2, 3], t, wall);
    }
    assert!(engine.pipeline().paused);
    let (head, _) = decode(&engine.encode(17.0, at(10, 1, 0))).unwrap();
    assert_eq!(head["kpis"]["vol_mm3"], 0.0);
    assert_eq!(head["sensors"][0]["vol_mm3"], 0.0);
    // No picture, so no figures of one; nothing is counted.
    let seconds = "SELECT t FROM seconds WHERE load_mm3 IS NULL AND peak_mm IS NULL
        AND mean_mm IS NULL AND occ_pct IS NULL AND centre_mm IS NULL
        AND live = 0 AND vol_mm3 = 0 AND flow_mm3s = 0 AND warn = '' ORDER BY t";
    let times = [
        Some("2026-12-24 10:00:15"),
        Some("2026-12-24 10:00:16"),
        Some("2026-12-24 10:01:00"),
    ];
    stored(&dir.0, &store, seconds, &times);
    stored(&dir.0, &store, "SELECT t FROM seconds ORDER BY t", &times);
    let sensors = "SELECT CAST(COUNT(*) AS TEXT) FROM sensor_seconds
        WHERE vol_mm3 IS NULL AND peak_mm IS NULL AND blocked = 0";
    stored(&dir.0, &store, sensors, &[Some("9")]);
    let all = "SELECT CAST(COUNT(*) AS TEXT) FROM sensor_seconds";
    stored(&dir.0, &store, all, &[Some("9")]);
    let minutes = "SELECT minute || '|' || vol_m3 || '|' || warn_s FROM minutes";
    stored(&dir.0, &store, minutes, &[Some("2026-12-24 10:00|0.0|0")]);

    // It runs again: the first tick has no flow of the simulated belt left to count.
    engine.command(EngineCmd::Pause(false), 17.5, at(10, 1, 0));
    tick_with(&mut engine, &[1, 2, 3], 18.0, at(10, 1, 1));
    assert_eq!(engine.pipeline().integrator.total_mm3, 0.0);
    let real = "SELECT t FROM seconds WHERE peak_mm > 0 AND load_mm3 > 0 AND live = 1";
    stored(&dir.0, &store, real, &[Some("2026-12-24 10:01:01")]);
    engine.command(EngineCmd::Stop, 19.0, at(10, 1, 2));
    store.flush_and_stop();
}

/// The settings file of a viewer with `sensors` sensors.
fn viewer_settings(dir: &Path, sensors: usize) -> String {
    let path = dir.join("mining_sentry.json");
    let file = serde_json::json!({
        "units": "in",
        "belt_height": 900.0,
        "speed_mode": "auto",
        "density": 1600.0,
        "tare": {"8": {"when": "x", "dist": vec![vec![vec![805.25; 8]; 8]; sensors]}},
        "window": [1, 2]
    });
    fs::write(&path, file.to_string()).unwrap();
    path.display().to_string()
}

#[test]
fn importing_viewer_settings_changes_the_units() {
    let dir = scratch("import-settings");
    let mut engine = bare_engine(&dir.0);
    let wall = at(10, 0, 0);
    let path = viewer_settings(&dir.0, 3);
    let reply = ask(&mut engine, 10.0, wall, |tx| {
        EngineCmd::ImportViewerSettings(path, tx)
    });
    assert_eq!(reply, Ok("took 3 settings · tare 8x8".to_string()));
    let (head, _) = decode(&engine.encode(10.0, wall)).unwrap();
    assert_eq!(head["unit"], "in");
    assert_eq!(head["h_mm"], 900.0);
    assert_eq!(head["density_kgm3"], 1600.0);
    assert_eq!(head["tare"]["exists"], true);
    assert_eq!(
        recent(&head),
        [(
            "settings",
            "imported mining_sentry.json · took 3 settings · tare 8x8"
        )]
    );
    let saved = load_settings(&paths_in(&dir.0).settings_path()).0;
    assert_eq!(saved.units.name(), "in");
    assert_eq!(saved.tare["8"]["dist"][2][7][7], 805.25);
    // The tare before the import comes back.
    let text = ask(&mut engine, 11.0, wall, EngineCmd::TareUndo);
    assert_eq!(text, "undone · previous tare back");
    assert!(!engine.pipeline().tare.zones.iter().any(Option::is_some));
}

#[test]
fn a_viewer_tare_of_another_sensor_count_is_left_out() {
    let dir = scratch("import-other-tare");
    let mut engine = bare_engine(&dir.0);
    let wall = at(10, 0, 0);
    ask(&mut engine, 10.0, wall, |reply| EngineCmd::TareEdit {
        sensor: 0,
        zone: 0,
        mm: Some(801.0),
        reply,
    });
    let tare = engine.pipeline().tare.to_json();
    let path = viewer_settings(&dir.0, 2);
    let reply = ask(&mut engine, 10.0, wall, |tx| {
        EngineCmd::ImportViewerSettings(path, tx)
    });
    assert_eq!(
        reply,
        Ok("took 3 settings · tare 8x8 skipped: does not fit 3 sensors".to_string())
    );
    assert_eq!(engine.pipeline().tare.to_json(), tare);
    let saved = load_settings(&paths_in(&dir.0).settings_path()).0;
    assert_eq!(saved.tare, tare);
    assert_eq!(saved.units.name(), "in");
    let (head, _) = decode(&engine.encode(10.0, wall)).unwrap();
    assert_eq!(
        tare_log(&head).last().unwrap(),
        "10:00:00  ! tare 8x8 of mining_sentry.json skipped: does not fit 3 sensors"
    );
}

#[test]
fn a_file_that_is_no_settings_file_changes_nothing() {
    let dir = scratch("import-garbage");
    let mut engine = bare_engine(&dir.0);
    let wall = at(10, 0, 0);
    let settings = paths_in(&dir.0).settings_path();
    let before = fs::read_to_string(&settings).unwrap();
    let path = dir.0.join("other.json");
    let import = |path: &Path| {
        let path = path.display().to_string();
        move |tx| EngineCmd::ImportViewerSettings(path, tx)
    };
    for text in ["not json", "[1,2]", "", r#"{"window": [1, 2]}"#] {
        fs::write(&path, text).unwrap();
        let error = ask(&mut engine, 10.0, wall, import(&path)).unwrap_err();
        assert!(
            error.starts_with("other.json: not a settings file"),
            "{error}"
        );
    }
    let missing = dir.0.join("missing.json");
    let error = ask(&mut engine, 10.0, wall, import(&missing)).unwrap_err();
    assert!(
        error.starts_with("could not read missing.json: "),
        "{error}"
    );
    assert_eq!(fs::read_to_string(&settings).unwrap(), before);
    let (head, _) = decode(&engine.encode(10.0, wall)).unwrap();
    assert!(recent(&head).is_empty());
}

/// The viewer's volume log with the minutes 09:58, 09:59 and one 40 days earlier, 2 m³ each,
/// and a line that is no minute.
fn viewer_history(dir: &Path) -> String {
    let path = dir.join("mining_sentry_volume.csv");
    let text = "minute,vol_m3,live_s,mass_t,speed_mms,centre_mm,wander_mm\r\n\
                2026-11-14T10:00,2,60,,500,,\r\n\
                2026-12-24T09:58,2,60,,500,,\r\n\
                2026-12-24T09:59,2,60,3.2,500,1.5,4\r\n\
                broken\r\n";
    fs::write(&path, text).unwrap();
    path.display().to_string()
}

/// Imports the volume log at `path` as the window's command does: the engine reads it, the
/// store takes its minutes, the engine counts them.
fn import_history(
    engine: &mut Engine,
    store: &StoreHandle,
    path: &str,
    now: f64,
    wall: NaiveDateTime,
) -> Result<String, String> {
    let import = ask(engine, now, wall, |tx| {
        EngineCmd::ImportViewerHistory(path.to_string(), tx)
    })?;
    store.import_minutes(import.rows.clone())?;
    Ok(ask(engine, now, wall, |tx| {
        EngineCmd::HistoryStored(import, tx)
    }))
}

const STORED_MINUTES: &str = "SELECT minute || ' ' || vol_m3 FROM minutes ORDER BY minute";

#[test]
fn importing_viewer_history_adds_only_new_minutes() {
    let dir = scratch("import-history");
    let (mut engine, store) = stored_engine(&dir.0, Settings::default());
    let wall = at(10, 0, 0);
    let own = minute_row(at(9, 58, 0), 1.5);
    store.send(StoreMsg::Minute {
        row: own.clone(),
        warn_s: 7,
    });
    assert!(store.flush(Duration::from_secs(2)));
    engine.command(EngineCmd::Connect(serial_spec()), 10.0, wall);
    assert_eq!(engine.volume_log().rows, vec![own.clone()]);

    let path = viewer_history(&dir.0);
    let reply = import_history(&mut engine, &store, &path, 10.0, wall);
    assert_eq!(
        reply,
        Ok("added 2 minutes · 1 already stored · 1 lines skipped: 1 malformed".to_string())
    );
    // The minute already held is kept, and the log holds its 31 days only.
    let rows = &engine.volume_log().rows;
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0], own);
    assert_eq!((rows[1].minute, rows[1].vol_m3), (at(9, 59, 0), 2.0));
    let want = [
        Some("2026-11-14 10:00 2.0"),
        Some("2026-12-24 09:58 1.5"),
        Some("2026-12-24 09:59 2.0"),
    ];
    stored(&dir.0, &store, STORED_MINUTES, &want);
    let (head, _) = decode(&engine.encode(10.0, wall)).unwrap();
    assert_eq!(
        recent(&head)[0],
        (
            "settings",
            "imported mining_sentry_volume.csv · added 2 minutes · 1 already stored · 1 lines skipped: 1 malformed"
        )
    );
    let again = import_history(&mut engine, &store, &path, 11.0, wall);
    assert_eq!(
        again,
        Ok("added 0 minutes · 3 already stored · 1 lines skipped: 1 malformed".to_string())
    );
    assert_eq!(engine.volume_log().rows.len(), 2);
    engine.command(EngineCmd::Stop, 12.0, wall);
    store.flush_and_stop();
}

#[test]
fn history_imported_over_the_simulated_belt_goes_to_the_database_only() {
    let dir = scratch("import-history-demo");
    let (mut engine, store) = stored_engine(&dir.0, Settings::default());
    let wall = at(10, 0, 0);
    engine.command(EngineCmd::Connect(SourceSpec::Demo), 10.0, wall);
    let path = viewer_history(&dir.0);
    let reply = import_history(&mut engine, &store, &path, 10.0, wall);
    assert_eq!(
        reply,
        Ok("added 3 minutes · 0 already stored · 1 lines skipped: 1 malformed".to_string())
    );
    assert!(engine.volume_log().rows.is_empty());
    assert!(store.flush(Duration::from_secs(2)));
    engine.command(EngineCmd::Connect(serial_spec()), 11.0, wall);
    assert_eq!(engine.volume_log().rows.len(), 2);
    engine.command(EngineCmd::Stop, 12.0, wall);
    store.flush_and_stop();
}

#[test]
fn history_is_not_imported_without_a_database() {
    let dir = scratch("import-history-unstored");
    let mut engine = bare_engine(&dir.0);
    let path = viewer_history(&dir.0);
    let store = StoreHandle::disabled();
    let reply = import_history(&mut engine, &store, &path, 10.0, at(10, 0, 0));
    assert_eq!(
        reply,
        Err("the database is not open: nothing is imported".to_string())
    );
    assert!(engine.volume_log().rows.is_empty());
}

/// The total (mm³) and its live seconds.
fn counted(engine: &Engine) -> (f64, f64) {
    let total = &engine.pipeline().integrator;
    (total.total_mm3, total.total_live_s)
}

/// Imports a volume log of these minutes, 2 m³ and 60 s each, over a serial source with a
/// total since `since` and `stored_before` in the database; the total before and
/// after the import, and after the next connect.
fn totals_around_an_import(
    name: &str,
    since: NaiveDateTime,
    stored_before: &[StoreMsg],
    minutes: &[NaiveDateTime],
) -> [(f64, f64); 3] {
    let dir = scratch(name);
    let mut db = Store::open(&paths_in(&dir.0).db_path()).unwrap();
    db.apply(stored_before).unwrap();
    drop(db);
    let settings = Settings {
        total_since: Some(since),
        ..Settings::default()
    };
    let (mut engine, store) = stored_engine(&dir.0, settings);
    let wall = at(10, 0, 0);
    engine.command(EngineCmd::Connect(serial_spec()), 10.0, wall);
    let before = counted(&engine);
    let path = dir.0.join("mining_sentry_volume.csv");
    let lines: Vec<String> = minutes
        .iter()
        .map(|m| m.format("%Y-%m-%dT%H:%M,2,60,,500,,\r\n").to_string())
        .collect();
    fs::write(&path, lines.concat()).unwrap();
    let path = path.display().to_string();
    import_history(&mut engine, &store, &path, 10.0, wall).unwrap();
    let after = counted(&engine);
    engine.command(EngineCmd::Connect(serial_spec()), 11.0, wall);
    let again = counted(&engine);
    assert!((after.0 - again.0).abs() < 1.0, "{after:?}, then {again:?}");
    assert_eq!(after.1, again.1);
    // The next second does not carry the imported volume.
    engine.tick(12.0, at(10, 0, 2));
    let vol = "SELECT CAST(vol_mm3 AS TEXT) FROM seconds WHERE t >= '2026-12-24 10:00:00'";
    stored(&dir.0, &store, vol, &[Some("0.0")]);
    engine.command(EngineCmd::Stop, 13.0, at(10, 0, 3));
    store.flush_and_stop();
    [before, after, again]
}

/// A stored second that counted 1 m³.
fn counted_second(t_wall: NaiveDateTime) -> StoreMsg {
    StoreMsg::Second(SecondRow {
        t_wall,
        flow_mm3s: 1e9,
        speed_mms: 500.0,
        vol_mm3: 1e9,
        live: true,
        centre_mm: None,
        peak_mm: None,
        mean_mm: None,
        occ_pct: None,
        load_mm3: None,
        warn: String::new(),
    })
}

#[test]
fn imported_minutes_join_the_total_at_once() {
    // The minute of the start has no seconds: it counts whole, the one before not at all.
    let minutes = [at(9, 29, 0), at(9, 30, 0), at(9, 31, 0)];
    let [before, after, _] = totals_around_an_import("import-total", at(9, 30, 20), &[], &minutes);
    assert_eq!(before, (0.0, 0.0));
    assert!((after.0 - 4e9).abs() < 1.0, "{after:?}");
    assert_eq!(after.1, 120.0);

    // It has seconds: they stand for it.
    let seconds = [counted_second(at(9, 30, 40))];
    let [before, after, _] =
        totals_around_an_import("import-total-seconds", at(9, 30, 20), &seconds, &minutes);
    assert!((before.0 - 1e9).abs() < 1.0, "{before:?}");
    assert!((after.0 - 3e9).abs() < 1.0, "{after:?}");
    assert_eq!(after.1, 61.0);
}

#[test]
fn an_import_after_the_last_stored_minute_agrees_with_the_next_connect() {
    // Seconds after the last stored minute count until a later minute is stored.
    let before = [
        StoreMsg::Minute {
            row: minute_row(at(9, 10, 0), 1.0),
            warn_s: 0,
        },
        counted_second(at(9, 11, 5)),
    ];
    let minutes = [at(9, 20, 0)];
    let [before, after, _] =
        totals_around_an_import("import-total-open", at(9, 0, 0), &before, &minutes);
    assert!((before.0 - 2e9).abs() < 1.0, "{before:?}");
    assert!((after.0 - 3e9).abs() < 1.0, "{after:?}");
}

#[test]
fn imported_minutes_before_the_total_change_nothing_in_it() {
    let stored = [counted_second(at(9, 45, 0))];
    let minutes = [at(8, 0, 0), at(9, 39, 0)];
    let [before, after, _] =
        totals_around_an_import("import-total-older", at(9, 40, 0), &stored, &minutes);
    assert_eq!(before, (1e9, 1.0));
    assert_eq!(after, before);
}

#[test]
fn a_connect_during_an_import_counts_its_minutes_once() {
    for stored_first in [false, true] {
        let dir = scratch(&format!("import-connect-{stored_first}"));
        let settings = Settings {
            total_since: Some(at(9, 0, 0)),
            ..Settings::default()
        };
        let (mut engine, store) = stored_engine(&dir.0, settings);
        let wall = at(10, 0, 0);
        engine.command(EngineCmd::Connect(serial_spec()), 10.0, wall);
        let path = viewer_history(&dir.0);
        let import = ask(&mut engine, 10.0, wall, |tx| {
            EngineCmd::ImportViewerHistory(path, tx)
        })
        .unwrap();
        let connect = EngineCmd::Connect(serial_spec());
        if stored_first {
            store.import_minutes(import.rows.clone()).unwrap();
            engine.command(connect, 11.0, wall);
        } else {
            engine.command(connect, 11.0, wall);
            store.import_minutes(import.rows.clone()).unwrap();
        }
        ask(&mut engine, 12.0, wall, |tx| {
            EngineCmd::HistoryStored(import, tx)
        });
        assert_eq!(engine.volume_log().rows.len(), 2);
        assert!((counted(&engine).0 - 4e9).abs() < 1.0);
        engine.command(EngineCmd::Stop, 13.0, wall);
        store.flush_and_stop();
    }
}

#[test]
fn an_import_leaves_the_simulated_total_alone() {
    let dir = scratch("import-total-demo");
    let settings = Settings {
        total_since: Some(at(9, 0, 0)),
        ..Settings::default()
    };
    let (mut engine, store) = stored_engine(&dir.0, settings);
    let wall = at(10, 0, 0);
    engine.command(EngineCmd::Connect(SourceSpec::Demo), 10.0, wall);
    let before = counted(&engine);
    let path = viewer_history(&dir.0);
    import_history(&mut engine, &store, &path, 10.0, wall).unwrap();
    assert_eq!(counted(&engine), before);
    engine.command(EngineCmd::Stop, 11.0, wall);
    store.flush_and_stop();
}

#[test]
fn a_file_without_a_minute_is_no_volume_history() {
    let dir = scratch("import-no-history");
    let (mut engine, store) = stored_engine(&dir.0, Settings::default());
    let path = dir.0.join("tof_rec_frames.csv");
    let mut import = |text: &str| {
        fs::write(&path, text).unwrap();
        let path = path.display().to_string();
        import_history(&mut engine, &store, &path, 10.0, at(10, 0, 0))
    };
    assert_eq!(
        import("time,t_s,sensor\r\n10:00,1,1\r\n"),
        Err("tof_rec_frames.csv: not a volume history".to_string())
    );
    assert_eq!(
        import("minute,vol_m3,live_s,mass_t,speed_mms,centre_mm,wander_mm\r\n"),
        Ok("added 0 minutes · 0 already stored · 0 lines skipped".to_string())
    );
    assert_eq!(
        import("2026-12-24T10:02,2,60,,500,,\r\n"),
        Ok("added 0 minutes · 0 already stored · 1 lines skipped: 1 in the future".to_string())
    );
    let (head, _) = decode(&engine.encode(10.0, at(10, 0, 0))).unwrap();
    assert_eq!(recent(&head).len(), 2, "no event for the refused file");
    store.flush_and_stop();
}
