//! The SQLite store `data/mining_sentry.db`: the schema, the loaders, the retention trim and the
//! thread that writes the engine's figures in batches.
//!
//! The database runs in WAL mode with `synchronous=NORMAL`, and every batch is one transaction,
//! so a power cut loses at most the last batch and never leaves a half-written one. Times are
//! stored as local wall-clock text that sorts in time order: `%Y-%m-%d %H:%M` for minutes,
//! `%Y-%m-%d %H:%M:%S` for everything else. `Option::None` is stored as NULL.

use std::fs;
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use chrono::{NaiveDateTime, TimeDelta};
use crossbeam_channel::{Receiver, RecvTimeoutError, Sender};
use mining_sentry_core::flow::MinuteRow;
use rusqlite::types::Type;
use rusqlite::{Connection, OptionalExtension, Transaction, params};

use crate::logging::Logger;

/// Text layout of `minutes.minute`.
pub const MINUTE_FORMAT: &str = "%Y-%m-%d %H:%M";
/// Text layout of every other time: `seconds.t`, `sensor_seconds.t`, `events.t`,
/// `warnings.began` and `ended`, `recordings.started` and `stopped`.
pub const TIME_FORMAT: &str = "%Y-%m-%d %H:%M:%S";
/// The store thread writes its collected messages at most this often, unless asked to flush.
pub const APPLY_INTERVAL: Duration = Duration::from_secs(1);
/// After this many failed transactions in a row the pending batch is dropped.
pub const MAX_FAILURES: u32 = 3;
/// `flush_and_stop` waits this long for the thread to finish.
pub const STOP_TIMEOUT: Duration = Duration::from_secs(2);
/// How long a write waits for a reader in another connection.
pub const BUSY_TIMEOUT: Duration = Duration::from_secs(2);
/// Bounds of the retention of the seconds and the ended warnings (days).
pub const RETENTION_DAYS_MIN: u32 = 1;
pub const RETENTION_DAYS_MAX: u32 = 365;

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS seconds(t TEXT PRIMARY KEY, flow_mm3s REAL, speed_mms REAL,
    vol_mm3 REAL, live INTEGER, centre_mm REAL, peak_mm REAL, mean_mm REAL, occ_pct REAL);
CREATE TABLE IF NOT EXISTS minutes(minute TEXT PRIMARY KEY, vol_m3 REAL, live_s REAL,
    mass_t REAL, speed_mms REAL, centre_mm REAL, wander_mm REAL);
CREATE TABLE IF NOT EXISTS recordings(id INTEGER PRIMARY KEY, started TEXT, stopped TEXT,
    title TEXT, path TEXT, frames INTEGER);
CREATE TABLE IF NOT EXISTS events(t TEXT, kind TEXT, text TEXT);
CREATE TABLE IF NOT EXISTS sensor_seconds(t TEXT, sensor INTEGER, vol_mm3 REAL, peak_mm REAL,
    blocked INTEGER, rate_hz REAL, PRIMARY KEY(t, sensor));
CREATE TABLE IF NOT EXISTS warnings(id INTEGER PRIMARY KEY, key TEXT, text TEXT, began TEXT,
    ended TEXT);
CREATE INDEX IF NOT EXISTS warnings_began ON warnings(began);
CREATE INDEX IF NOT EXISTS events_t ON events(t);
";

/// Columns that came after the first version of their table: (table, column, type).
const ADDED_COLUMNS: [(&str, &str, &str); 3] = [
    ("seconds", "load_mm3", "REAL"),
    ("seconds", "warn", "TEXT"),
    ("minutes", "warn_s", "INTEGER"),
];

/// Ends the warnings a crash left open: at the last second written, never before they began.
const CLOSE_WARNINGS: &str = "UPDATE warnings
    SET ended = CASE WHEN (SELECT MAX(t) FROM seconds) > began
        THEN (SELECT MAX(t) FROM seconds) ELSE began END
    WHERE ended IS NULL";

/// The figures of one second.
#[derive(Debug, Clone, PartialEq)]
pub struct SecondRow {
    /// Local wall time of the second.
    pub t_wall: NaiveDateTime,
    /// Volume flow (mm³/s).
    pub flow_mm3s: f64,
    /// Belt speed used (mm/s).
    pub speed_mms: f64,
    /// Volume counted in the second (mm³).
    pub vol_mm3: f64,
    /// Material was counted in the second.
    pub live: bool,
    /// Load-centre offset (mm), None when no load was seen.
    pub centre_mm: Option<f64>,
    /// Highest load height (mm); None, as the next two, when the second had no picture.
    pub peak_mm: Option<f64>,
    /// Mean load height (mm).
    pub mean_mm: Option<f64>,
    /// Share of the belt covered by load (%).
    pub occ_pct: Option<f64>,
    /// Volume lying on the belt under the sensors (mm³), None when not known.
    pub load_mm3: Option<f64>,
    /// The warnings standing in the second, empty for none.
    pub warn: String,
}

