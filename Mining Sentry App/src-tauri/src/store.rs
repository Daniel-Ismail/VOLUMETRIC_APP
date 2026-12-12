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

use chrono::NaiveDateTime;
use crossbeam_channel::{Receiver, RecvTimeoutError, Sender};
use mining_sentry_core::flow::MinuteRow;
use rusqlite::types::Type;
use rusqlite::{Connection, OptionalExtension, Transaction, params};

use crate::logging::Logger;

/// Text layout of `minutes.minute`.
pub const MINUTE_FORMAT: &str = "%Y-%m-%d %H:%M";
/// Text layout of `seconds.t`, `events.t`, `recordings.started` and `recordings.stopped`.
pub const TIME_FORMAT: &str = "%Y-%m-%d %H:%M:%S";
/// The store thread writes its collected messages at most this often, unless asked to flush.
pub const APPLY_INTERVAL: Duration = Duration::from_secs(1);
/// After this many failed transactions in a row the pending batch is dropped.
pub const MAX_FAILURES: u32 = 3;
/// `flush_and_stop` waits this long for the thread to finish.
pub const STOP_TIMEOUT: Duration = Duration::from_secs(2);
/// How long a write waits for a reader in another connection.
pub const BUSY_TIMEOUT: Duration = Duration::from_secs(2);
/// Bounds of the retention of the `seconds` table (days).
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
";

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
    /// Highest load height (mm).
    pub peak_mm: f64,
    /// Mean load height (mm).
    pub mean_mm: f64,
    /// Share of the belt covered by load (%).
    pub occ_pct: f64,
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

/// A message to the store thread.
#[derive(Debug, Clone, PartialEq)]
pub enum StoreMsg {
    /// Insert (or replace) the row of a second.
    Second(SecondRow),
    /// Insert (or replace) the row of a minute; the running minute is sent again at each flush.
    Minute(MinuteRow),
    /// Append an event.
    Event {
        t: NaiveDateTime,
        kind: String,
        text: String,
    },
    /// Insert (or replace) a recording that has just started.
    RecordingStart(RecordingRow),
    /// Set the end time and frame count of a recording.
    RecordingStop {
        id: i64,
        stopped: NaiveDateTime,
        frames: u64,
    },
    /// Delete the seconds older than the retention.
    Trim {
        retention_days: u32,
        now: NaiveDateTime,
    },
    /// Write what is pending now.
    Flush,
    /// Write what is pending and end the thread.
    Stop,
}

impl StoreMsg {
    /// Flush and Stop are instructions to the thread, not data.
    fn is_data(&self) -> bool {
        !matches!(self, StoreMsg::Flush | StoreMsg::Stop)
    }
}

/// One open database.
pub struct Store {
    conn: Connection,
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

/// `t < now - retention_days` (days clamped to 1..=365) is deleted from `seconds`.
fn trim_seconds(
    tx: &Transaction<'_>,
    retention_days: u32,
    now: NaiveDateTime,
) -> rusqlite::Result<usize> {
    let days = retention_days.clamp(RETENTION_DAYS_MIN, RETENTION_DAYS_MAX);
    let cutoff = now - chrono::Duration::days(i64::from(days));
    tx.execute(
        "DELETE FROM seconds WHERE t < ?1",
        params![cutoff.format(TIME_FORMAT).to_string()],
    )
}

impl Store {
    /// Opens (or creates) the database at `path`, creating its folder when missing, in WAL mode
    /// with `synchronous=NORMAL` and a 2 s busy timeout, and creates any missing table.
    pub fn open(path: &Path) -> rusqlite::Result<Store> {
        if let Some(parent) = path.parent()
            && !parent.as_os_str().is_empty()
        {
            fs::create_dir_all(parent).map_err(io_err)?;
        }
        let conn = Connection::open(path)?;
        conn.busy_timeout(BUSY_TIMEOUT)?;
        conn.pragma_update_and_check(None, "journal_mode", "WAL", |r| r.get::<_, String>(0))?;
        conn.pragma_update(None, "synchronous", "NORMAL")?;
        conn.execute_batch(SCHEMA)?;
        Ok(Store { conn })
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

    /// Writes `batch` in one transaction: seconds, minutes and recording starts with
    /// `INSERT OR REPLACE`, events appended, recording stops as updates, trims as deletes.
    /// Flush and Stop are ignored. On an error nothing of the batch is written.
    pub fn apply(&mut self, batch: &[StoreMsg]) -> rusqlite::Result<()> {
        let tx = self.conn.transaction()?;
        for msg in batch {
            match msg {
                StoreMsg::Second(s) => {
                    tx.execute(
                        "INSERT OR REPLACE INTO seconds(t, flow_mm3s, speed_mms, vol_mm3, live,
                         centre_mm, peak_mm, mean_mm, occ_pct)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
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
                        ],
                    )?;
                }
                StoreMsg::Minute(m) => {
                    tx.execute(
                        "INSERT OR REPLACE INTO minutes(minute, vol_m3, live_s, mass_t, speed_mms,
                         centre_mm, wander_mm) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                        params![
                            m.minute.format(MINUTE_FORMAT).to_string(),
                            m.vol_m3,
                            m.live_s,
                            m.mass_t,
                            m.speed_mms,
                            m.centre_mm,
                            m.wander_mm,
                        ],
                    )?;
                }
                StoreMsg::Event { t, kind, text } => {
                    tx.execute(
                        "INSERT INTO events(t, kind, text) VALUES (?1, ?2, ?3)",
                        params![t.format(TIME_FORMAT).to_string(), kind, text],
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
                    tx.execute(
                        "UPDATE recordings SET stopped = ?2, frames = ?3 WHERE id = ?1",
                        params![
                            id,
                            stopped.format(TIME_FORMAT).to_string(),
                            clamp_frames(*frames)
                        ],
                    )?;
                }
                StoreMsg::Trim {
                    retention_days,
                    now,
                } => {
                    trim_seconds(&tx, *retention_days, *now)?;
                }
                StoreMsg::Flush | StoreMsg::Stop => {}
            }
        }
        tx.commit()
    }

