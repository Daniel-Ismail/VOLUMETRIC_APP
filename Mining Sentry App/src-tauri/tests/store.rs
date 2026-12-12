//! The SQLite store: schema, batched writes through the store thread, loaders and the trim.

use std::fs;
use std::path::PathBuf;
use std::time::{Duration, Instant};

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

fn error_lines(log_path: &std::path::Path) -> usize {
    fs::read_to_string(log_path)
        .unwrap_or_default()
        .lines()
        .filter(|l| l.contains(" ERROR "))
        .count()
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
    // The mode granted by the pragma is kept for the caller.
    assert_eq!(store.journal_mode(), "wal");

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
    // A stop for a recording that was never started is reported.
    handle.send(StoreMsg::RecordingStop {
        id: 99,
        stopped: at(4, 11, 0, 0),
        frames: 10,
    });
    handle.flush_and_stop();
    let text = fs::read_to_string(dir.join("mining_sentry.log")).unwrap();
    assert!(
        text.lines()
            .any(|l| l.contains(" WARN ") && l.contains("recording 99")),
        "{text}"
    );

    let mut store = Store::open(&path).unwrap();
    let outcome = store
        .apply(&[StoreMsg::RecordingStop {
            id: 98,
            stopped: at(4, 11, 0, 0),
            frames: 1,
        }])
        .unwrap();
    assert_eq!(outcome.unknown_recordings, vec![98]);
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
    // Flushes queued together are taken as one write, so each one waits for the error line of
    // the try before; the third failure drops both messages.
    for tries in 1..=3 {
        handle.send(StoreMsg::Flush);
        let started = Instant::now();
        while error_lines(&log_path) < tries {
            assert!(started.elapsed() < Duration::from_secs(3));
            std::thread::sleep(Duration::from_millis(10));
        }
    }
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

/// Holds the write lock of the database from another connection until dropped or committed.
fn lock_writes(path: &std::path::Path) -> rusqlite::Connection {
    let conn = rusqlite::Connection::open(path).unwrap();
    conn.execute_batch("BEGIN IMMEDIATE").unwrap();
    conn
}

#[test]
fn rows_are_written_within_a_second_without_flush() {
    let dir = scratch("timer");
    let path = dir.join("mining_sentry.db");
    let handle = StoreHandle::spawn(
        Store::open(&path).unwrap(),
        Logger::open(&dir.join("mining_sentry.log")),
    );
    // A first row, then a second one that waits for the 1 s timer.
    handle.send(StoreMsg::Minute(minute(6, 9, 0, 1.0, None)));
    std::thread::sleep(Duration::from_millis(100));
    handle.send(StoreMsg::Minute(minute(6, 9, 1, 1.0, None)));
    let started = Instant::now();
    while count(&path, "minutes") < 2 {
        assert!(
            started.elapsed() < Duration::from_secs(3),
            "the rows were not written within 3 s"
        );
        std::thread::sleep(Duration::from_millis(20));
    }
    handle.flush_and_stop();
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn stop_gives_up_after_two_seconds_when_the_disk_is_stuck() {
    let dir = scratch("stuck");
    let path = dir.join("mining_sentry.db");
    let log_path = dir.join("mining_sentry.log");
    let handle = StoreHandle::spawn(Store::open(&path).unwrap(), Logger::open(&log_path));
    let lock = lock_writes(&path);
    // The thread waits on the lock (2 s busy timeout) with this row...
    handle.send(StoreMsg::Minute(minute(7, 9, 0, 1.0, None)));
    handle.send(StoreMsg::Flush);
    std::thread::sleep(Duration::from_millis(300));
    let counter = handle.clone();
    let started = Instant::now();
    handle.flush_and_stop();
    let waited = started.elapsed();
    assert!(
        waited >= Duration::from_millis(1900) && waited < Duration::from_millis(3000),
        "{waited:?}"
    );
    let text = fs::read_to_string(&log_path).unwrap();
    assert!(text.contains("did not stop within 2 s"), "{text}");
    // ...and its last write fails as well: the row is counted as dropped once the thread ends.
    let started = Instant::now();
    while counter.dropped() < 1 && started.elapsed() < Duration::from_secs(5) {
        std::thread::sleep(Duration::from_millis(20));
    }
    assert_eq!(counter.dropped(), 1);
    drop(lock);
    let text = fs::read_to_string(&log_path).unwrap();
    assert!(text.contains("1 messages dropped"), "{text}");
    assert!(!text.contains("try 2 of 3"), "{text}");
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn a_slow_write_is_followed_by_one_batch_for_the_backlog() {
    let dir = scratch("backlog");
    let path = dir.join("mining_sentry.db");
    let handle = StoreHandle::spawn(
        Store::open(&path).unwrap(),
        Logger::open(&dir.join("mining_sentry.log")),
    );
    let lock = lock_writes(&path);
    let locked_at = Instant::now();
    handle.send(StoreMsg::Second(second(at(8, 9, 0, 0))));
    handle.send(StoreMsg::Flush);
    std::thread::sleep(Duration::from_millis(200));
    // Queued while the first write waits for the disk for longer than a second.
    for s in 1..=4 {
        handle.send(StoreMsg::Second(second(at(8, 9, 0, s))));
    }
    std::thread::sleep(Duration::from_millis(1500).saturating_sub(locked_at.elapsed()));
    lock.execute_batch("COMMIT").unwrap();
    // Wait until the timer has written the backlog.
    let started = Instant::now();
    while count(&path, "seconds") < 5 {
        assert!(started.elapsed() < Duration::from_secs(4));
        std::thread::sleep(Duration::from_millis(20));
    }
    let counter = handle.clone();
    handle.flush_and_stop();
    assert_eq!(counter.writes(), 2);
    assert_eq!(counter.dropped(), 0);
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn messages_behind_stop_are_counted() {
    let dir = scratch("behind-stop");
    let path = dir.join("mining_sentry.db");
    let handle = StoreHandle::spawn(
        Store::open(&path).unwrap(),
        Logger::open(&dir.join("mining_sentry.log")),
    );
    handle.send(StoreMsg::Minute(minute(9, 9, 0, 1.0, None)));
    handle.send(StoreMsg::Stop);
    handle.send(StoreMsg::Minute(minute(9, 9, 1, 1.0, None)));
    let counter = handle.clone();
    handle.flush_and_stop();
    assert_eq!(counter.dropped(), 1);
    assert_eq!(count(&path, "minutes"), 1);
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn a_failing_trim_costs_only_the_trim() {
    let dir = scratch("trim-fails");
    let path = dir.join("mining_sentry.db");
    let log_path = dir.join("mining_sentry.log");
    let handle = StoreHandle::spawn(Store::open(&path).unwrap(), Logger::open(&log_path));
    rusqlite::Connection::open(&path)
        .unwrap()
        .execute_batch("DROP TABLE seconds")
        .unwrap();
    handle.send(StoreMsg::Minute(minute(10, 9, 0, 1.0, None)));
    handle.send(StoreMsg::Trim {
        retention_days: 30,
        now: at(10, 9, 0, 0),
    });
    handle.send(StoreMsg::Event {
        t: at(10, 9, 0, 0),
        kind: "info".to_string(),
        text: "kept".to_string(),
    });
    let counter = handle.clone();
    handle.flush_and_stop();
    assert_eq!(count(&path, "minutes"), 1);
    assert_eq!(count(&path, "events"), 1);
    assert_eq!(counter.dropped(), 1);
    let text = fs::read_to_string(&log_path).unwrap();
    assert!(text.contains("could not trim"), "{text}");
    let _ = fs::remove_dir_all(&dir);
}