/// The figures of one sensor in one second.
#[derive(Debug, Clone, PartialEq)]
pub struct SensorSecondRow {
    /// Local wall time of the second.
    pub t_wall: NaiveDateTime,
    /// Number of the sensor as the operator sees it: S1 is 1.
    pub sensor: u8,
    /// Volume lying on the belt under the sensor (mm³), None when the second had no picture.
    pub vol_mm3: Option<f64>,
    /// Highest load height the sensor sees (mm), None as the volume.
    pub peak_mm: Option<f64>,
    /// Blocked zones.
    pub blocked: u32,
    /// Frame rate (Hz).
    pub rate_hz: f64,
}

/// One recording: a CSV file of frames written to `exports/`.
#[derive(Debug, Clone, PartialEq)]
pub struct RecordingRow {
    /// Allocated by the caller, see [`Store::next_recording_id`].
    pub id: i64,
    pub started: NaiveDateTime,
    /// None while the recording runs (or when the app stopped before it ended).
    pub stopped: Option<NaiveDateTime>,
    pub title: String,
    pub path: String,
    pub frames: u64,
}

/// Where the store thread tells how an import went.
type ImportAnswer = Sender<Result<(), String>>;

/// A message to the store thread.
#[derive(Debug, Clone)]
pub enum StoreMsg {
    /// Insert (or replace) the row of a second.
    Second(SecondRow),
    /// Insert (or replace) the rows of the sensors in a second.
    SensorSeconds(Vec<SensorSecondRow>),
    /// Insert (or replace) the row of a finished minute.
    /// `warn_s` counts the seconds of the minute with a warning.
    Minute { row: MinuteRow, warn_s: u32 },
    /// Insert minutes counted elsewhere in a transaction of their own, at once and in one try,
    /// and answer how that went. See [`StoreHandle::import_minutes`].
    ImportMinutes(Vec<MinuteRow>, ImportAnswer),
    /// Append an event.
    Event {
        t: NaiveDateTime,
        kind: String,
        text: String,
    },
    /// Open the span of a warning.
    WarningBegin {
        key: String,
        text: String,
        began: NaiveDateTime,
    },
    /// End the open span of the warning `key`.
    WarningEnd { key: String, ended: NaiveDateTime },
    /// Insert (or replace) a recording that has just started.
    RecordingStart(RecordingRow),
    /// Set the end time and frame count of a recording.
    RecordingStop {
        id: i64,
        stopped: NaiveDateTime,
        frames: u64,
    },
    /// Delete the row of a recording; its files stay.
    RecordingDelete(i64),
    /// Delete the seconds and the ended warnings older than the retention.
    Trim {
        retention_days: u32,
        now: NaiveDateTime,
    },
    /// Write what is pending now and answer once everything queued before is committed; a
    /// failed write drops the sender without an answer. See [`StoreHandle::flush`].
    Flush(Sender<()>),
    /// Write what is pending and end the thread.
    Stop,
}

impl StoreMsg {
    /// Flush and Stop are instructions to the thread, not data.
    fn is_data(&self) -> bool {
        !matches!(self, StoreMsg::Flush(_) | StoreMsg::Stop)
    }
}

/// One open database.
pub struct Store {
    conn: Connection,
    journal_mode: String,
}

/// What a batch did beyond its rows.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ApplyOutcome {
    /// Ids of `RecordingStop` messages that matched no recording.
    pub unknown_recordings: Vec<i64>,
}

impl std::fmt::Debug for Store {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Store")
            .field("path", &self.conn.path())
            .finish()
    }
}

fn io_err(e: std::io::Error) -> rusqlite::Error {
    rusqlite::Error::ToSqlConversionFailure(Box::new(e))
}

/// Reads column `idx` as a time in `format`.
fn time_column(
    row: &rusqlite::Row<'_>,
    idx: usize,
    format: &str,
) -> rusqlite::Result<NaiveDateTime> {
    let text: String = row.get(idx)?;
    parse_time(&text, idx, format)
}

