//! The SQLite store: schema, batched writes through the store thread, loaders and the trim.

use std::fs;
use std::path::PathBuf;

use chrono::{NaiveDate, NaiveDateTime};
use mining_sentry_core::flow::MinuteRow;
use mining_sentry_lib::logging::Logger;
use mining_sentry_lib::store::{RecordingRow, SecondRow, Store, StoreHandle, StoreMsg};

fn scratch(name: &str) -> PathBuf {
    let dir =
        std::env::temp_dir().join(format!("mining-sentry-store-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    dir
}

fn at(d: u32, h: u32, m: u32, s: u32) -> NaiveDateTime {
    NaiveDate::from_ymd_opt(2026, 3, d)
        .unwrap()
        .and_hms_opt(h, m, s)
        .unwrap()
}

fn minute(d: u32, h: u32, m: u32, vol: f64, mass: Option<f64>) -> MinuteRow {
    MinuteRow {
        minute: at(d, h, m, 0),
        vol_m3: vol,
        live_s: 42.5,
        mass_t: mass,
        speed_mms: 1500.0,
        centre_mm: Some(-12.5),
        wander_mm: None,
    }
}

fn second(t: NaiveDateTime) -> SecondRow {
    SecondRow {
        t_wall: t,
        flow_mm3s: 1.5e6,
        speed_mms: 1500.0,
        vol_mm3: 1.5e6,
        live: true,
        centre_mm: None,
        peak_mm: 120.0,
        mean_mm: 40.0,
        occ_pct: 55.0,
    }
}

fn count(path: &std::path::Path, table: &str) -> i64 {
    let conn = rusqlite::Connection::open(path).unwrap();
    conn.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get(0))
        .unwrap()
}

#[test]
fn wal_and_schema() {
    let dir = scratch("schema");
    // The parent folder is created when missing.
    let path = dir.join("data").join("mining_sentry.db");
    let store = Store::open(&path).unwrap();
    assert!(path.exists());

    let conn = rusqlite::Connection::open(&path).unwrap();
    let mode: String = conn
        .query_row("PRAGMA journal_mode", [], |r| r.get(0))
        .unwrap();
    assert_eq!(mode, "wal");
    // synchronous is a per-connection setting: read it on the store's own connection.
    assert_eq!(store.synchronous().unwrap(), 1);

    let mut tables: Vec<String> = conn
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
        .unwrap()
        .query_map([], |r| r.get(0))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    tables.sort();
    assert_eq!(tables, ["events", "minutes", "recordings", "seconds"]);

    // Opening again keeps the tables and their rows.
    drop(store);
    let mut store = Store::open(&path).unwrap();
    store
        .apply(&[StoreMsg::Minute(minute(1, 8, 0, 1.0, None))])
        .unwrap();
    drop(store);
    let store = Store::open(&path).unwrap();
    assert_eq!(store.load_minutes(at(1, 0, 0, 0)).unwrap().len(), 1);
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn batches_persist_and_reload() {
    let dir = scratch("batches");
    let path = dir.join("mining_sentry.db");
    let log = Logger::open(&dir.join("mining_sentry.log"));
    let handle = StoreHandle::spawn(Store::open(&path).unwrap(), log);

    handle.send(StoreMsg::Minute(minute(2, 10, 1, 2.0, Some(3.0))));
    handle.send(StoreMsg::Minute(minute(2, 10, 0, 1.0, None)));
    // The running minute is sent again: the later row replaces the earlier one.
    handle.send(StoreMsg::Minute(minute(2, 10, 2, 0.5, Some(0.75))));
    handle.send(StoreMsg::Minute(minute(2, 10, 2, 3.0, Some(4.5))));
    handle.send(StoreMsg::Second(second(at(2, 10, 2, 0))));
    handle.send(StoreMsg::Second(second(at(2, 10, 2, 1))));
    handle.send(StoreMsg::Event {
        t: at(2, 10, 2, 1),
        kind: "tare".to_string(),
        text: "tare done".to_string(),
    });
    let counter = handle.clone();
    handle.flush_and_stop();
    assert_eq!(counter.dropped(), 0);

    let store = Store::open(&path).unwrap();
    let rows = store.load_minutes(at(1, 0, 0, 0)).unwrap();
    assert_eq!(
        rows,
        vec![
            minute(2, 10, 0, 1.0, None),
            minute(2, 10, 1, 2.0, Some(3.0)),
            minute(2, 10, 2, 3.0, Some(4.5)),
        ]
    );
    // `since` is inclusive and filters older minutes.
    let later = store.load_minutes(at(2, 10, 1, 0)).unwrap();
    assert_eq!(later.len(), 2);
    assert_eq!(later[0].minute, at(2, 10, 1, 0));

    // mass_t None is a NULL in the table.
    let conn = rusqlite::Connection::open(&path).unwrap();
    let nulls: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM minutes WHERE mass_t IS NULL AND wander_mm IS NULL",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(nulls, 1);
    assert_eq!(count(&path, "seconds"), 2);
    assert_eq!(count(&path, "events"), 1);
    let (t, live, centre): (String, i64, Option<f64>) = conn
        .query_row(
            "SELECT t, live, centre_mm FROM seconds ORDER BY t LIMIT 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .unwrap();
    assert_eq!(t, "2026-03-02 10:02:00");
    assert_eq!(live, 1);
    assert_eq!(centre, None);
    let minute_key: String = conn
        .query_row(
            "SELECT minute FROM minutes ORDER BY minute LIMIT 1",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(minute_key, "2026-03-02 10:00");
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn trim_keeps_minutes() {
    let dir = scratch("trim");
    let path = dir.join("mining_sentry.db");
    let log = Logger::open(&dir.join("mining_sentry.log"));
    let now = at(31, 12, 0, 0);
    {
        let mut store = Store::open(&path).unwrap();
        store
            .apply(&[
                StoreMsg::Second(second(at(1, 11, 59, 59))), // older than 30 days
                StoreMsg::Second(second(at(1, 12, 0, 0))),   // exactly 30 days: kept
                StoreMsg::Second(second(at(30, 13, 0, 0))),  // within one day
                StoreMsg::Minute(minute(1, 0, 0, 1.0, None)),
                StoreMsg::Minute(minute(1, 11, 0, 1.0, None)),
            ])
            .unwrap();
    }
    let handle = StoreHandle::spawn(Store::open(&path).unwrap(), log);
    handle.send(StoreMsg::Trim {
        retention_days: 30,
        now,
    });
    handle.flush_and_stop();
    assert_eq!(count(&path, "seconds"), 2);
    assert_eq!(count(&path, "minutes"), 2);

    // The retention is clamped to 1..=365 days.
    let mut store = Store::open(&path).unwrap();
    store.trim(0, now).unwrap();
    assert_eq!(count(&path, "seconds"), 1);
    store
        .apply(&[StoreMsg::Second(second(at(1, 0, 0, 0)))])
        .unwrap();
    store.trim(10_000, now).unwrap();
    assert_eq!(count(&path, "seconds"), 2);
    assert_eq!(count(&path, "minutes"), 2);
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn disabled_handle_writes_nothing() {
    let dir = scratch("disabled");
    let path = dir.join("mining_sentry.db");
    let handle = StoreHandle::disabled();
    let copy = handle.clone();
    copy.send(StoreMsg::Minute(minute(3, 9, 0, 1.0, None)));
    handle.send(StoreMsg::Second(second(at(3, 9, 0, 0))));
    handle.send(StoreMsg::Flush);
    assert_eq!(handle.dropped(), 0);
    let started = std::time::Instant::now();
    handle.flush_and_stop();
    assert!(started.elapsed() < std::time::Duration::from_millis(500));
    assert_eq!(copy.dropped(), 0);
    // No database file appears anywhere in the folder.
    assert!(!path.exists());
    assert_eq!(fs::read_dir(&dir).unwrap().count(), 0);
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn recording_rows() {
    let dir = scratch("recordings");
    let path = dir.join("mining_sentry.db");
    let log = Logger::open(&dir.join("mining_sentry.log"));
    {
        let store = Store::open(&path).unwrap();
        assert_eq!(store.next_recording_id().unwrap(), 1);
        assert!(store.recordings().unwrap().is_empty());
    }
    let first = RecordingRow {
        id: 1,
        started: at(4, 9, 0, 0),
        stopped: None,
        title: "Morning shift".to_string(),
        path: "exports/recording_20260304_090000.csv".to_string(),
        frames: 0,
    };
    let second_rec = RecordingRow {
        id: 2,
        started: at(4, 10, 0, 0),
        stopped: None,
        title: "Second".to_string(),
        path: "exports/recording_20260304_100000.csv".to_string(),
        frames: 0,
    };
    let handle = StoreHandle::spawn(Store::open(&path).unwrap(), log);
    handle.send(StoreMsg::RecordingStart(first.clone()));
    handle.send(StoreMsg::RecordingStart(second_rec.clone()));
    handle.send(StoreMsg::RecordingStop {
        id: 1,
        stopped: at(4, 9, 30, 15),
        frames: 54_000,
    });
    handle.flush_and_stop();

    let store = Store::open(&path).unwrap();
    let rows = store.recordings().unwrap();
    assert_eq!(
        rows,
        vec![
            RecordingRow {
                stopped: Some(at(4, 9, 30, 15)),
                frames: 54_000,
                ..first
            },
            second_rec,
        ]
    );
    assert_eq!(store.next_recording_id().unwrap(), 3);
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn failed_batches_are_dropped_after_three_tries() {
    let dir = scratch("failures");
    let path = dir.join("mining_sentry.db");
    let log_path = dir.join("mining_sentry.log");
    let log = Logger::open(&log_path);
    let handle = StoreHandle::spawn(Store::open(&path).unwrap(), log);
    // Another connection removes a table, so every write to it fails.
    rusqlite::Connection::open(&path)
        .unwrap()
        .execute_batch("DROP TABLE minutes")
        .unwrap();

    handle.send(StoreMsg::Minute(minute(5, 9, 0, 1.0, None)));
    handle.send(StoreMsg::Second(second(at(5, 9, 0, 0))));
    handle.send(StoreMsg::Flush); // first failure
    handle.send(StoreMsg::Flush); // second
    handle.send(StoreMsg::Flush); // third: both messages are dropped
    let counter = handle.clone();
    handle.flush_and_stop();
    assert_eq!(counter.dropped(), 2);
    // The batch went as a whole: the second it held was not written either.
    assert_eq!(count(&path, "seconds"), 0);

    let text = fs::read_to_string(&log_path).unwrap();
    let errors = text.lines().filter(|l| l.contains(" ERROR ")).count();
    assert_eq!(errors, 4, "{text}");
    assert!(text.contains("2 messages dropped"), "{text}");
    let _ = fs::remove_dir_all(&dir);
}
