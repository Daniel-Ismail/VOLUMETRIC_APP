//! The commands' logic over a running simulated belt, without the window.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use chrono::{NaiveDate, NaiveDateTime, TimeDelta};
use clap::Parser;
use mining_sentry_core::flow::mode_change_text;
use mining_sentry_core::settings::{Settings, SpeedMode};
use mining_sentry_lib::app_state::AppState;
use mining_sentry_lib::args::Args;
use mining_sentry_lib::data_reader::{Tab, columns};
use mining_sentry_lib::engine::EngineHandle;
use mining_sentry_lib::event_payload;
use mining_sentry_lib::logging::Logger;
use mining_sentry_lib::paths::AppPaths;
use mining_sentry_lib::snapshot::{MAGIC, empty};
use mining_sentry_lib::store::{
    RecordingRow, SecondRow, SensorSecondRow, Store, StoreHandle, StoreMsg,
};
use serde_json::{Value, json};

/// A scratch folder, removed when the guard is dropped.
struct Scratch(PathBuf);

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn scratch(name: &str) -> Scratch {
    let dir = std::env::temp_dir().join(format!(
        "mining-sentry-app-state-{name}-{}",
        std::process::id()
    ));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(dir.join("data")).unwrap();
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

/// The commands over the simulated belt, the folders in `dir`.
fn state(dir: &Path) -> AppState {
    state_with(dir, StoreHandle::disabled())
}

/// The commands over the simulated belt with `store` as the database's handle.
fn state_with(dir: &Path, store: StoreHandle) -> AppState {
    let args = Args::try_parse_from(["MiningSentry", "--demo"]).unwrap();
    let paths = paths_in(dir);
    let log = Logger::open(&paths.log_path());
    let engine = EngineHandle::start(
        Settings::default(),
        &args,
        paths.clone(),
        store.clone(),
        log.clone(),
        None,
    );
    AppState::new(engine, paths, log, args.baud, false, store, args.sensors)
}

/// The head of a snapshot; None for the empty frame.
fn head(bytes: &[u8]) -> Option<Value> {
    assert_eq!(&bytes[..4], MAGIC);
    let len = u32::from_le_bytes(bytes[4..8].try_into().unwrap()) as usize;
    (len > 0).then(|| serde_json::from_slice(&bytes[8..8 + len]).unwrap())
}

/// The newest snapshot head once `ok` holds for it, within `limit`.
fn wait_for(app: &AppState, limit: Duration, ok: impl Fn(&Value) -> bool) -> Value {
    let end = Instant::now() + limit;
    loop {
        if let Some(h) = head(&app.snapshot(0))
            && ok(&h)
        {
            return h;
        }
        assert!(Instant::now() < end, "no such snapshot within {limit:?}");
        std::thread::sleep(Duration::from_millis(20));
    }
}

#[test]
fn settings_set_saves_and_reports() {
    let dir = scratch("settings");
    let app = state(&dir.0);
    let reply = app
        .settings_set(json!({"speed": 1200, "units": "furlong"}))
        .unwrap();
    assert_eq!(reply.rejected, vec!["units".to_string()]);
    assert_eq!(reply.settings["speed"], json!(1200.0));
    assert_eq!(reply.settings["units"], json!("mm"));
    assert_eq!(app.settings_get()["speed"], json!(1200.0));

    let file = app.paths.settings_path();
    let end = Instant::now() + Duration::from_secs(1);
    loop {
        let text = fs::read_to_string(&file).unwrap_or_default();
        if text.contains("\"speed\": 1200.0") {
            break;
        }
        assert!(
            Instant::now() < end,
            "settings file without the speed: {text}"
        );
        std::thread::sleep(Duration::from_millis(20));
    }
    wait_for(&app, Duration::from_secs(2), |h| {
        h["speed"]["manual_mms"].as_f64() == Some(1200.0)
    });
    app.engine.stop();
}

#[test]
fn a_bad_density_keeps_the_stored_one() {
    let dir = scratch("density");
    let app = state(&dir.0);
    app.settings_set(json!({"density": 1600})).unwrap();
    let reply = app
        .settings_set(json!({"density": -3, "range": [10, "high"]}))
        .unwrap();
    assert_eq!(
        reply.rejected,
        vec!["density".to_string(), "range".to_string()]
    );
    assert_eq!(reply.settings["density"], json!(1600.0));
    assert_eq!(reply.settings["range"], json!([0.0, null]));
    app.engine.stop();
}

#[test]
fn snapshot_since_is_empty_when_unchanged() {
    let dir = scratch("since");
    let app = state(&dir.0);
    let h = wait_for(&app, Duration::from_secs(2), |h| {
        h["seq"].as_u64() > Some(0)
    });
    assert!(app.engine.seq() >= h["seq"].as_u64().unwrap());
    // The engine publishes about three times a second: a read between two publications sees
    // the same sequence number before and after.
    let end = Instant::now() + Duration::from_secs(2);
    loop {
        let seq = app.engine.seq();
        let bytes = app.snapshot(seq);
        if app.engine.seq() == seq {
            assert_eq!(*bytes, empty(seq));
            assert!(head(&app.snapshot(seq - 1)).is_some());
            break;
        }
        assert!(
            Instant::now() < end,
            "the sequence number never stood still"
        );
    }
    app.engine.stop();
}

#[test]
fn tare_commands_reply_with_log_lines() {
    let dir = scratch("tare");
    let app = state(&dir.0);
    wait_for(&app, Duration::from_secs(2), |h| {
        h["frames_total"].as_u64() > Some(0)
    });
    let line = app.tare_start("s", 0.2).unwrap();
    assert!(
        line.contains("TARE TEST 0.2 s · keep the belt EMPTY"),
        "{line}"
    );
    wait_for(&app, Duration::from_secs(5), |h| {
        h["tare"]["exists"] == json!(true)
    });
    assert_eq!(
        app.tare_clear().unwrap(),
        "8x8 tare cleared (UNDO brings it back)"
    );
    assert_eq!(app.tare_undo().unwrap(), "undone · previous tare back");
    assert!(app.tare_start("x", 1.0).is_err());
    assert!(app.tare_start("s", -1.0).is_err());
    app.engine.stop();
}

#[test]
fn app_info_names_the_folders() {
    let dir = scratch("info");
    let app = state(&dir.0);
    let info = app.app_info();
    assert_eq!(info.version, env!("CARGO_PKG_VERSION"));
    assert_eq!(info.exe_dir, dir.0.display().to_string());
    assert_eq!(info.data_dir, dir.0.join("data").display().to_string());
    assert_eq!(
        info.exports_dir,
        dir.0.join("exports").display().to_string()
    );
    assert_eq!(
        info.log_path,
        dir.0
            .join("data")
            .join("mining_sentry.log")
            .display()
            .to_string()
    );
    assert!(!info.fallback);
    assert!(!info.engine_bundled);
    assert_eq!(info.webview2_version, None);
    assert!(info.build.starts_with(env!("CARGO_PKG_VERSION")));
    assert!(!info.store_ok, "a disabled store: nothing is stored");
    app.engine.stop();
}

#[test]
fn app_info_tells_whether_the_database_is_open() {
    let dir = scratch("info-store");
    let paths = paths_in(&dir.0);
    let log = Logger::open(&paths.log_path());
    let store = StoreHandle::spawn(Store::open(&paths.db_path()).unwrap(), log);
    let app = state_with(&dir.0, store.clone());
    assert!(app.app_info().store_ok);
    app.engine.stop();
    store.flush_and_stop();
}

/// The start of the stored seconds.
fn morning() -> NaiveDateTime {
    NaiveDate::from_ymd_opt(2026, 3, 1)
        .unwrap()
        .and_hms_opt(8, 0, 0)
        .unwrap()
}

/// Second `i` with a counted volume of `i` mm³ and the figures of three sensors.
fn second_msgs(i: u32) -> [StoreMsg; 2] {
    let t = morning() + TimeDelta::seconds(i64::from(i));
    [
        StoreMsg::Second(SecondRow {
            t_wall: t,
            flow_mm3s: 1.5e6,
            speed_mms: 1500.0,
            vol_mm3: f64::from(i),
            live: true,
            centre_mm: None,
            peak_mm: Some(120.0),
            mean_mm: Some(40.0),
            occ_pct: Some(55.0),
            load_mm3: Some(1.0e6),
            warn: String::new(),
        }),
        StoreMsg::SensorSeconds(
            (1..=3)
                .map(|sensor| SensorSecondRow {
                    t_wall: t,
                    sensor,
                    vol_mm3: Some(1000.0 * f64::from(sensor)),
                    peak_mm: Some(100.0),
                    blocked: 0,
                    rate_hz: 15.0,
                })
                .collect(),
        ),
    ]
}

#[test]
fn data_commands_read_the_database() {
    let dir = scratch("data");
    let mut app = state(&dir.0);
    // The engine opens a database in the data folder; this one is written by the test alone.
    app.paths.data_dir = dir.0.join("later");
    let all = json!({"tab": "seconds", "limit": 10});
    // No database yet: the command says so and the next one tries again.
    let error = app.data_query(all.clone()).unwrap_err();
    assert!(
        error.starts_with("could not open the database: "),
        "{error}"
    );
    let batch: Vec<StoreMsg> = (0..30).flat_map(second_msgs).collect();
    Store::open(&app.paths.db_path())
        .unwrap()
        .apply(&batch)
        .unwrap();

    let page = app.data_query(all.clone()).unwrap();
    let rows = page["rows"].as_array().unwrap();
    assert_eq!(rows.len(), 10);
    assert_eq!(rows[7][0], json!("2026-03-01 08:00:07"));
    assert_eq!(rows[7][1], json!(7.0));
    assert_eq!(rows[7][18], json!(3000.0));
    assert_eq!(page["columns"].as_array().unwrap().len(), 23);
    assert_eq!(page["columns"], json!(columns(Tab::Seconds, 3)));
    assert_eq!(app.data_count(all.clone()).unwrap(), 30);
    let totals = app.data_totals(all.clone()).unwrap();
    assert_eq!(totals.len(), 23);
    assert_eq!(totals[0], Value::Null);
    assert_eq!(totals[1], json!(f64::from((0..30).sum::<u32>())));

    // A query that is refused leaves no folder and no file behind.
    let exports = dir.0.join("exports");
    let reversed =
        json!({"tab": "seconds", "from": "2026-03-02T00:00:00", "to": "2026-03-01T00:00:00"});
    for refused in [json!({"tab": "secret"}), reversed] {
        assert!(app.data_query(refused.clone()).is_err());
        assert!(app.data_count(refused.clone()).is_err());
        assert!(app.data_totals(refused.clone()).is_err());
        assert!(app.data_export_csv(refused).is_err());
    }
    assert_eq!(
        app.data_query(json!({"tab": "secret"})).unwrap_err(),
        r#"unknown tab "secret""#
    );
    assert!(!exports.exists());

    let path = PathBuf::from(app.data_export_csv(all).unwrap());
    assert_eq!(path, exports.join("data_seconds_all_all.csv"));
    assert_eq!(fs::read_to_string(&path).unwrap().lines().count(), 31);
    let part =
        json!({"tab": "seconds", "from": "2026-03-01T08:00:10", "to": "2026-03-02T00:00:00"});
    let path = PathBuf::from(app.data_export_csv(part).unwrap());
    assert_eq!(
        path,
        exports.join("data_seconds_20260301_080010_20260302_000000.csv")
    );
    assert_eq!(fs::read_to_string(&path).unwrap().lines().count(), 21);
    app.engine.stop();
}

/// The export writes into a pipe that nobody empties, so that it stands still in the middle of
/// its rows for as long as the test wants.
#[cfg(unix)]
#[test]
fn a_page_is_read_while_an_export_runs() {
    use std::io::Read;

    let dir = scratch("export-runs");
    let mut app = state(&dir.0);
    app.paths.data_dir = dir.0.join("later");
    let batch: Vec<StoreMsg> = (0..3000).flat_map(second_msgs).collect();
    Store::open(&app.paths.db_path())
        .unwrap()
        .apply(&batch)
        .unwrap();
    let csv = dir.0.join("exports").join("data_seconds_all_all.csv");
    fs::create_dir_all(csv.parent().unwrap()).unwrap();
    let pipe = csv.with_extension("csv.tmp");
    let name = std::ffi::CString::new(pipe.to_str().unwrap()).unwrap();
    // SAFETY: `name` is a C string that lives through the call.
    assert_eq!(unsafe { libc::mkfifo(name.as_ptr(), 0o600) }, 0);

    let app = &app;
    let all = json!({"tab": "seconds"});
    std::thread::scope(|scope| {
        let export = scope.spawn(|| app.data_export_csv(all.clone()));
        // Opens once the export has.
        let mut pipe = fs::File::open(&pipe).unwrap();
        let mut head = [0; 2];
        pipe.read_exact(&mut head).unwrap();

        let (tx, rx) = std::sync::mpsc::channel();
        let q = all.clone();
        scope.spawn(move || {
            let rows = app.data_query(q.clone()).unwrap()["rows"]
                .as_array()
                .unwrap()
                .len();
            let totals = app.data_totals(q).unwrap().len();
            let _ = tx.send((rows, totals));
        });
        let answer = rx.recv_timeout(Duration::from_secs(5));
        let waiting = !export.is_finished();
        let mut rest = String::new();
        pipe.read_to_string(&mut rest).unwrap();
        assert_eq!(export.join().unwrap().unwrap(), csv.display().to_string());
        assert_eq!(rest.lines().count(), 3001);
        assert!(waiting);
        assert_eq!(answer, Ok((500, 23)));
    });
    app.engine.stop();
}

#[test]
fn an_exported_file_is_named_after_its_range() {
    let dir = scratch("export-names");
    let mut app = state(&dir.0);
    app.paths.data_dir = dir.0.join("later");
    let batch: Vec<StoreMsg> = (0..30).flat_map(second_msgs).collect();
    Store::open(&app.paths.db_path())
        .unwrap()
        .apply(&batch)
        .unwrap();
    let export = |from: Option<&str>, to: Option<&str>| {
        let q = json!({"tab": "seconds", "from": from, "to": to});
        let path = PathBuf::from(app.data_export_csv(q).unwrap());
        assert!(path.is_file());
        path.file_name().unwrap().to_str().unwrap().to_string()
    };
    let (first, next) = ("2026-03-01T00:00:00", "2026-03-02T00:00:00");
    // Whole days need no time; a file that is there stays, and the next one has a number.
    assert_eq!(
        export(Some(first), Some(next)),
        "data_seconds_20260301_20260302.csv"
    );
    assert_eq!(
        export(Some(first), Some(next)),
        "data_seconds_20260301_20260302_2.csv"
    );
    assert_eq!(
        export(Some(first), Some(next)),
        "data_seconds_20260301_20260302_3.csv"
    );
    assert_eq!(export(None, Some(next)), "data_seconds_all_20260302.csv");
    // Else both ends have theirs.
    assert_eq!(
        export(Some(first), Some("2026-03-01T08:00:10")),
        "data_seconds_20260301_000000_20260301_080010.csv"
    );
    assert_eq!(
        export(Some("2026-03-01T08:00:10"), None),
        "data_seconds_20260301_080010_all.csv"
    );
    let exports = dir.0.join("exports");
    assert_eq!(fs::read_dir(&exports).unwrap().count(), 6);
    app.engine.stop();
}

#[test]
fn set_aside_and_recording_delete_go_through() {
    let dir = scratch("aside");
    let app = state(&dir.0);
    assert_eq!(app.sensor_set_aside(1, true).unwrap(), "S2 set aside");
    wait_for(&app, Duration::from_secs(2), |h| {
        h["aside"] == json!([false, true, false])
    });
    assert_eq!(app.sensor_set_aside(1, false).unwrap(), "S2 in use");
    assert_eq!(
        app.sensor_set_aside(9, true).unwrap_err(),
        "S10: no such sensor"
    );
    assert_eq!(
        app.sensor_set_aside(3, true).unwrap_err(),
        "S4: no such sensor"
    );
    assert_eq!(app.recording_delete(123).unwrap_err(), "no recording 123");
    app.engine.stop();
}

#[test]
fn a_deleted_recording_is_gone_when_the_command_answers() {
    let dir = scratch("deleted");
    let log = Logger::open(&dir.0.join("store.log"));
    let db = Store::open(&paths_in(&dir.0).db_path()).unwrap();
    let store = StoreHandle::spawn(db, log);
    let app = state_with(&dir.0, store.clone());
    let row = RecordingRow {
        id: 1,
        started: morning(),
        stopped: Some(morning()),
        title: String::new(),
        path: dir.0.join("x_frames.csv").display().to_string(),
        frames: 3,
    };
    store.send(StoreMsg::RecordingStart(row));
    // The store has just written: left alone it would keep the delete for a second.
    assert!(store.flush(Duration::from_secs(2)));
    let recordings = json!({"tab": "recordings"});
    assert_eq!(app.data_count(recordings.clone()).unwrap(), 1);
    let asked = Instant::now();
    assert_eq!(app.recording_delete(1).unwrap(), "recording 1 deleted");
    assert!(asked.elapsed() < Duration::from_secs(1));
    assert_eq!(app.data_count(recordings).unwrap(), 0);
    app.engine.stop();
    store.flush_and_stop();
}

#[test]
fn app_info_reports_the_data_size() {
    let dir = scratch("info-size");
    let paths = paths_in(&dir.0);
    let log = Logger::open(&paths.log_path());
    let store = StoreHandle::spawn(Store::open(&paths.db_path()).unwrap(), log);
    let mut app = state_with(&dir.0, store.clone());
    // Only the database grows from here on.
    app.engine.stop();
    let empty = app.app_info().data_bytes;
    assert!(empty > 0);
    for i in 0..1000 {
        store.send(StoreMsg::Event {
            t: morning() + TimeDelta::seconds(i),
            kind: "info".to_string(),
            text: "x".repeat(200),
        });
    }
    assert!(store.flush(Duration::from_secs(5)));
    let grown = app.app_info().data_bytes;
    assert!(grown >= empty + 200_000, "{empty} then {grown}");
    // The files in the folders within count as well.
    let recordings = app.open_folder("recordings").unwrap();
    fs::write(recordings.join("frames.csv"), vec![b'x'; 5000]).unwrap();
    assert_eq!(app.app_info().data_bytes, grown + 5000);
    store.flush_and_stop();
    app.paths.data_dir = dir.0.join("missing");
    assert_eq!(app.app_info().data_bytes, 0);
}

#[test]
fn the_data_size_leaves_out_the_browser_profile() {
    let dir = scratch("info-webview");
    let app = state(&dir.0);
    app.engine.stop();
    let before = app.app_info().data_bytes;
    assert!(before > 0);
    let profile = app.paths.data_dir.join("webview");
    fs::create_dir_all(profile.join("Cache")).unwrap();
    fs::write(profile.join("Local State"), vec![b'x'; 5000]).unwrap();
    fs::write(profile.join("Cache").join("data_0"), vec![b'x'; 5000]).unwrap();
    assert_eq!(app.app_info().data_bytes, before);
    // Only the folder of that name in the data folder itself is the profile.
    let recordings = app.open_folder("recordings").unwrap().join("webview");
    fs::create_dir_all(&recordings).unwrap();
    fs::write(recordings.join("frames.csv"), vec![b'x'; 5000]).unwrap();
    assert_eq!(app.app_info().data_bytes, before + 5000);
}

#[test]
fn files_that_vanish_do_not_empty_the_data_size() {
    let dir = scratch("info-vanish");
    let app = state(&dir.0);
    app.engine.stop();
    let recordings = app.open_folder("recordings").unwrap();
    let before = app.app_info().data_bytes;
    assert!(before > 0);
    // Empty files come and go while the sizes are added up.
    let done = AtomicBool::new(false);
    let sizes: Vec<u64> = std::thread::scope(|s| {
        s.spawn(|| {
            while !done.load(Ordering::Relaxed) {
                for i in 0..50 {
                    let _ = fs::write(recordings.join(format!("{i}.csv")), b"");
                }
                for i in 0..50 {
                    let _ = fs::remove_file(recordings.join(format!("{i}.csv")));
                }
            }
        });
        let sizes = (0..500).map(|_| app.app_info().data_bytes).collect();
        done.store(true, Ordering::Relaxed);
        sizes
    });
    let wrong = sizes.iter().filter(|&&n| n != before).count();
    assert_eq!(wrong, 0, "of {} sizes", sizes.len());
}

#[test]
fn open_folder_kinds() {
    let dir = scratch("open");
    let app = state(&dir.0);
    assert_eq!(app.open_folder("data").unwrap(), dir.0.join("data"));
    let exports = app.open_folder("exports").unwrap();
    assert_eq!(exports, dir.0.join("exports"));
    assert!(exports.is_dir());
    let recordings = app.open_folder("recordings").unwrap();
    assert_eq!(recordings, dir.0.join("data").join("recordings"));
    assert!(recordings.is_dir());
    assert_eq!(
        app.open_folder("log").unwrap(),
        dir.0.join("data").join("mining_sentry.log")
    );
    assert!(app.open_folder("desktop").is_err());
    app.engine.stop();
}

#[test]
fn source_connect_checks_its_arguments() {
    let dir = scratch("connect");
    let app = state(&dir.0);
    assert!(app.source_connect("serial", None, None).is_err());
    assert!(app.source_connect("replay", None, None).is_err());
    assert!(app.source_connect("modem", None, None).is_err());
    assert!(app.source_connect("demo", None, None).is_ok());
    assert_eq!(app.reset_total(), "total reset");
    assert!(app.log_line("info", "window ready").is_ok());
    assert!(app.log_line("shout", "x").is_err());
    app.engine.stop();
}

#[test]
fn a_patch_reaches_the_pipeline() {
    let dir = scratch("pipeline");
    let app = state(&dir.0);
    let reply = app
        .settings_set(json!({"belt_height": 900, "spacing": 20000, "density": 1600}))
        .unwrap();
    assert_eq!(reply.rejected, vec!["spacing".to_string()]);
    wait_for(&app, Duration::from_secs(2), |h| {
        h["h_mm"].as_f64() == Some(900.0) && h["density_kgm3"].as_f64() == Some(1600.0)
    });

    let reply = app
        .settings_set(json!({
            "fill_mode": "avg",
            "fill_around": 3,
            "speed_mode": "sensors",
            "tare_on": false,
            "track_max": 80,
            "track_wobble": 40,
        }))
        .unwrap();
    assert!(reply.rejected.is_empty(), "{:?}", reply.rejected);
    let flash = mode_change_text(SpeedMode::Sensors);
    wait_for(&app, Duration::from_secs(2), |h| {
        h["filter"]["fill"] == json!("avg")
            && h["filter"]["around"] == json!(3)
            && h["speed"]["mode"] == json!("sensors")
            && h["warnings"]["footer"][0] == json!(flash)
            && h["tare"]["on"] == json!(false)
            && h["track"]["max_mm"].as_f64() == Some(80.0)
            && h["track"]["wobble_mm"].as_f64() == Some(40.0)
    });

    // Outside the limits the pipeline takes: the stored geometry stays.
    let reply = app
        .settings_set(json!({"belt_height": 20, "spacing": 300}))
        .unwrap();
    assert_eq!(reply.rejected, vec!["belt_height".to_string()]);
    assert_eq!(reply.settings["belt_height"], json!(900.0));
    assert!(app.settings_set(json!([1, 2])).is_err());
    app.engine.stop();
}

#[test]
fn a_patch_never_touches_the_tare() {
    let dir = scratch("tare-patch");
    let app = state(&dir.0);
    wait_for(&app, Duration::from_secs(2), |h| {
        h["frames_total"].as_u64() > Some(0)
    });
    app.tare_start("s", 0.2).unwrap();
    wait_for(&app, Duration::from_secs(5), |h| {
        h["tare"]["exists"] == json!(true)
    });
    let tare = app.settings_get()["tare"].clone();
    assert!(tare.as_object().is_some_and(|t| !t.is_empty()));
    let zones = vec![vec![500.0; 8]; 8];
    for patch in [
        json!({"tare": {"x": 1}}),
        json!({"tare": {"8": {"dist": [zones, zones, zones]}}}),
    ] {
        let reply = app.settings_set(patch).unwrap();
        assert_eq!(reply.rejected, vec!["tare".to_string()]);
        assert_eq!(reply.settings["tare"], tare);
        assert_eq!(app.settings_get()["tare"], tare);
    }
    // The undo history is still there: the tare before the test (none) comes back.
    assert_eq!(app.tare_undo().unwrap(), "undone · previous tare back");
    app.engine.stop();
}

#[test]
fn engine_events_become_window_events() {
    let dir = scratch("events");
    let app = state(&dir.0);
    let events = app.engine.events();
    app.settings_set(json!({"palette": "CLASSIC"})).unwrap();
    let end = Instant::now() + Duration::from_secs(2);
    let mut names = Vec::new();
    while Instant::now() < end && !names.contains(&"settings-changed") {
        if let Ok(event) = events.recv_timeout(Duration::from_millis(50)) {
            let (name, payload) = event_payload(event);
            if name == "settings-changed" {
                assert_eq!(payload["palette"], json!("CLASSIC"));
            }
            if name == "source-changed" {
                assert_eq!(payload, json!("demo"));
            }
            names.push(name);
        }
    }
    assert!(names.contains(&"settings-changed"), "{names:?}");
    app.engine.stop();
}

/// The texts of the export events in a snapshot head, the newest first.
fn export_events(head: &Value) -> Vec<String> {
    head["events_recent"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|e| e["kind"] == "export")
        .map(|e| e["text"].as_str().unwrap().to_string())
        .collect()
}

#[test]
fn a_report_is_written_and_then_told() {
    let dir = scratch("report");
    let app = state(&dir.0);
    // A file in the place of the export folder: nothing can be written.
    let exports = dir.0.join("exports");
    fs::write(&exports, "").unwrap();
    let error = app.export_report("hour").unwrap_err();
    assert!(error.starts_with("could not save: "), "{error}");
    fs::remove_file(&exports).unwrap();

    let files = app.export_report("hour").unwrap();
    let [pdf, png] = files.as_slice() else {
        panic!("two files, not {files:?}");
    };
    assert!(fs::read(pdf).unwrap().starts_with(b"%PDF-"));
    assert!(fs::read(png).unwrap().starts_with(b"\x89PNG"));
    let head = wait_for(&app, Duration::from_secs(2), |h| {
        !export_events(h).is_empty()
    });
    // One event: the failed export left none.
    let stem = Path::new(pdf).file_stem().unwrap().to_str().unwrap();
    assert_eq!(export_events(&head), [format!("{stem}.*")]);
    assert_eq!(
        app.export_report("year"),
        Err("no such period: year".to_string())
    );
    app.engine.stop();
}

#[test]
fn a_workbook_is_written_and_then_told() {
    let dir = scratch("workbook");
    let app = state(&dir.0);
    // A file in the place of the export folder: nothing can be written.
    let exports = dir.0.join("exports");
    fs::write(&exports, "").unwrap();
    let error = app.export_workbook("hour").unwrap_err();
    assert!(error.starts_with("could not save: "), "{error}");
    fs::remove_file(&exports).unwrap();

    let path = app.export_workbook("hour").unwrap();
    let path = Path::new(&path);
    assert_eq!(path.parent().unwrap(), exports);
    assert!(fs::read(path).unwrap().starts_with(b"PK"));
    assert_eq!(fs::read_dir(&exports).unwrap().count(), 1);
    let head = wait_for(&app, Duration::from_secs(2), |h| {
        !export_events(h).is_empty()
    });
    // One event: the failed export left none.
    let name = path.file_name().unwrap().to_str().unwrap();
    assert_eq!(export_events(&head), [name]);
    assert_eq!(
        app.export_workbook("year"),
        Err("no such period: year".to_string())
    );
    app.engine.stop();
}

#[test]
fn a_history_that_cannot_be_stored_is_not_added() {
    let dir = scratch("import-failed");
    let paths = paths_in(&dir.0);
    let log = Logger::open(&paths.log_path());
    let store = StoreHandle::spawn(Store::open(&paths.db_path()).unwrap(), log);
    let app = state_with(&dir.0, store.clone());
    let conn = rusqlite::Connection::open(paths.db_path()).unwrap();
    conn.execute_batch(
        "CREATE TRIGGER full BEFORE INSERT ON minutes
         BEGIN SELECT RAISE(ABORT, 'the disk is full'); END",
    )
    .unwrap();
    let file = dir.0.join("mining_sentry_volume.csv");
    fs::write(&file, "2026-12-10T10:00,1.5,60,,500,,\r\n").unwrap();
    let import = || app.import_viewer_history(file.to_str().unwrap());
    assert_eq!(
        import(),
        Err(
            "could not save the minutes of mining_sentry_volume.csv: the disk is full; nothing \
             is added"
                .to_string()
        )
    );
    // Nothing is written later either: the same file can be imported again.
    conn.execute_batch("DROP TRIGGER full").unwrap();
    assert!(store.flush(Duration::from_secs(2)));
    let count = |sql: &str| conn.query_row(sql, [], |r| r.get::<_, i64>(0)).unwrap();
    assert_eq!(count("SELECT COUNT(*) FROM minutes"), 0);
    assert_eq!(
        import(),
        Ok("added 1 minutes · 0 already stored · 0 lines skipped".to_string())
    );
    assert_eq!(count("SELECT COUNT(*) FROM minutes"), 1);
    app.engine.stop();
    store.flush_and_stop();
}

#[test]
fn an_imported_history_is_stored_when_the_command_answers() {
    let dir = scratch("import");
    let paths = paths_in(&dir.0);
    let log = Logger::open(&paths.log_path());
    let store = StoreHandle::spawn(Store::open(&paths.db_path()).unwrap(), log);
    let app = state_with(&dir.0, store.clone());
    let file = dir.0.join("mining_sentry_volume.csv");
    fs::write(&file, "2026-12-10T10:00,1.5,60,,500,,\r\n").unwrap();
    let text = app.import_viewer_history(file.to_str().unwrap()).unwrap();
    assert_eq!(text, "added 1 minutes · 0 already stored · 0 lines skipped");
    let stored = Store::open(&paths.db_path())
        .unwrap()
        .load_minutes(morning() - TimeDelta::days(365))
        .unwrap();
    assert_eq!(stored.len(), 1);
    assert_eq!(stored[0].vol_m3, 1.5);

    let none = Err("no file given".to_string());
    assert_eq!(app.import_viewer_history(" "), none);
    assert_eq!(app.import_viewer_settings(""), none);
    let file = dir.0.join("mining_sentry.json");
    fs::write(&file, r#"{"units": "cm"}"#).unwrap();
    let text = app.import_viewer_settings(file.to_str().unwrap()).unwrap();
    assert_eq!(text, "took 1 settings");
    assert_eq!(app.settings_get()["units"], json!("cm"));
    app.engine.stop();
    store.flush_and_stop();
}