fn parse_time(text: &str, idx: usize, format: &str) -> rusqlite::Result<NaiveDateTime> {
    NaiveDateTime::parse_from_str(text, format)
        .map_err(|e| rusqlite::Error::FromSqlConversionFailure(idx, Type::Text, Box::new(e)))
}

fn clamp_frames(frames: u64) -> i64 {
    i64::try_from(frames).unwrap_or(i64::MAX)
}

/// Adds the columns a database of the first version lacks; does nothing when they exist.
fn ensure_columns(conn: &Connection) -> rusqlite::Result<()> {
    for (table, column, kind) in ADDED_COLUMNS {
        let present = conn
            .prepare(&format!("PRAGMA table_info({table})"))?
            .query_map([], |r| r.get::<_, String>("name"))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        if !present.iter().any(|name| name == column) {
            conn.execute_batch(&format!("ALTER TABLE {table} ADD COLUMN {column} {kind}"))?;
        }
    }
    Ok(())
}

/// The time before which a trim deletes: `now - retention_days` (days clamped to 1..=365).
fn trim_cutoff(retention_days: u32, now: NaiveDateTime) -> NaiveDateTime {
    let days = retention_days.clamp(RETENTION_DAYS_MIN, RETENTION_DAYS_MAX);
    now - TimeDelta::days(i64::from(days))
}

/// Deletes what is older than `cutoff` from `seconds`, `sensor_seconds` and the ended
/// `warnings`.
fn trim_old_rows(tx: &Transaction<'_>, cutoff: &str) -> rusqlite::Result<usize> {
    let mut deleted = 0;
    for sql in [
        "DELETE FROM seconds WHERE t < ?1",
        "DELETE FROM sensor_seconds WHERE t < ?1",
        "DELETE FROM warnings WHERE began < ?1 AND ended IS NOT NULL",
    ] {
        deleted += tx.execute(sql, params![cutoff])?;
    }
    Ok(deleted)
}

/// The oldest time among the rows that [`trim_old_rows`] deletes from.
fn oldest_row(tx: &Transaction<'_>) -> rusqlite::Result<Option<String>> {
    tx.query_row(
        "SELECT MIN(t) FROM (SELECT MIN(t) AS t FROM seconds
         UNION ALL SELECT MIN(t) FROM sensor_seconds
         UNION ALL SELECT MIN(began) FROM warnings WHERE ended IS NOT NULL)",
        [],
        |r| r.get(0),
    )
}

impl Store {
    /// Opens (or creates) the database at `path`, creating its folder when missing, in WAL mode
    /// with `synchronous=NORMAL` and a 2 s busy timeout, creates any missing table, column and
    /// index, and ends the warnings that were left open.
    pub fn open(path: &Path) -> rusqlite::Result<Store> {
        if let Some(parent) = path.parent()
            && !parent.as_os_str().is_empty()
        {
            fs::create_dir_all(parent).map_err(io_err)?;
        }
        let conn = Connection::open(path)?;
        conn.busy_timeout(BUSY_TIMEOUT)?;
        let journal_mode = conn
            .pragma_update_and_check(None, "journal_mode", "WAL", |r| r.get::<_, String>(0))?
            .to_ascii_lowercase();
        conn.pragma_update(None, "synchronous", "NORMAL")?;
        conn.execute_batch(SCHEMA)?;
        ensure_columns(&conn)?;
        conn.execute(CLOSE_WARNINGS, [])?;
        Ok(Store { conn, journal_mode })
    }

    /// The journal mode the database granted at open: `wal`, unless the file system refused it
    /// (the caller then logs a warning).
    pub fn journal_mode(&self) -> &str {
        &self.journal_mode
    }

    /// The `synchronous` setting of the store's connection (1 is NORMAL).
    pub fn synchronous(&self) -> rusqlite::Result<i64> {
        self.conn.query_row("PRAGMA synchronous", [], |r| r.get(0))
    }

    /// The minutes from `since` (inclusive) on, ascending.
    pub fn load_minutes(&self, since: NaiveDateTime) -> rusqlite::Result<Vec<MinuteRow>> {
        let mut stmt = self.conn.prepare(
            "SELECT minute, vol_m3, live_s, mass_t, speed_mms, centre_mm, wander_mm
             FROM minutes WHERE minute >= ?1 ORDER BY minute",
        )?;
        let rows = stmt.query_map(params![since.format(MINUTE_FORMAT).to_string()], |r| {
            Ok(MinuteRow {
                minute: time_column(r, 0, MINUTE_FORMAT)?,
                vol_m3: r.get(1)?,
                live_s: r.get(2)?,
                mass_t: r.get(3)?,
                speed_mms: r.get(4)?,
                centre_mm: r.get(5)?,
                wander_mm: r.get(6)?,
            })
        })?;
        rows.collect()
    }