    /// Deletes the seconds older than `retention_days` (clamped to 1..=365) before `now`;
    /// minutes, events and recordings are kept. Returns the number of rows deleted.
    pub fn trim(&mut self, retention_days: u32, now: NaiveDateTime) -> rusqlite::Result<usize> {
        let tx = self.conn.transaction()?;
        let n = trim_seconds(&tx, retention_days, now)?;
        tx.commit()?;
        Ok(n)
    }
}

/// The way to the store thread; clones share the thread and its counter. A disabled handle
/// (DEMO and REPLAY) drops every message.
#[derive(Clone)]
pub struct StoreHandle {
    tx: Option<Sender<StoreMsg>>,
    dropped: Arc<AtomicU64>,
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
    /// messages are dropped and counted in [`StoreHandle::dropped`].
    pub fn spawn(store: Store, log: Logger) -> StoreHandle {
        let (tx, rx) = crossbeam_channel::unbounded();
        let dropped = Arc::new(AtomicU64::new(0));
        let writer = Writer {
            store,
            log: log.clone(),
            dropped: Arc::clone(&dropped),
            pending: Vec::new(),
            failures: 0,
            last_apply: Instant::now(),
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
            thread: Arc::new(Mutex::new(thread)),
            log: Some(log),
        }
    }

    /// A handle that drops every message and writes nothing.
    pub fn disabled() -> StoreHandle {
        StoreHandle {
            tx: None,
            dropped: Arc::new(AtomicU64::new(0)),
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

    /// Messages lost because their writes failed three times in a row, or sent after the
    /// thread ended.
    pub fn dropped(&self) -> u64 {
        self.dropped.load(Ordering::Relaxed)
    }

    /// Writes what is pending and ends the thread, waiting at most 2 s for it.
    pub fn flush_and_stop(self) {
        self.send(StoreMsg::Flush);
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
    pending: Vec<StoreMsg>,
    failures: u32,
    last_apply: Instant,
}

impl Writer {
    fn run(mut self, rx: Receiver<StoreMsg>) {
        loop {
            let next = if self.pending.is_empty() {
                rx.recv().map_err(|_| RecvTimeoutError::Disconnected)
            } else {
                rx.recv_deadline(self.last_apply + APPLY_INTERVAL)
            };
            match next {
                Ok(StoreMsg::Flush) | Err(RecvTimeoutError::Timeout) => self.write(),
                Ok(StoreMsg::Stop) | Err(RecvTimeoutError::Disconnected) => {
                    self.write();
                    return;
                }
                Ok(msg) => {
                    self.pending.push(msg);
                    if self.last_apply.elapsed() >= APPLY_INTERVAL {
                        self.write();
                    }
                }
            }
        }
    }

    /// Writes the pending messages in one transaction.
    fn write(&mut self) {
        self.last_apply = Instant::now();
        if self.pending.is_empty() {
            return;
        }
        match self.store.apply(&self.pending) {
            Ok(()) => {
                self.pending.clear();
                self.failures = 0;
            }
            Err(e) => {
                self.failures += 1;
                self.log.error(&format!(
                    "store: could not write {} messages (try {} of {MAX_FAILURES}): {e}",
                    self.pending.len(),
                    self.failures
                ));
                if self.failures >= MAX_FAILURES {
                    let n = self.pending.len() as u64;
                    self.dropped.fetch_add(n, Ordering::Relaxed);
                    self.log.error(&format!(
                        "store: {n} messages dropped after {MAX_FAILURES} failed writes"
                    ));
                    self.pending.clear();
                    self.failures = 0;
                }
            }
        }
    }
}
