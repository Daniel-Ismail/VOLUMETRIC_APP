//! The SQLite store: schema, batched writes through the store thread, loaders and the trim.

use std::fs;
use std::path::PathBuf;
use std::time::{Duration, Instant};

use chrono::{NaiveDate, NaiveDateTime, TimeDelta};
use mining_sentry_core::flow::MinuteRow;
use mining_sentry_lib::logging::Logger;
use mining_sentry_lib::store::{
    RecordingRow, SecondRow, SensorSecondRow, Store, StoreHandle, StoreMsg,
};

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
        peak_mm: Some(120.0),
        mean_mm: Some(40.0),
        occ_pct: Some(55.0),
        load_mm3: None,
        warn: String::new(),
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
    assert_eq!(
        tables,
        [
            "events",
            "minutes",
            "recordings",
            "seconds",
            "sensor_seconds",
            "warnings"
        ]
    );

    // Opening again keeps the tables and their rows.
    drop(store);
    let mut store = Store::open(&path).unwrap();
    store
        .apply(&[StoreMsg::Minute {
            row: minute(1, 8, 0, 1.0, None),
            warn_s: 0,
        }])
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

    handle.send(StoreMsg::Minute {
        row: minute(2, 10, 1, 2.0, Some(3.0)),
        warn_s: 0,
    });
    handle.send(StoreMsg::Minute {
        row: minute(2, 10, 0, 1.0, None),
        warn_s: 0,
    });
    // The running minute is sent again: the later row replaces the earlier one.
    handle.send(StoreMsg::Minute {
        row: minute(2, 10, 2, 0.5, Some(0.75)),
        warn_s: 0,
    });
    handle.send(StoreMsg::Minute {
        row: minute(2, 10, 2, 3.0, Some(4.5)),
        warn_s: 0,
    });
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
                StoreMsg::Minute {
                    row: minute(1, 0, 0, 1.0, None),
                    warn_s: 0,
                },
                StoreMsg::Minute {
                    row: minute(1, 11, 0, 1.0, None),
                    warn_s: 0,
                },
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
    copy.send(StoreMsg::Minute {
        row: minute(3, 9, 0, 1.0, None),
        warn_s: 0,
    });
    handle.send(StoreMsg::Second(second(at(3, 9, 0, 0))));
    handle.flush(Duration::ZERO);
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

    handle.send(StoreMsg::Minute {
        row: minute(5, 9, 0, 1.0, None),
        warn_s: 0,
    });
    handle.send(StoreMsg::Second(second(at(5, 9, 0, 0))));
    // Flushes queued together are taken as one write, so each one waits for the error line of
    // the try before; the third failure drops both messages.
    for tries in 1..=3 {
        handle.flush(Duration::ZERO);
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
    handle.send(StoreMsg::Minute {
        row: minute(6, 9, 0, 1.0, None),
        warn_s: 0,
    });
    std::thread::sleep(Duration::from_millis(100));
    handle.send(StoreMsg::Minute {
        row: minute(6, 9, 1, 1.0, None),
        warn_s: 0,
    });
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
    handle.send(StoreMsg::Minute {
        row: minute(7, 9, 0, 1.0, None),
        warn_s: 0,
    });
    handle.flush(Duration::ZERO);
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
    handle.flush(Duration::ZERO);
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
    handle.send(StoreMsg::Minute {
        row: minute(9, 9, 0, 1.0, None),
        warn_s: 0,
    });
    handle.send(StoreMsg::Stop);
    handle.send(StoreMsg::Minute {
        row: minute(9, 9, 1, 1.0, None),
        warn_s: 0,
    });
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
    handle.send(StoreMsg::Minute {
        row: minute(10, 9, 0, 1.0, None),
        warn_s: 0,
    });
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

/// The columns of `table` as the database reports them.
fn table_columns(conn: &rusqlite::Connection, table: &str) -> Vec<String> {
    conn.prepare(&format!("PRAGMA table_info({table})"))
        .unwrap()
        .query_map([], |r| r.get(1))
        .unwrap()
        .map(Result::unwrap)
        .collect()
}

fn sensor_second(t: NaiveDateTime, sensor: u8) -> SensorSecondRow {
    SensorSecondRow {
        t_wall: t,
        sensor,
        vol_mm3: Some(1000.0 * f64::from(sensor)),
        peak_mm: Some(80.0),
        blocked: 2,
        rate_hz: 14.5,
    }
}

fn warning_begin(key: &str, began: NaiveDateTime) -> StoreMsg {
    StoreMsg::WarningBegin {
        key: key.to_string(),
        text: format!("{key} text"),
        began,
    }
}

/// Every warning as (key, text, began, ended), in the order they were written.
fn warnings(path: &std::path::Path) -> Vec<(String, String, String, Option<String>)> {
    rusqlite::Connection::open(path)
        .unwrap()
        .prepare("SELECT key, text, began, ended FROM warnings ORDER BY id")
        .unwrap()
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
        .unwrap()
        .map(Result::unwrap)
        .collect()
}

#[test]
fn an_old_database_gains_the_new_columns() {
    let dir = scratch("old-schema");
    let path = dir.join("mining_sentry.db");
    let conn = rusqlite::Connection::open(&path).unwrap();
    // The tables as the first version created them.
    conn.execute_batch(
        "
CREATE TABLE IF NOT EXISTS seconds(t TEXT PRIMARY KEY, flow_mm3s REAL, speed_mms REAL,
    vol_mm3 REAL, live INTEGER, centre_mm REAL, peak_mm REAL, mean_mm REAL, occ_pct REAL);
CREATE TABLE IF NOT EXISTS minutes(minute TEXT PRIMARY KEY, vol_m3 REAL, live_s REAL,
    mass_t REAL, speed_mms REAL, centre_mm REAL, wander_mm REAL);
CREATE TABLE IF NOT EXISTS recordings(id INTEGER PRIMARY KEY, started TEXT, stopped TEXT,
    title TEXT, path TEXT, frames INTEGER);
CREATE TABLE IF NOT EXISTS events(t TEXT, kind TEXT, text TEXT);
INSERT INTO seconds VALUES ('2026-03-01 08:00:00', 1.0, 1500.0, 2.0, 1, NULL, 3.0, 4.0, 5.0);
INSERT INTO minutes VALUES ('2026-03-01 08:00', 1.25, 42.5, NULL, 1500.0, -12.5, NULL);
",
    )
    .unwrap();
    drop(conn);

    // The second open finds the columns in place.
    for _ in 0..2 {
        let store = Store::open(&path).unwrap();
        let conn = rusqlite::Connection::open(&path).unwrap();
        let seconds = table_columns(&conn, "seconds");
        assert_eq!(seconds.len(), 11);
        assert_eq!(seconds[9..], ["load_mm3", "warn"]);
        let minutes = table_columns(&conn, "minutes");
        assert_eq!(minutes.len(), 8);
        assert_eq!(minutes[7], "warn_s");
        assert_eq!(
            table_columns(&conn, "sensor_seconds"),
            ["t", "sensor", "vol_mm3", "peak_mm", "blocked", "rate_hz"]
        );
        assert_eq!(
            table_columns(&conn, "warnings"),
            ["id", "key", "text", "began", "ended"]
        );

        let old: (String, f64, Option<f64>, Option<String>) = conn
            .query_row("SELECT t, vol_mm3, load_mm3, warn FROM seconds", [], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
            })
            .unwrap();
        assert_eq!(old, ("2026-03-01 08:00:00".to_string(), 2.0, None, None));
        let warn_s: Option<i64> = conn
            .query_row("SELECT warn_s FROM minutes", [], |r| r.get(0))
            .unwrap();
        assert_eq!(warn_s, None);
        assert_eq!(
            store.load_minutes(at(1, 0, 0, 0)).unwrap(),
            vec![minute(1, 8, 0, 1.25, None)]
        );
    }
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn sensor_seconds_warnings_and_events_persist() {
    let dir = scratch("new-messages");
    let path = dir.join("mining_sentry.db");
    let t = at(11, 9, 0, 0);
    let recording = |id| {
        StoreMsg::RecordingStart(RecordingRow {
            id,
            started: t,
            stopped: None,
            title: format!("Recording {id}"),
            path: format!("exports/recording_{id}.csv"),
            frames: 0,
        })
    };
    let mut store = Store::open(&path).unwrap();
    store
        .apply(&[
            StoreMsg::SensorSeconds((1..=3).map(|k| sensor_second(t, k)).collect()),
            // The same second again replaces the row.
            StoreMsg::SensorSeconds(vec![SensorSecondRow {
                vol_mm3: Some(7.5),
                ..sensor_second(t, 2)
            }]),
            warning_begin("wander", t),
            warning_begin("blocked", t),
            StoreMsg::Second(SecondRow {
                load_mm3: Some(2.5e6),
                warn: "wander".to_string(),
                ..second(t)
            }),
            StoreMsg::WarningEnd {
                key: "wander".to_string(),
                ended: at(11, 9, 0, 5),
            },
            StoreMsg::Event {
                t,
                kind: "tare".to_string(),
                text: "tare done".to_string(),
            },
            recording(1),
            recording(2),
            StoreMsg::RecordingDelete(1),
        ])
        .unwrap();

    let conn = rusqlite::Connection::open(&path).unwrap();
    let rows: Vec<(String, i64, f64, f64, i64, f64)> = conn
        .prepare(
            "SELECT t, sensor, vol_mm3, peak_mm, blocked, rate_hz FROM sensor_seconds
             ORDER BY sensor",
        )
        .unwrap()
        .query_map([], |r| {
            Ok((
                r.get(0)?,
                r.get(1)?,
                r.get(2)?,
                r.get(3)?,
                r.get(4)?,
                r.get(5)?,
            ))
        })
        .unwrap()
        .map(Result::unwrap)
        .collect();
    let key = "2026-03-11 09:00:00".to_string();
    assert_eq!(
        rows,
        vec![
            (key.clone(), 1, 1000.0, 80.0, 2, 14.5),
            (key.clone(), 2, 7.5, 80.0, 2, 14.5),
            (key.clone(), 3, 3000.0, 80.0, 2, 14.5),
        ]
    );
    let (load, warn): (Option<f64>, String) = conn
        .query_row("SELECT load_mm3, warn FROM seconds", [], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })
        .unwrap();
    assert_eq!(load, Some(2.5e6));
    assert_eq!(warn, "wander");
    // Only the warning that ended has an end.
    assert_eq!(
        warnings(&path),
        vec![
            (
                "wander".to_string(),
                "wander text".to_string(),
                key.clone(),
                Some("2026-03-11 09:00:05".to_string())
            ),
            ("blocked".to_string(), "blocked text".to_string(), key, None),
        ]
    );
    assert_eq!(count(&path, "events"), 1);
    let left = store.recordings().unwrap();
    assert_eq!(left.len(), 1);
    assert_eq!(left[0].id, 2);

    // A warning that begins again is a new row; its end leaves the first span alone.
    store
        .apply(&[
            warning_begin("wander", at(11, 9, 1, 0)),
            StoreMsg::WarningEnd {
                key: "wander".to_string(),
                ended: at(11, 9, 1, 9),
            },
        ])
        .unwrap();
    let ends: Vec<Option<String>> = warnings(&path).into_iter().map(|w| w.3).collect();
    assert_eq!(
        ends,
        [
            Some("2026-03-11 09:00:05".to_string()),
            None,
            Some("2026-03-11 09:01:09".to_string())
        ]
    );
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn open_closes_dangling_warnings() {
    let dir = scratch("dangling");
    let ended_after_open = |name: &str, rows: &[StoreMsg]| {
        let path = dir.join(name);
        Store::open(&path).unwrap().apply(rows).unwrap();
        drop(Store::open(&path).unwrap());
        warnings(&path)[0].3.clone()
    };
    let began = at(12, 9, 0, 0);
    // The last second written is the best known end.
    assert_eq!(
        ended_after_open(
            "with-seconds.db",
            &[
                warning_begin("wander", began),
                StoreMsg::Second(second(at(12, 9, 0, 29))),
                StoreMsg::Second(second(at(12, 9, 0, 30))),
            ]
        ),
        Some("2026-03-12 09:00:30".to_string())
    );
    // A second from before the warning is no end for it: the span is empty.
    assert_eq!(
        ended_after_open(
            "older-seconds.db",
            &[
                StoreMsg::Second(second(at(12, 8, 59, 59))),
                warning_begin("wander", began),
            ]
        ),
        Some("2026-03-12 09:00:00".to_string())
    );
    // So it is without any second.
    assert_eq!(
        ended_after_open("without-seconds.db", &[warning_begin("wander", began)]),
        Some("2026-03-12 09:00:00".to_string())
    );
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn sum_minutes_since_and_trim_cover_the_new_tables() {
    let dir = scratch("sum-trim");
    let path = dir.join("mining_sentry.db");
    let mut store = Store::open(&path).unwrap();
    let minute_msg = |m, vol, live_s, warn_s| StoreMsg::Minute {
        row: MinuteRow {
            live_s,
            ..minute(13, 10, m, vol, None)
        },
        warn_s,
    };
    let old = at(13, 10, 0, 0);
    let new = at(20, 10, 0, 0);
    let mut batch = vec![minute_msg(0, 1.0, 60.0, 7), minute_msg(1, 2.0, 30.0, 0)];
    for t in [old, new] {
        batch.push(StoreMsg::Second(second(t)));
        batch.push(StoreMsg::SensorSeconds(vec![
            sensor_second(t, 1),
            sensor_second(t, 2),
        ]));
        batch.push(warning_begin("wander", t));
        batch.push(StoreMsg::WarningEnd {
            key: "wander".to_string(),
            ended: t,
        });
    }
    batch.push(warning_begin("blocked", old));
    store.apply(&batch).unwrap();

    let sum = |h, m| store.sum_minutes_since(at(13, h, m, 0)).unwrap();
    assert_eq!(sum(10, 1), (2.0, 30.0));
    assert_eq!(sum(9, 0), (3.0, 90.0));
    assert_eq!(sum(11, 0), (0.0, 0.0));
    let warn_s: i64 = rusqlite::Connection::open(&path)
        .unwrap()
        .query_row(
            "SELECT warn_s FROM minutes WHERE minute = '2026-03-13 10:00'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(warn_s, 7);

    // One second, two sensor rows and one ended warning are older than a day.
    assert_eq!(store.trim(1, at(20, 12, 0, 0)).unwrap(), 4);
    assert_eq!(count(&path, "seconds"), 1);
    assert_eq!(count(&path, "sensor_seconds"), 2);
    assert_eq!(count(&path, "minutes"), 2);
    let left: Vec<(String, String, Option<String>)> = warnings(&path)
        .into_iter()
        .map(|w| (w.0, w.2, w.3))
        .collect();
    let new = "2026-03-20 10:00:00".to_string();
    assert_eq!(
        left,
        vec![
            ("wander".to_string(), new.clone(), Some(new)),
            (
                "blocked".to_string(),
                "2026-03-13 10:00:00".to_string(),
                None
            ),
        ]
    );
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn sum_since_starts_inside_the_minute() {
    let dir = scratch("sum-since");
    let mut store = Store::open(&dir.join("mining_sentry.db")).unwrap();
    let minute_msg = |m, vol| StoreMsg::Minute {
        row: MinuteRow {
            live_s: 60.0,
            ..minute(13, 10, m, vol, None)
        },
        warn_s: 0,
    };
    let second_msg = |m, s, vol_mm3, live| {
        StoreMsg::Second(SecondRow {
            vol_mm3,
            live,
            ..second(at(13, 10, m, s))
        })
    };
    store
        .apply(&[
            minute_msg(0, 5.0),
            minute_msg(1, 2.0),
            minute_msg(2, 1.0),
            second_msg(0, 29, 4e9, true),
            second_msg(0, 30, 0.25e9, true),
            second_msg(0, 31, 0.0, false),
            second_msg(0, 59, 0.5e9, true),
            second_msg(1, 0, 9e9, true),
        ])
        .unwrap();
    let sum = |h, m, s| store.sum_since(at(13, h, m, s)).unwrap();
    // The seconds from 10:00:30 on, then the whole minutes 10:01 and 10:02.
    assert_eq!(sum(10, 0, 30), (3.75, 122.0));
    assert_eq!(sum(10, 0, 0), (7.75, 123.0));
    // Seconds of the minute are there, but none from the start on.
    assert_eq!(sum(10, 1, 30), (1.0, 60.0));
    // No seconds left of the minute: the whole minute counts.
    assert_eq!(sum(10, 2, 30), (1.0, 60.0));
    assert_eq!(sum(9, 59, 10), (8.0, 180.0));
    assert_eq!(sum(11, 0, 0), (0.0, 0.0));
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn sum_since_counts_the_minutes_without_a_row_from_their_seconds() {
    let dir = scratch("sum-running");
    let mut store = Store::open(&dir.join("mining_sentry.db")).unwrap();
    let second_msg = |m, s, vol_mm3| {
        StoreMsg::Second(SecondRow {
            vol_mm3,
            ..second(at(13, 10, m, s))
        })
    };
    let seconds = [
        second_msg(0, 10, 16e9),
        second_msg(0, 30, 0.25e9),
        second_msg(0, 50, 0.5e9),
        second_msg(1, 5, 1e9),
        second_msg(1, 10, 2e9),
        second_msg(2, 0, 4e9),
    ];
    store.apply(&seconds).unwrap();
    // The volume in whole mm³ and the counted seconds.
    let sum = |store: &Store, h, m, s| {
        let (m3, live_s) = store.sum_since(at(13, h, m, s)).unwrap();
        ((m3 * 1e9).round(), live_s)
    };
    // No minute is stored yet: every second from the start on.
    assert_eq!(sum(&store, 10, 0, 30), (7.75e9, 5.0));
    let row = MinuteRow {
        live_s: 60.0,
        ..minute(13, 10, 0, 100.0, None)
    };
    store.apply(&[StoreMsg::Minute { row, warn_s: 0 }]).unwrap();
    // The row of 10:00 is not counted beside its seconds.
    assert_eq!(sum(&store, 10, 0, 30), (7.75e9, 5.0));
    assert_eq!(sum(&store, 10, 1, 10), (6e9, 2.0));
    // From before 10:00: its row, then the seconds of the minutes after it.
    assert_eq!(sum(&store, 9, 59, 0), (107e9, 63.0));
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn a_flush_waits_for_queued_rows() {
    let dir = scratch("flush");
    let path = dir.join("mining_sentry.db");
    let log = Logger::open(&dir.join("test.log"));
    let limit = Duration::from_secs(2);
    let handle = StoreHandle::spawn(Store::open(&path).unwrap(), log);
    for s in 0..50 {
        handle.send(StoreMsg::Second(second(at(13, 10, 0, s))));
    }
    assert!(handle.flush(limit));
    assert_eq!(count(&path, "seconds"), 50);

    // A write that cannot be made is no answer; the rows follow with the next one.
    let lock = lock_writes(&path);
    handle.send(StoreMsg::Second(second(at(13, 10, 0, 50))));
    assert!(!handle.flush(Duration::from_millis(100)));
    drop(lock);
    assert!(handle.flush(Duration::from_secs(5)));
    assert_eq!(count(&path, "seconds"), 51);

    let ended = handle.clone();
    handle.flush_and_stop();
    assert!(!ended.flush(limit), "the thread is gone");
    assert!(StoreHandle::disabled().flush(limit));
    let _ = fs::remove_dir_all(&dir);
}

/// A second and two sensors every hour for `days` days before `now`, each with a warning that
/// has ended, and nothing on the fifth day.
fn hourly(days: i64, now: NaiveDateTime) -> Vec<StoreMsg> {
    (1..=days * 24)
        .filter(|h| !(96..120).contains(h))
        .map(|h| now - TimeDelta::hours(h))
        .flat_map(|t| {
            [
                StoreMsg::Second(second(t)),
                StoreMsg::SensorSeconds(vec![sensor_second(t, 1), sensor_second(t, 2)]),
                warning_begin("wander", t),
                StoreMsg::WarningEnd {
                    key: "wander".to_string(),
                    ended: t,
                },
            ]
        })
        .collect()
}

#[test]
fn a_long_trim_ends_as_one_delete_would() {
    let dir = scratch("trim-long");
    let now = at(31, 12, 0, 0);
    let tables = ["seconds", "sensor_seconds", "warnings"];
    let [trimmed, plain] = ["trimmed.db", "plain.db"].map(|name| {
        let path = dir.join(name);
        Store::open(&path).unwrap().apply(&hourly(20, now)).unwrap();
        path
    });
    let deleted = Store::open(&trimmed).unwrap().trim(3, now).unwrap();
    let conn = rusqlite::Connection::open(&plain).unwrap();
    let cutoff = "2026-03-28 12:00:00";
    let expected = conn
        .execute("DELETE FROM seconds WHERE t < ?1", [cutoff])
        .unwrap()
        + conn
            .execute("DELETE FROM sensor_seconds WHERE t < ?1", [cutoff])
            .unwrap()
        + conn
            .execute("DELETE FROM warnings WHERE began < ?1", [cutoff])
            .unwrap();
    assert_eq!(deleted, expected);
    // Twenty days without the fifth and the three that stay, four rows an hour.
    assert_eq!(deleted, 16 * 24 * 4);
    let times = |path: &std::path::Path, table: &str| -> Vec<String> {
        let time = if table == "warnings" { "began" } else { "t" };
        rusqlite::Connection::open(path)
            .unwrap()
            .prepare(&format!("SELECT {time} FROM {table} ORDER BY 1"))
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<rusqlite::Result<_>>()
            .unwrap()
    };
    for table in tables {
        assert_eq!(times(&trimmed, table), times(&plain, table), "{table}");
    }
    // Nothing is left to do.
    assert_eq!(Store::open(&trimmed).unwrap().trim(3, now).unwrap(), 0);
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn a_long_trim_takes_a_day_at_a_time() {
    let dir = scratch("trim-days");
    let path = dir.join("mining_sentry.db");
    let now = at(31, 12, 0, 0);
    let mut store = Store::open(&path).unwrap();
    store.apply(&hourly(20, now)).unwrap();
    // The delete of one row fails and takes its transaction with it: the rows around it that
    // stay show how much one transaction covers.
    let conn = rusqlite::Connection::open(&path).unwrap();
    conn.execute_batch(
        "CREATE TRIGGER stop BEFORE DELETE ON seconds WHEN old.t = '2026-03-20 12:00:00'
         BEGIN SELECT RAISE(ABORT, 'stop'); END;",
    )
    .unwrap();
    assert!(store.trim(3, now).is_err());
    for table in ["seconds", "sensor_seconds"] {
        let first: String = conn
            .query_row(&format!("SELECT MIN(t) FROM {table}"), [], |r| r.get(0))
            .unwrap();
        // At most a day before the row, and the days before that are gone.
        assert!(
            ("2026-03-19 13:00:00".to_string()..="2026-03-20 12:00:00".to_string())
                .contains(&first),
            "{table}: {first}"
        );
    }
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn an_imported_minute_never_replaces_a_stored_one() {
    let dir = scratch("import");
    let mut store = Store::open(&dir.join("test.db")).unwrap();
    let own = minute(10, 10, 0, 1.5, None);
    let theirs = minute(10, 10, 1, 2.5, Some(4.0));
    store
        .apply(&[StoreMsg::Minute {
            row: own.clone(),
            warn_s: 3,
        }])
        .unwrap();
    store
        .import_minutes(&[minute(10, 10, 0, 9.0, None), theirs.clone()])
        .unwrap();
    let rows = store.load_minutes(at(1, 0, 0, 0)).unwrap();
    assert_eq!(rows, [own, theirs]);
}

#[test]
fn an_import_behind_the_end_of_the_thread_is_refused() {
    let dir = scratch("import-ended");
    let log = Logger::open(&dir.join("test.log"));
    let store = StoreHandle::spawn(Store::open(&dir.join("test.db")).unwrap(), log);
    store.clone().flush_and_stop();
    assert_eq!(
        store.import_minutes(vec![minute(10, 10, 0, 1.0, None)]),
        Err("the database is closed".to_string())
    );
}