    /// Volume (m³) and counted seconds of the minutes from `since` (inclusive) on; zeros when
    /// there are none.
    pub fn sum_minutes_since(&self, since: NaiveDateTime) -> rusqlite::Result<(f64, f64)> {
        self.conn.query_row(
            "SELECT COALESCE(SUM(vol_m3), 0.0), COALESCE(SUM(live_s), 0.0)
             FROM minutes WHERE minute >= ?1",
            params![since.format(MINUTE_FORMAT).to_string()],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
    }

    /// Volume (m³) and counted seconds from `since` on, each minute from one table only: the
    /// minute of `since` from its seconds, a later one from its stored row, and the minutes
    /// after the last stored row (the running one) from their seconds. Once the retention has
    /// taken the seconds of the minute of `since`, its stored row counts whole.
    pub fn sum_since(&self, since: NaiveDateTime) -> rusqlite::Result<(f64, f64)> {
        let minute = since.format(MINUTE_FORMAT).to_string();
        let (secs_mm3, secs_live): (f64, i64) = self.conn.query_row(
            "SELECT COALESCE(SUM(vol_mm3), 0.0), COALESCE(SUM(live), 0)
             FROM seconds WHERE t >= ?2 AND (substr(t, 1, 16) = ?1
                 OR substr(t, 1, 16) > (SELECT COALESCE(MAX(minute), '') FROM minutes))",
            params![minute, since.format(TIME_FORMAT).to_string()],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        let (rows_m3, rows_live): (f64, f64) = self.conn.query_row(
            "SELECT COALESCE(SUM(vol_m3), 0.0), COALESCE(SUM(live_s), 0.0)
             FROM minutes WHERE minute > ?1 OR (minute = ?1 AND NOT EXISTS
                 (SELECT 1 FROM seconds WHERE t >= ?1 || ':00' AND t <= ?1 || ':59'))",
            params![minute],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        Ok((rows_m3 + secs_mm3 * 1e-9, rows_live + secs_live as f64))
    }

    /// What storing `rows`, minutes that have no stored row yet, adds to
    /// [`Store::sum_since`] of `since`: the volume (m³) and the counted seconds of the later
    /// minutes, and of the minute of `since` when it has no seconds; less the seconds after the
    /// last stored row that `rows` reach past, as these count no longer.
    pub fn sum_change(
        &self,
        since: NaiveDateTime,
        rows: &[MinuteRow],
    ) -> rusqlite::Result<(f64, f64)> {
        let Some(newest) = rows.iter().map(|r| r.minute).max() else {
            return Ok((0.0, 0.0));
        };
        let text = |t: NaiveDateTime| t.format(MINUTE_FORMAT).to_string();
        let minute = text(since);
        let has_seconds: bool = self.conn.query_row(
            "SELECT EXISTS (SELECT 1 FROM seconds WHERE t >= ?1 || ':00' AND t <= ?1 || ':59')",
            params![minute],
            |r| r.get(0),
        )?;
        let (secs_mm3, secs_live): (f64, i64) = self.conn.query_row(
            "SELECT COALESCE(SUM(vol_mm3), 0.0), COALESCE(SUM(live), 0)
             FROM seconds WHERE t >= ?2 AND substr(t, 1, 16) <> ?1 AND substr(t, 1, 16) <= ?3
                 AND substr(t, 1, 16) > (SELECT COALESCE(MAX(minute), '') FROM minutes)",
            params![minute, since.format(TIME_FORMAT).to_string(), text(newest)],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        let mut change = (-secs_mm3 * 1e-9, -(secs_live as f64));
        for row in rows {
            let at = text(row.minute);
            if at > minute || (at == minute && !has_seconds) {
                change.0 += row.vol_m3;
                change.1 += row.live_s;
            }
        }
        Ok(change)
    }

    /// Every recording, ascending by id.
    pub fn recordings(&self) -> rusqlite::Result<Vec<RecordingRow>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, started, stopped, title, path, frames FROM recordings ORDER BY id",
        )?;
        let rows = stmt.query_map([], |r| {
            let stopped: Option<String> = r.get(2)?;
            let frames: i64 = r.get(5)?;
            Ok(RecordingRow {
                id: r.get(0)?,
                started: time_column(r, 1, TIME_FORMAT)?,
                stopped: stopped
                    .map(|s| parse_time(&s, 2, TIME_FORMAT))
                    .transpose()?,
                title: r.get(3)?,
                path: r.get(4)?,
                frames: u64::try_from(frames).unwrap_or(0),
            })
        })?;
        rows.collect()
    }

    /// The id for the next recording: the largest id plus one (1 for an empty table).
    pub fn next_recording_id(&self) -> rusqlite::Result<i64> {
        let max: Option<i64> = self
            .conn
            .query_row("SELECT MAX(id) FROM recordings", [], |r| r.get(0))
            .optional()?
            .flatten();
        Ok(max.unwrap_or(0) + 1)
    }

    /// Writes `batch` in one transaction: seconds, sensor seconds, minutes and recording starts
    /// with `INSERT OR REPLACE`, events and warning begins appended, warning ends and recording
    /// stops as updates, recording deletes and trims as deletes.
    /// Imported minutes, Flush and Stop are ignored. On an error nothing of the batch is written. The outcome
    /// names the recording stops that matched no recording.
    pub fn apply(&mut self, batch: &[StoreMsg]) -> rusqlite::Result<ApplyOutcome> {
        let mut outcome = ApplyOutcome::default();
        let tx = self.conn.transaction()?;
        for msg in batch {
            match msg {
                StoreMsg::Second(s) => {
                    tx.execute(
                        "INSERT OR REPLACE INTO seconds(t, flow_mm3s, speed_mms, vol_mm3, live,
                         centre_mm, peak_mm, mean_mm, occ_pct, load_mm3, warn)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
                        params![
                            s.t_wall.format(TIME_FORMAT).to_string(),
                            s.flow_mm3s,
                            s.speed_mms,
                            s.vol_mm3,
                            s.live,
                            s.centre_mm,
                            s.peak_mm,
                            s.mean_mm,
                            s.occ_pct,
                            s.load_mm3,
                            s.warn,
                        ],
                    )?;
                }
                StoreMsg::SensorSeconds(rows) => {
                    for s in rows {
                        tx.execute(
                            "INSERT OR REPLACE INTO sensor_seconds(t, sensor, vol_mm3, peak_mm,
                             blocked, rate_hz) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                            params![
                                s.t_wall.format(TIME_FORMAT).to_string(),
                                s.sensor,
                                s.vol_mm3,
                                s.peak_mm,
                                s.blocked,
                                s.rate_hz,
                            ],
                        )?;
                    }
                }
                StoreMsg::Minute { row: m, warn_s } => {
                    tx.execute(
                        "INSERT OR REPLACE INTO minutes(minute, vol_m3, live_s, mass_t, speed_mms,
                         centre_mm, wander_mm, warn_s)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                        params![
                            m.minute.format(MINUTE_FORMAT).to_string(),
                            m.vol_m3,
                            m.live_s,
                            m.mass_t,
                            m.speed_mms,
                            m.centre_mm,
                            m.wander_mm,
                            warn_s,
                        ],
                    )?;
                }
                StoreMsg::Event { t, kind, text } => {
                    tx.execute(
                        "INSERT INTO events(t, kind, text) VALUES (?1, ?2, ?3)",
                        params![t.format(TIME_FORMAT).to_string(), kind, text],
                    )?;
                }
                StoreMsg::WarningBegin { key, text, began } => {
                    tx.execute(
                        "INSERT INTO warnings(key, text, began) VALUES (?1, ?2, ?3)",
                        params![key, text, began.format(TIME_FORMAT).to_string()],
                    )?;
                }
                StoreMsg::WarningEnd { key, ended } => {
                    tx.execute(
                        "UPDATE warnings SET ended = ?2 WHERE key = ?1 AND ended IS NULL",
                        params![key, ended.format(TIME_FORMAT).to_string()],
                    )?;
                }
                StoreMsg::RecordingStart(r) => {
                    tx.execute(
                        "INSERT OR REPLACE INTO recordings(id, started, stopped, title, path, frames)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                        params![
                            r.id,
                            r.started.format(TIME_FORMAT).to_string(),
                            r.stopped.map(|s| s.format(TIME_FORMAT).to_string()),
                            r.title,
                            r.path,
                            clamp_frames(r.frames),
                        ],
                    )?;
                }
                StoreMsg::RecordingStop {
                    id,
                    stopped,
                    frames,
                } => {
                    let n = tx.execute(
                        "UPDATE recordings SET stopped = ?2, frames = ?3 WHERE id = ?1",
                        params![
                            id,
                            stopped.format(TIME_FORMAT).to_string(),
                            clamp_frames(*frames)
                        ],
                    )?;
                    if n == 0 {
                        outcome.unknown_recordings.push(*id);
                    }
                }
                StoreMsg::RecordingDelete(id) => {
                    tx.execute("DELETE FROM recordings WHERE id = ?1", params![id])?;
                }
                StoreMsg::Trim {
                    retention_days,
                    now,
                } => {
                    let cutoff = trim_cutoff(*retention_days, *now);
                    trim_old_rows(&tx, &cutoff.format(TIME_FORMAT).to_string())?;
                }
                StoreMsg::ImportMinutes(..) | StoreMsg::Flush(_) | StoreMsg::Stop => {}
            }
        }
        tx.commit()?;
        Ok(outcome)
    }

    /// Inserts minutes counted elsewhere, whose seconds with a warning are not known, in one
    /// transaction; a minute already stored stays as it is.
    pub fn import_minutes(&mut self, rows: &[MinuteRow]) -> rusqlite::Result<()> {
        let tx = self.conn.transaction()?;
        {
            let mut insert = tx.prepare(
                "INSERT OR IGNORE INTO minutes(minute, vol_m3, live_s, mass_t, speed_mms,
                 centre_mm, wander_mm) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            )?;
            for m in rows {
                insert.execute(params![
                    m.minute.format(MINUTE_FORMAT).to_string(),
                    m.vol_m3,
                    m.live_s,
                    m.mass_t,
                    m.speed_mms,
                    m.centre_mm,
                    m.wander_mm,
                ])?;
            }
        }
        tx.commit()
    }

    /// Deletes the seconds, sensor seconds and ended warnings older than `retention_days`
    /// (clamped to 1..=365) before `now`; open warnings, minutes, events and recordings are
    /// kept. A day of rows goes in a transaction of its own: the write-ahead log grows by what a
    /// transaction changes, and months of seconds are gigabytes. When a day fails, the days
    /// before it stay deleted. Returns the number of rows deleted.
    pub fn trim(&mut self, retention_days: u32, now: NaiveDateTime) -> rusqlite::Result<usize> {
        let cutoff = trim_cutoff(retention_days, now);
        let end = cutoff.format(TIME_FORMAT).to_string();
        let mut deleted = 0;
        loop {
            let tx = self.conn.transaction()?;
            let Some(oldest) = oldest_row(&tx)?.filter(|t| *t < end) else {
                return Ok(deleted);
            };
            // A time that cannot be read is no start of a day: all goes at once.
            let day_end = parse_time(&oldest, 0, TIME_FORMAT)
                .map_or(cutoff, |t| cutoff.min(t + TimeDelta::days(1)));
            deleted += trim_old_rows(&tx, &day_end.format(TIME_FORMAT).to_string())?;
            tx.commit()?;
        }
    }
}

/// The way to the store thread; clones share the thread and its counter. A disabled handle
/// (DEMO and REPLAY) drops every message.
#[derive(Clone)]
pub struct StoreHandle {
    tx: Option<Sender<StoreMsg>>,
    dropped: Arc<AtomicU64>,
    writes: Arc<AtomicU64>,
    thread: Arc<Mutex<Option<JoinHandle<()>>>>,
    log: Option<Logger>,
}

impl std::fmt::Debug for StoreHandle {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("StoreHandle")
            .field("enabled", &self.tx.is_some())
            .field("dropped", &self.dropped())
            .finish()
    }
}

impl StoreHandle {
    /// Starts the store thread. It collects messages and writes them once a second, at once on
    /// `Flush`, and a last time on `Stop` (or when every handle is gone). A failed write is
    /// logged and tried again with the next batch; after three failures in a row the pending
    /// messages are dropped and counted in [`StoreHandle::dropped`]. Each write first takes
    /// everything already queued, so a slow disk is caught up in one transaction; trims run in
    /// their own transactions after it. Messages behind a `Stop`, and those of a failed last
    /// write, are counted as dropped.
    pub fn spawn(store: Store, log: Logger) -> StoreHandle {
        let (tx, rx) = crossbeam_channel::unbounded();
        let dropped = Arc::new(AtomicU64::new(0));
        let writes = Arc::new(AtomicU64::new(0));
        let writer = Writer {
            writes: Arc::clone(&writes),
            store,
            log: log.clone(),
            dropped: Arc::clone(&dropped),
            pending: Vec::new(),
            trims: Vec::new(),
            imports: Vec::new(),
            answers: Vec::new(),
            failures: 0,
            last_apply: Instant::now(),
            stopping: false,
        };
        let thread = std::thread::Builder::new()
            .name("store".to_string())
            .spawn(move || writer.run(rx));
        let thread = match thread {
            Ok(t) => Some(t),
            Err(e) => {
                log.error(&format!("store: could not start the thread: {e}"));
                None
            }
        };
        StoreHandle {
            tx: thread.as_ref().map(|_| tx),
            dropped,
            writes,
            thread: Arc::new(Mutex::new(thread)),
            log: Some(log),
        }
    }

    /// True when a store thread takes the messages; false for [`StoreHandle::disabled`].
    pub fn is_enabled(&self) -> bool {
        self.tx.is_some()
    }

    /// A handle that drops every message and writes nothing.
    pub fn disabled() -> StoreHandle {
        StoreHandle {
            tx: None,
            dropped: Arc::new(AtomicU64::new(0)),
            writes: Arc::new(AtomicU64::new(0)),
            thread: Arc::new(Mutex::new(None)),
            log: None,
        }
    }

    /// Queues `msg` for the store thread; never blocks. A data message sent after the thread
    /// has ended is counted as dropped.
    pub fn send(&self, msg: StoreMsg) {
        if let Some(tx) = &self.tx
            && let Err(e) = tx.send(msg)
            && e.0.is_data()
        {
            self.dropped.fetch_add(1, Ordering::Relaxed);
        }
    }

    /// Has the thread write what is queued and waits for it: true once everything sent before
    /// is in the database, false when that took longer than `timeout`, the write failed or the
    /// thread has ended. A disabled handle has nothing to write: true at once.
    pub fn flush(&self, timeout: Duration) -> bool {
        if self.tx.is_none() {
            return true;
        }
        let (answer, answered) = crossbeam_channel::bounded(1);
        self.send(StoreMsg::Flush(answer));
        answered.recv_timeout(timeout).is_ok()
    }

    /// Has the thread insert `rows` where no minute is stored yet and waits for it: after an
    /// error none of them is in the database, and none comes into it later.
    pub fn import_minutes(&self, rows: Vec<MinuteRow>) -> Result<(), String> {
        let (answer, answered) = crossbeam_channel::bounded(1);
        self.send(StoreMsg::ImportMinutes(rows, answer));
        // The thread drops what it does not take when it ends, so this ends too.
        answered
            .recv()
            .unwrap_or_else(|_| Err("the database is closed".to_string()))
    }

    /// Messages lost because their writes failed three times in a row, or sent after the
    /// thread ended.
    pub fn dropped(&self) -> u64 {
        self.dropped.load(Ordering::Relaxed)
    }

    /// Transactions the thread has committed (a diagnostic: one per batch).
    pub fn writes(&self) -> u64 {
        self.writes.load(Ordering::Relaxed)
    }

    /// Writes what is pending and ends the thread, waiting at most 2 s for it.
    pub fn flush_and_stop(self) {
        let _ = self.flush(Duration::ZERO);
        self.send(StoreMsg::Stop);
        let thread = self.thread.lock().unwrap_or_else(|e| e.into_inner()).take();
        let Some(thread) = thread else { return };
        let deadline = Instant::now() + STOP_TIMEOUT;
        while !thread.is_finished() && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(5));
        }
        if thread.is_finished() {
            if thread.join().is_err()
                && let Some(log) = &self.log
            {
                log.error("store: the thread ended with a panic");
            }
        } else if let Some(log) = &self.log {
            log.warn("store: the thread did not stop within 2 s");
        }
    }
}

/// The state of the store thread.
struct Writer {
    store: Store,
    log: Logger,
    dropped: Arc<AtomicU64>,
    writes: Arc<AtomicU64>,
    /// Rows, events and recording changes waiting for the next transaction.
    pending: Vec<StoreMsg>,
    /// Trims waiting for the next write; each runs in transactions of its own.
    trims: Vec<(u32, NaiveDateTime)>,
    /// Imports waiting for the next write, each with who waits for its answer.
    imports: Vec<(Vec<MinuteRow>, ImportAnswer)>,
    /// The flushes the next write answers.
    answers: Vec<Sender<()>>,
    failures: u32,
    /// When the last write ended.
    last_apply: Instant,
    /// A `Stop` was taken from the queue.
    stopping: bool,
}

impl Writer {
    fn run(mut self, rx: Receiver<StoreMsg>) {
        loop {
            let waiting = !self.pending.is_empty() || !self.trims.is_empty();
            let next = if waiting {
                rx.recv_deadline(self.last_apply + APPLY_INTERVAL)
            } else {
                rx.recv().map_err(|_| RecvTimeoutError::Disconnected)
            };
            match next {
                Ok(StoreMsg::Flush(answer)) => {
                    self.answers.push(answer);
                    self.write(&rx);
                }
                Ok(msg @ StoreMsg::ImportMinutes(..)) => {
                    self.take(msg);
                    self.write(&rx);
                }
                Err(RecvTimeoutError::Timeout) => self.write(&rx),
                Ok(StoreMsg::Stop) => self.stopping = true,
                Err(RecvTimeoutError::Disconnected) => self.stopping = true,
                Ok(msg) => {
                    self.take(msg);
                    if self.last_apply.elapsed() >= APPLY_INTERVAL {
                        self.write(&rx);
                    }
                }
            }
            if self.stopping {
                self.write(&rx);
                // Whatever was sent after the Stop is not written.
                let behind = rx.try_iter().filter(StoreMsg::is_data).count() as u64;
                if behind > 0 {
                    self.dropped.fetch_add(behind, Ordering::Relaxed);
                    self.log.error(&format!(
                        "store: {behind} messages dropped: they arrived after the stop"
                    ));
                }
                return;
            }
        }
    }

    /// Adds a data message to the pending work, an import to those of the next write, a flush to those the next write answers.
    fn take(&mut self, msg: StoreMsg) {
        match msg {
            StoreMsg::Trim {
                retention_days,
                now,
            } => self.trims.push((retention_days, now)),
            StoreMsg::ImportMinutes(rows, answer) => self.imports.push((rows, answer)),
            StoreMsg::Flush(answer) => self.answers.push(answer),
            StoreMsg::Stop => {}
            msg => self.pending.push(msg),
        }
    }

    /// Moves everything already queued into the pending work, up to a `Stop`, so one
    /// transaction takes the whole backlog after a slow write.
    fn drain(&mut self, rx: &Receiver<StoreMsg>) {
        if self.stopping {
            return;
        }
        while let Ok(msg) = rx.try_recv() {
            if matches!(msg, StoreMsg::Stop) {
                self.stopping = true;
                return;
            }
            self.take(msg);
        }
    }

    /// Writes the pending messages in one transaction, answers the flushes when that worked,
    /// writes and answers the imports, then runs each trim in its own.
    fn write(&mut self, rx: &Receiver<StoreMsg>) {
        self.drain(rx);
        let committed = self.pending.is_empty() || self.write_pending();
        for answer in std::mem::take(&mut self.answers) {
            if committed {
                let _ = answer.send(());
            }
        }
        for (rows, answer) in std::mem::take(&mut self.imports) {
            let result = self.store.import_minutes(&rows);
            if let Err(e) = &result {
                self.log.error(&format!(
                    "store: could not write {} imported minutes: {e}",
                    rows.len()
                ));
            }
            let _ = answer.send(result.map_err(|e| e.to_string()));
        }
        for (retention_days, now) in std::mem::take(&mut self.trims) {
            if let Err(e) = self.store.trim(retention_days, now) {
                self.dropped.fetch_add(1, Ordering::Relaxed);
                self.log
                    .error(&format!("store: could not trim the seconds: {e}"));
            }
        }
        self.last_apply = Instant::now();
    }

    /// Writes the pending messages; false when that failed.
    fn write_pending(&mut self) -> bool {
        let n = self.pending.len();
        match self.store.apply(&self.pending) {
            Ok(outcome) => {
                self.writes.fetch_add(1, Ordering::Relaxed);
                self.pending.clear();
                self.failures = 0;
                for id in outcome.unknown_recordings {
                    self.log
                        .warn(&format!("store: recording {id} to stop was not found"));
                }
                true
            }
            Err(e) if self.stopping => {
                // The last write: there is no further try.
                self.dropped.fetch_add(n as u64, Ordering::Relaxed);
                self.log.error(&format!(
                    "store: {n} messages dropped: the last write before stopping failed: {e}"
                ));
                self.pending.clear();
                false
            }
            Err(e) => {
                self.failures += 1;
                self.log.error(&format!(
                    "store: could not write {n} messages (try {} of {MAX_FAILURES}): {e}",
                    self.failures
                ));
                if self.failures >= MAX_FAILURES {
                    self.dropped.fetch_add(n as u64, Ordering::Relaxed);
                    self.log.error(&format!(
                        "store: {n} messages dropped after {MAX_FAILURES} failed writes"
                    ));
                    self.pending.clear();
                    self.failures = 0;
                }
                false
            }
        }
    }
}
