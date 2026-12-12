//! The processing thread: the viewer's 30 ms tick over the core [`Pipeline`].
//!
//! Every tick drains the reader's channel into the pipeline, runs the pipeline's tick (the
//! frames through the filter, the belt speed, the total and the minute rows), renders at most
//! [`RENDER_FPS`] times a second, and about three times a second composes the status texts;
//! after every render and every status pass it publishes a new snapshot (see
//! [`crate::snapshot`]). Once a second it also writes a row of the second to the store, a row
//! of key figures to a running recording, and the trend sample. Commands from the interface
//! are applied between ticks.
//!
//! The engine never blocks on the reader, the store or the interface: the reader's channel is
//! drained whole each tick (at most [`DRAIN_FRAMES_MAX`] frames of a drain are processed, the
//! older ones are dropped and counted), the store takes rows without waiting, and replies to
//! commands go into channels of their own.

use std::collections::VecDeque;
use std::fs::File;
use std::io::BufWriter;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use arc_swap::ArcSwap;
use chrono::{Local, NaiveDate, NaiveDateTime, TimeDelta};
use crossbeam_channel::{Receiver, RecvTimeoutError, Sender, TryRecvError};
use mining_sentry_core::filter::{FillMode, FilterSettings};
use mining_sentry_core::flow::MinuteRow;
use mining_sentry_core::history::{VOLUME_LOG_DAYS, VolumeLog};
use mining_sentry_core::parser::{Event, Frame};
use mining_sentry_core::pipeline::{AVG_MAX, Pipeline, RENDER_FPS};
use mining_sentry_core::recording::{KpiRowInput, Recorder, frames_header, kpi_header};
use mining_sentry_core::settings::{Palette, RawView, Settings, SpeedMode};
use mining_sentry_core::status::LinkState;
use mining_sentry_core::tare::{TareTest, TestMode};
use mining_sentry_core::track::TrackState;
use mining_sentry_core::units::{TimeBase, Unit, length_text};
use serde_json::Value;

use crate::args::Args;
use crate::logging::Logger;
use crate::paths::AppPaths;
use crate::settings_file::save_settings;
use crate::snapshot::empty;
use crate::sources::{
    Clock, DemoGeometry, DemoSource, Reader, ReaderMsg, ReplaySource, SerialSource, SourceKind,
    list_ports, pick_default,
};
use crate::store::{RecordingRow, SecondRow, Store, StoreHandle, StoreMsg};

/// Time between two ticks.
const TICK: Duration = Duration::from_millis(30);
/// Most frames of one drain that are processed; older ones are dropped.
pub const DRAIN_FRAMES_MAX: usize = 600;
/// Status texts at least this often (s) ...
const STATUS_S: f64 = 0.33;
/// ... but only this often (s) on a tick that rendered.
const STATUS_RENDERED_S: f64 = 0.8;
/// The once-a-second work, at least this far apart (s).
const SLOW_S: f64 = 0.95;
/// While no serial port is found, the ports are listed again this often (s).
const PORT_RETRY_S: f64 = 2.0;
/// A finished replay's thread is waited for this long (s) after its last frame.
const FINISH_WAIT_S: f64 = 1.0;
/// How long [`EngineHandle::request`] waits for a reply.
const REPLY_LIMIT: Duration = Duration::from_secs(2);
/// How long [`EngineHandle::stop`] waits for the thread.
const STOP_LIMIT: Duration = Duration::from_secs(3);
/// Lines kept in the tare terminal.
const TARE_LOG_LINES: usize = 10;
/// Events waiting for the interface; beyond this new ones are dropped.
const EVENTS_MAX: usize = 256;
/// Footer messages stay this long (s).
const FLASH_S: f64 = 4.0;
const FLASH_MODE_S: f64 = 5.0;

/// What to connect.
#[derive(Debug, Clone, PartialEq)]
pub enum SourceSpec {
    Serial {
        port: String,
        baud: u32,
    },
    Demo,
    Replay(PathBuf),
    /// The named port, else the preferred port of the list; while there is none, the list is
    /// read again every two seconds.
    Default {
        port: Option<String>,
        baud: u32,
    },
}

/// A command for the engine; the senders take the reply.
#[derive(Debug)]
pub enum EngineCmd {
    Connect(SourceSpec),
    Pause(bool),
    ResetTotal,
    SetCentre(Sender<String>),
    SetSpeed(f64),
    SetSpeedMode(SpeedMode, Sender<String>),
    SetDensity(Option<f64>),
    SetGeometry {
        h_mm: f64,
        spacing_mm: f64,
    },
    SetUnits(Unit, TimeBase),
    SetFilter {
        on: Option<bool>,
        max_h_mm: Option<f64>,
        spike_mm: Option<f64>,
        confirm: Option<u32>,
        fill: Option<FillMode>,
        around: Option<u32>,
    },
    SetTrack {
        max_mm: Option<f64>,
        wobble_mm: Option<f64>,
    },
    /// A `hi_mm` that is not a finite number puts the top back to the belt height.
    SetRange {
        lo_mm: Option<f64>,
        hi_mm: Option<f64>,
        auto: Option<bool>,
    },
    SetPalette(Palette),
    TareStart(TestMode, Sender<String>),
    TareCancel(Sender<String>),
    TareToggle(bool, Sender<String>),
    /// Sensor and zone from 0, the zone row-major in view order; `None` sets it back to the
    /// belt height.
    TareEdit {
        sensor: usize,
        zone: usize,
        mm: Option<f32>,
        reply: Sender<String>,
    },
    TareUndo(Sender<String>),
    TareClear(Sender<String>),
    SpikeReset,
    SpikeData(Sender<Value>),
    /// "hour", "day", "week" or "month".
    DashboardData(String, Sender<Value>),
    /// "reset", "hour", "today", "24h" or "all".
    ExportData(String, Sender<Value>),
    /// The five sheets of the period as CSV files; the reply lists their paths.
    ExportCsv(String, Sender<Result<Vec<String>, String>>),
    ExportSpikeCsv(Sender<Result<String, String>>),
    ExportVolumeCsv(Sender<Result<String, String>>),
    RecordingStart(Sender<Result<String, String>>),
    RecordingStop(Sender<Result<String, String>>),
    /// A PNG picture of the window to save in the export folder.
    SavePng(Vec<u8>, Sender<Result<String, String>>),
    SetAvgSamples(u32),
    SetRawView(RawView),
    /// A footer message for this many seconds.
    Flash(String, f64),
    Stop,
}

/// Something the interface hears about once.
#[derive(Debug, Clone, PartialEq)]
pub enum EngineEvent {
    Toast { text: String, tone: String, ms: u32 },
    SettingsChanged(Value),
    Link(LinkState),
    SourceChanged(SourceKind),
}

/// What the engine thread shares with its handles.
struct Shared {
    snap: ArcSwap<Vec<u8>>,
    seq: AtomicU64,
    settings: Mutex<Settings>,
}

/// The way to a running engine; clones share it. The thread ends on [`EngineCmd::Stop`] or
/// when every handle is gone.
#[derive(Clone)]
pub struct EngineHandle {
    tx: Sender<EngineCmd>,
    shared: Arc<Shared>,
    events: Receiver<EngineEvent>,
    thread: Arc<Mutex<Option<JoinHandle<()>>>>,
}

impl EngineHandle {
    /// Starts the engine thread with the source the arguments ask for: a replay, the
    /// simulated belt, or the serial port (named, else the preferred one). `store_for_serial`
    /// takes the rows while a serial port is the source; the simulated belt and replays write
    /// nothing.
    pub fn start(
        settings: Settings,
        args: &Args,
        paths: AppPaths,
        store_for_serial: StoreHandle,
        log: Logger,
    ) -> EngineHandle {
        let spec = if let Some(path) = &args.replay {
            SourceSpec::Replay(path.clone())
        } else if args.demo {
            SourceSpec::Demo
        } else {
            SourceSpec::Default {
                port: args.port.clone(),
                baud: args.baud,
            }
        };
        let engine = Engine::new(settings, args, paths, store_for_serial, log);
        let (tx, rx) = crossbeam_channel::unbounded();
        let shared = Arc::clone(&engine.shared);
        let events = engine.events_rx.clone();
        let thread = std::thread::Builder::new()
            .name("engine".into())
            .spawn(move || engine.run(rx, spec))
            .expect("could not start the engine thread");
        EngineHandle {
            tx,
            shared,
            events,
            thread: Arc::new(Mutex::new(Some(thread))),
        }
    }

    /// The newest snapshot.
    pub fn snapshot(&self) -> Arc<Vec<u8>> {
        self.shared.snap.load_full()
    }

    /// The sequence number of the newest snapshot (0 before the first).
    pub fn seq(&self) -> u64 {
        self.shared.seq.load(Ordering::Acquire)
    }

    /// Queues `cmd`; never blocks.
    pub fn send(&self, cmd: EngineCmd) {
        let _ = self.tx.send(cmd);
    }

    /// Sends the command `f` builds around a reply channel and waits up to two seconds for
    /// the reply.
    pub fn request<T>(&self, f: impl FnOnce(Sender<T>) -> EngineCmd) -> Result<T, String> {
        let (tx, rx) = crossbeam_channel::bounded(1);
        self.tx
            .send(f(tx))
            .map_err(|_| "the engine is not running".to_string())?;
        rx.recv_timeout(REPLY_LIMIT)
            .map_err(|_| "the engine did not answer".to_string())
    }

    /// The settings record as the engine holds it now.
    pub fn settings(&self) -> Settings {
        lock(&self.shared.settings).clone()
    }

    /// The engine's events.
    pub fn events(&self) -> Receiver<EngineEvent> {
        self.events.clone()
    }

    /// Stops the engine (the source, a running recording) and waits up to three seconds for
    /// its thread.
    pub fn stop(&self) {
        self.send(EngineCmd::Stop);
        let Some(thread) = lock(&self.thread).take() else {
            return;
        };
        let end = Instant::now() + STOP_LIMIT;
        while !thread.is_finished() && Instant::now() < end {
            std::thread::sleep(Duration::from_millis(5));
        }
        if thread.is_finished() {
            let _ = thread.join();
        }
    }
}

/// The mutex's value, also after a panic of another holder.
fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// The local wall time now.
pub(crate) fn local_now() -> NaiveDateTime {
    Local::now().naive_local()
}

/// A recording in progress: the counters and its two open files.
pub(crate) struct Recording {
    pub(crate) rec: Recorder,
    frames: csv::Writer<BufWriter<File>>,
    kpi: csv::Writer<BufWriter<File>>,
    pub(crate) files: [PathBuf; 2],
    id: i64,
}

/// The RAW DATA panels' contents, kept while the picture is paused.
#[derive(Default)]
pub(crate) struct RawPanels {
    pub(crate) res: usize,
    pub(crate) lines: Vec<String>,
    pub(crate) raw: Vec<f32>,
    pub(crate) avg: Vec<f32>,
    pub(crate) avg_used: Vec<u32>,
}

/// A running tare test as the engine started it.
#[derive(Clone, Copy)]
pub(crate) struct TareRun {
    pub(crate) mode: TestMode,
    pub(crate) t0: f64,
}

/// Everything the processing thread owns.
pub struct Engine {
    pub(crate) settings: Settings,
    pub(crate) paths: AppPaths,
    log: Logger,
    pub(crate) mesh: usize,
    pub(crate) pipe: Pipeline,
    pub(crate) vlog: VolumeLog,
    vlog_loaded: bool,
    pub(crate) link: LinkState,
    pub(crate) kind: Option<SourceKind>,
    last_note: Option<String>,
    reader: Option<Reader>,
    demo_geo: Option<DemoGeometry>,
    finishing: Option<f64>,
    waiting_port: Option<(u32, f64)>,
    store_serial: StoreHandle,
    store: StoreHandle,
    db: Option<Store>,
    next_rec_id: i64,
    bad_base: u32,
    bad_last: u32,
    dropped_frames: u64,
    dropped_logged: u64,
    last_render: f64,
    last_status: f64,
    last_slow: f64,
    last_total_mm3: f64,
    date: NaiveDate,
    pub(crate) rec: Option<Recording>,
    pub(crate) flash: Option<(String, f64)>,
    pub(crate) tare_log: VecDeque<String>,
    pub(crate) tare_run: Option<TareRun>,
    pub(crate) stats_since: NaiveDateTime,
    pub(crate) spike_note: String,
    pub(crate) dash_note: String,
    pub(crate) raw_panels: RawPanels,
    pub(crate) seq: u64,
    shared: Arc<Shared>,
    events_tx: Sender<EngineEvent>,
    events_rx: Receiver<EngineEvent>,
}

impl Engine {
    /// An engine with no source yet, its pipeline built from `settings` and the arguments'
    /// sensor count and mesh. A belt height or spacing the geometry cannot take (only
    /// possible from the command line) gives way to the defaults, with a warning.
    pub fn new(
        mut settings: Settings,
        args: &Args,
        paths: AppPaths,
        store_for_serial: StoreHandle,
        log: Logger,
    ) -> Engine {
        let n = args.sensors.clamp(1, usize::from(u8::MAX));
        let mesh = args.mesh.max(1);
        let (h, w) = (settings.belt_height_mm, settings.spacing_mm);
        if !(h.is_finite() && h > 0.0 && w.is_finite() && w >= 0.0) {
            log.warn(&format!(
                "belt height {h} mm / spacing {w} mm cannot be used; the defaults are"
            ));
            let d = Settings::default();
            settings.belt_height_mm = d.belt_height_mm;
            settings.spacing_mm = d.spacing_mm;
        }
        let wall = local_now();
        let pipe = Pipeline::new(&settings, n, mesh, wall);
        let db = match Store::open(&paths.db_path()) {
            Ok(db) => {
                if db.journal_mode() != "wal" {
                    log.warn(&format!(
                        "the database is in journal mode {}, not wal",
                        db.journal_mode()
                    ));
                }
                Some(db)
            }
            Err(e) => {
                log.warn(&format!("could not open the database for reading: {e}"));
                None
            }
        };
        let (events_tx, events_rx) = crossbeam_channel::bounded(EVENTS_MAX);
        let shared = Arc::new(Shared {
            snap: ArcSwap::from_pointee(empty(0)),
            seq: AtomicU64::new(0),
            settings: Mutex::new(settings.clone()),
        });
        Engine {
            settings,
            paths,
            log,
            mesh,
            pipe,
            vlog: VolumeLog::new(),
            vlog_loaded: false,
            link: not_connected("NOT CONNECTED"),
            kind: None,
            last_note: None,
            reader: None,
            demo_geo: None,
            finishing: None,
            waiting_port: None,
            store: StoreHandle::disabled(),
            store_serial: store_for_serial,
            db,
            next_rec_id: 1,
            bad_base: 0,
            bad_last: 0,
            dropped_frames: 0,
            dropped_logged: 0,
            last_render: f64::NEG_INFINITY,
            last_status: f64::NEG_INFINITY,
            last_slow: f64::NEG_INFINITY,
            last_total_mm3: 0.0,
            date: wall.date(),
            rec: None,
            flash: None,
            tare_log: VecDeque::with_capacity(TARE_LOG_LINES),
            tare_run: None,
            stats_since: wall,
            spike_note: String::new(),
            dash_note: String::new(),
            raw_panels: RawPanels::default(),
            seq: 0,
            shared,
            events_tx,
            events_rx,
        }
    }

    /// The pipeline, for a look at its state.
    pub fn pipeline(&self) -> &Pipeline {
        &self.pipe
    }

    /// Frames dropped because a drain held more than [`DRAIN_FRAMES_MAX`].
    pub fn dropped_frames(&self) -> u64 {
        self.dropped_frames
    }

    /// The thread: connects `spec`, then ticks every 30 ms and applies the commands in
    /// between, until [`EngineCmd::Stop`] or every handle is gone.
    fn run(mut self, cmds: Receiver<EngineCmd>, spec: SourceSpec) {
        let (now, wall) = (Clock::now(), local_now());
        self.trim(wall);
        self.connect(spec, now, wall);
        self.publish(now, wall);
        let mut next = Instant::now();
        loop {
            next += TICK;
            loop {
                let left = next.saturating_duration_since(Instant::now());
                match cmds.recv_timeout(left) {
                    Ok(EngineCmd::Stop) | Err(RecvTimeoutError::Disconnected) => {
                        self.shutdown();
                        return;
                    }
                    Ok(cmd) => self.command(cmd, Clock::now(), local_now()),
                    Err(RecvTimeoutError::Timeout) => break,
                }
            }
            // After a stall (a suspended laptop), tick on from now instead of catching up.
            if Instant::now() > next + TICK {
                next = Instant::now();
            }
            let (now, wall) = (Clock::now(), local_now());
            self.drain_reader(now);
            self.tick(now, wall);
        }
    }

    /// Stops the source and a running recording.
    fn shutdown(&mut self) {
        self.end_reader();
        if self.rec.is_some() {
            let _ = self.stop_recording(local_now());
        }
        self.log.info("engine stopped");
    }

    // ---- The reader ----

    /// Takes every message waiting in `rx` and hands it to the pipeline; returns the frames
    /// dropped because there were more than [`DRAIN_FRAMES_MAX`].
    pub fn drain(&mut self, rx: &Receiver<ReaderMsg>) -> u64 {
        let (msgs, _) = take_messages(rx);
        self.apply_messages(msgs)
    }

    /// Drains the running source; a source whose thread has ended, or a finished replay
    /// after [`FINISH_WAIT_S`], is stopped and dropped (its picture stays).
    fn drain_reader(&mut self, now: f64) {
        let Some(reader) = &self.reader else {
            return;
        };
        let (msgs, gone) = take_messages(reader.rx());
        self.apply_messages(msgs);
        let expired = self.finishing.is_some_and(|t| now - t >= FINISH_WAIT_S);
        if gone || expired {
            self.end_reader();
        }
    }

    /// Hands `msgs` to the pipeline in order; of the frames only the last
    /// [`DRAIN_FRAMES_MAX`] (the dropped ones still count as received).
    fn apply_messages(&mut self, msgs: Vec<ReaderMsg>) -> u64 {
        let is_frame = |m: &ReaderMsg| matches!(m, ReaderMsg::Event(Event::Frame(_), _));
        let frames = msgs.iter().filter(|m| is_frame(m)).count();
        let mut skip = frames.saturating_sub(DRAIN_FRAMES_MAX);
        let dropped = skip as u64;
        let wall = local_now();
        for m in msgs {
            if skip > 0 && is_frame(&m) {
                skip -= 1;
                continue;
            }
            self.apply_message(m, wall);
        }
        self.dropped_frames += dropped;
        self.pipe.frames_total += dropped;
        dropped
    }

    fn apply_message(&mut self, m: ReaderMsg, wall: NaiveDateTime) {
        match m {
            ReaderMsg::Event(Event::Frame(frame), t) => {
                self.record_frame(&frame, t, wall);
                self.pipe.push_frame(frame, t);
            }
            ReaderMsg::Event(Event::Speed { mm_s, spread }, t) => {
                self.pipe.push_speed(mm_s, spread, t)
            }
            ReaderMsg::Event(Event::Mode(mode), _) => self.pipe.push_mode(mode),
            ReaderMsg::Raw(line) => self.pipe.push_raw_line(line),
            ReaderMsg::Link(link) => self.set_link(link),
            ReaderMsg::BadFrames(n) => {
                self.bad_last = n;
                self.pipe.note_bad_frames(self.bad_base.saturating_add(n));
            }
            ReaderMsg::Note(text) => {
                self.log.warn(&text);
                self.last_note = Some(text);
            }
            ReaderMsg::Finished => self.finishing = Some(Clock::now()),
        }
    }

    fn set_link(&mut self, link: LinkState) {
        if link != self.link {
            self.log.info(&format!("link: {}", link.text));
            self.emit(EngineEvent::Link(link.clone()));
        }
        self.link = link;
    }

    /// Stops and drops the running source.
    fn end_reader(&mut self) {
        if let Some(reader) = self.reader.take() {
            reader.stop();
        }
        self.finishing = None;
        self.demo_geo = None;
    }

    /// Connects a new source: the old one is stopped, a running tare test is cancelled, the
    /// pipeline forgets what it received and the outlier statistics count from now; the
    /// total, the running minute, the motion and the tracking are kept.
    fn connect(&mut self, spec: SourceSpec, now: f64, wall: NaiveDateTime) {
        self.end_reader();
        if self.pipe.tare_test.is_some() {
            self.tare_line("tare test cancelled · nothing changed", wall);
        }
        self.tare_run = None;
        self.waiting_port = None;
        self.pipe.connect_reset(now);
        self.stats_since = wall;
        self.bad_base = self.bad_base.saturating_add(self.bad_last);
        self.bad_last = 0;
        self.last_note = None;
        self.set_link(not_connected("NOT CONNECTED"));
        let (h, w) = (self.pipe.geo.h_mm, self.pipe.geo.spacing_mm);
        match spec {
            SourceSpec::Demo => {
                let source = DemoSource::new(self.pipe.n, self.pipe.res, h, w);
                self.demo_geo = Some(source.geometry());
                self.begin(SourceKind::Demo, Reader::start(Box::new(source)), wall);
            }
            SourceSpec::Replay(path) => {
                let source = ReplaySource::new(path);
                self.begin(SourceKind::Replay, Reader::start(Box::new(source)), wall);
            }
            SourceSpec::Serial { port, baud } => self.begin_serial(port, baud, wall),
            SourceSpec::Default { port, baud } => match port.filter(|p| !p.trim().is_empty()) {
                Some(port) => self.begin_serial(port.trim().to_string(), baud, wall),
                None => match pick_default(&list_ports()) {
                    Some(p) => self.begin_serial(p.device.clone(), baud, wall),
                    None => {
                        self.set_link(not_connected("NO COM PORT FOUND"));
                        self.waiting_port = Some((baud, now));
                        self.kind = Some(SourceKind::Serial);
                        self.store = self.store_serial.clone();
                        self.load_history(wall);
                        self.emit(EngineEvent::SourceChanged(SourceKind::Serial));
                    }
                },
            },
        }
    }

    fn begin_serial(&mut self, port: String, baud: u32, wall: NaiveDateTime) {
        self.set_link(not_connected(&format!("{port} · connecting")));
        let reader = Reader::start(Box::new(SerialSource::new(port, baud)));
        self.begin(SourceKind::Serial, reader, wall);
    }

    /// The source `reader` runs: the store follows (only a serial port writes), and the
    /// volume history is read the first time a serial port is used.
    fn begin(&mut self, kind: SourceKind, reader: Reader, wall: NaiveDateTime) {
        self.reader = Some(reader);
        self.kind = Some(kind);
        self.store = if kind == SourceKind::Serial {
            self.store_serial.clone()
        } else {
            StoreHandle::disabled()
        };
        if kind == SourceKind::Serial {
            self.load_history(wall);
        }
        self.emit(EngineEvent::SourceChanged(kind));
    }

    /// Reads the minutes of the last 31 days from the database once.
    fn load_history(&mut self, wall: NaiveDateTime) {
        if self.vlog_loaded {
            return;
        }
        self.vlog_loaded = true;
        let Some(db) = &self.db else {
            return;
        };
        match db.load_minutes(wall - TimeDelta::days(VOLUME_LOG_DAYS)) {
            Ok(rows) => {
                self.log
                    .info(&format!("volume history: {} minutes", rows.len()));
                self.vlog.load(rows, wall);
            }
            Err(e) => self
                .log
                .warn(&format!("could not read the volume history: {e}")),
        }
    }

    /// While no serial port is found: the list again every two seconds.
    fn retry_port(&mut self, now: f64, wall: NaiveDateTime) {
        let Some((baud, last)) = self.waiting_port else {
            return;
        };
        if now - last < PORT_RETRY_S {
            return;
        }
        match pick_default(&list_ports()) {
            Some(p) => {
                self.waiting_port = None;
                self.begin_serial(p.device.clone(), baud, wall);
            }
            None => self.waiting_port = Some((baud, now)),
        }
    }

    // ---- The tick ----

    /// One tick at `now` (the app's steady clock) and wall time `wall`, after the drain: the
    /// pipeline's tick, the minute rows, a finished tare test, a render when due, the status
    /// texts when due, and a snapshot after either.
    pub fn tick(&mut self, now: f64, wall: NaiveDateTime) {
        self.retry_port(now, wall);
        for row in self.pipe.tick(now, wall) {
            self.minute_row(row);
        }
        self.tare_check(now, wall);
        let rendered = self.pipe.view_pending() && now - self.last_render >= 1.0 / RENDER_FPS;
        if rendered {
            self.render(now);
        }
        let gap = if rendered {
            STATUS_RENDERED_S
        } else {
            STATUS_S
        };
        if now - self.last_status > gap {
            self.last_status = now;
            if now - self.last_slow >= SLOW_S {
                self.last_slow = now;
                self.slow(now, wall);
            }
            self.publish(now, wall);
        } else if rendered {
            self.publish(now, wall);
        }
    }

    /// Renders the picture at `now`.
    pub fn render(&mut self, now: f64) {
        self.pipe.render(now);
        self.last_render = now;
    }

    /// A finished minute: into the volume history and the store.
    fn minute_row(&mut self, row: MinuteRow) {
        self.store.send(StoreMsg::Minute(row.clone()));
        self.vlog.append(row);
    }

    /// The once-a-second work: blocked zones and the trend sample, the row of the second,
    /// the recording's key figures and flush, the dropped-frame count, the daily trim.
    fn slow(&mut self, now: f64, wall: NaiveDateTime) {
        self.pipe.slow(now);
        let p = &self.pipe;
        let running = p.running();
        let total = p.integrator.total_mm3;
        let vol = if total >= self.last_total_mm3 {
            total - self.last_total_mm3
        } else {
            total
        };
        self.last_total_mm3 = total;
        let off = p.track.offset_mm();
        self.store.send(StoreMsg::Second(SecondRow {
            t_wall: wall,
            flow_mm3s: if running { p.flow_mm3s } else { 0.0 },
            speed_mms: p.speed.used(),
            vol_mm3: vol,
            live: running,
            centre_mm: off.is_finite().then_some(off),
            peak_mm: p.kpis.peak_mm,
            mean_mm: p.kpis.mean_mm,
            occ_pct: p.kpis.occ_pct,
        }));
        self.record_kpis(now, wall);
        if self.dropped_frames != self.dropped_logged {
            self.log.warn(&format!(
                "{} frames dropped: the reader delivered more than {DRAIN_FRAMES_MAX} at once",
                self.dropped_frames - self.dropped_logged
            ));
            self.dropped_logged = self.dropped_frames;
        }
        if wall.date() != self.date {
            self.date = wall.date();
            self.trim(wall);
        }
    }

    /// Asks the store to drop the seconds older than the retention.
    fn trim(&mut self, wall: NaiveDateTime) {
        self.store_serial.send(StoreMsg::Trim {
            retention_days: self.settings.retention_days,
            now: wall,
        });
    }

    /// Encodes and publishes a snapshot.
    fn publish(&mut self, now: f64, wall: NaiveDateTime) {
        let bytes = self.encode(now, wall);
        self.shared.snap.store(Arc::new(bytes));
        self.shared.seq.store(self.seq, Ordering::Release);
    }

    // ---- Tare ----

    /// A line for the tare terminal, stamped with the time.
    pub(crate) fn tare_line(&mut self, msg: &str, wall: NaiveDateTime) {
        if self.tare_log.len() == TARE_LOG_LINES {
            self.tare_log.pop_front();
        }
        self.tare_log
            .push_back(format!("{}  {msg}", wall.format("%H:%M:%S")));
    }

    /// Ends a tare test that is due: the lines per sensor and the result go to the terminal.
    fn tare_check(&mut self, now: f64, wall: NaiveDateTime) {
        let Some(test) = &self.pipe.tare_test else {
            return;
        };
        if !test.done(now) {
            return;
        }
        let lines = self.tare_summary_lines(test);
        let before = self.pipe.tare.clone();
        let Some(result) = self.pipe.tare_check(now) else {
            return;
        };
        self.tare_run = None;
        self.set_empty(false);
        let changed = self.pipe.tare != before;
        if changed {
            for line in &lines {
                self.tare_line(line, wall);
            }
            self.tare_saved();
        }
        self.tare_line(&result, wall);
        let tone = if changed { "ok" } else { "warn" };
        self.toast(&result, tone);
    }

    /// The viewer's tare log line per sensor of a finished test.
    fn tare_summary_lines(&self, test: &TareTest) -> Vec<String> {
        let unit = self.settings.units;
        let u = unit.name();
        let dec = unit.spec().dec + 1;
        test.summary()
            .iter()
            .map(|s| {
                let res = s.res;
                if s.frames < mining_sentry_core::tare::MIN_FRAMES {
                    let old = self
                        .pipe
                        .tare
                        .for_resolution(res)
                        .zones
                        .iter()
                        .any(Option::is_some);
                    let what = if old { "kept the old tare" } else { "not set" };
                    return format!("{res}x{res} S{}: no frames · {what}", s.sensor + 1);
                }
                let avg = s
                    .mean_mm
                    .map_or("—".to_string(), |m| length_text(m, unit, None));
                let sd = s
                    .sigma_mm
                    .map_or("—".to_string(), |m| length_text(m, unit, Some(dec)));
                let unset = if s.unset > 0 {
                    format!(" · {} zones unset", s.unset)
                } else {
                    String::new()
                };
                format!(
                    "{res}x{res} S{} avg {avg} {u} · σ {sd} · {} frames · {} dropped{unset}",
                    s.sensor + 1,
                    s.frames,
                    s.dropped
                )
            })
            .collect()
    }

    /// The tare changed: into the settings file.
    fn tare_saved(&mut self) {
        self.settings.tare = self.pipe.tare.to_json();
        self.settings.tare_on = self.pipe.tare_on;
        self.save_settings();
    }

    /// The simulated belt runs empty during a tare test.
    fn set_empty(&self, on: bool) {
        if let (Some(reader), Some(SourceKind::Demo)) = (&self.reader, self.kind) {
            reader.set_empty(on);
        }
    }

    // ---- Recording ----

    fn record_frame(&mut self, frame: &Frame, t: f64, wall: NaiveDateTime) {
        let Some(r) = &mut self.rec else {
            return;
        };
        let row = r.rec.frame_row(frame, t, wall);
        let mut result = r.frames.write_record(&row).map_err(|e| e.to_string());
        if result.is_ok() && r.rec.flush_due(t) {
            result = flush(r).map_err(|e| e.to_string());
        }
        if let Err(e) = result {
            self.recording_failed(&e, wall);
        }
    }

    fn record_kpis(&mut self, now: f64, wall: NaiveDateTime) {
        if self.rec.is_none() {
            return;
        }
        let p = &self.pipe;
        let m = &p.motion;
        let fresh_m = m.fresh(now);
        let off = p.track.offset_mm();
        let input = KpiRowInput {
            peak_mm: p.kpis.peak_mm,
            mean_mm: p.kpis.mean_mm,
            occ_pct: p.kpis.occ_pct,
            vol_mm3: p.kpis.vol_mm3,
            flow_mm3s: if p.running() { p.flow_mm3s } else { 0.0 },
            total_mm3: p.integrator.total_mm3,
            speed_used: p.speed.used(),
            speed_meas: (fresh_m && m.speed_mms.is_finite()).then_some(m.speed_mms),
            direction: if fresh_m {
                m.label().to_string()
            } else {
                String::new()
            },
            centre_mm: off.is_finite().then_some(off),
            track_state: p.track.state.name().to_string(),
            paused: p.paused,
            fresh: p.fresh,
        };
        let Some(r) = self.rec.as_mut() else {
            return;
        };
        let row = r.rec.kpi_row(&input, now, wall);
        let result = r.kpi.write_record(&row).map_err(|e| e.to_string());
        let result = result.and_then(|_| flush(r).map_err(|e| e.to_string()));
        if let Err(e) = result {
            self.recording_failed(&e, wall);
        }
    }

    /// A write failed: the recording ends itself.
    fn recording_failed(&mut self, error: &str, wall: NaiveDateTime) {
        self.log.error(&format!("recording stopped: {error}"));
        let _ = self.stop_recording(wall);
        self.toast(&format!("recording stopped: {error}"), "bad");
    }

    /// Starts a recording in the recordings folder; with one running, its frames file.
    fn start_recording(&mut self, now: f64, wall: NaiveDateTime) -> Result<String, String> {
        if let Some(r) = &self.rec {
            return Ok(r.files[0].display().to_string());
        }
        let fail = |e: &dyn std::fmt::Display| format!("could not start the recording: {e}");
        let dir = self.paths.recordings_dir();
        std::fs::create_dir_all(&dir).map_err(|e| fail(&e))?;
        let rec = Recorder::new(wall, now);
        let names = rec.file_names();
        let files = [dir.join(&names[0]), dir.join(&names[1])];
        let open = |path: &PathBuf, header: Vec<String>| -> Result<_, String> {
            let file = File::create(path).map_err(|e| fail(&e))?;
            let mut w = csv::WriterBuilder::new()
                .terminator(csv::Terminator::CRLF)
                .from_writer(BufWriter::new(file));
            w.write_record(&header).map_err(|e| fail(&e))?;
            w.flush().map_err(|e| fail(&e))?;
            Ok(w)
        };
        let frames = open(&files[0], frames_header())?;
        let kpi = open(&files[1], kpi_header())?;
        let id = self.recording_id();
        self.store.send(StoreMsg::RecordingStart(RecordingRow {
            id,
            started: wall,
            stopped: None,
            title: rec.name.clone(),
            path: files[0].display().to_string(),
            frames: 0,
        }));
        self.log
            .info(&format!("recording started: {}", files[0].display()));
        let path = files[0].display().to_string();
        self.rec = Some(Recording {
            rec,
            frames,
            kpi,
            files,
            id,
        });
        Ok(path)
    }

    /// The id of a new recording: past those in the database and those of this run.
    fn recording_id(&mut self) -> i64 {
        let db_next = self
            .db
            .as_ref()
            .and_then(|db| db.next_recording_id().ok())
            .unwrap_or(1);
        let id = db_next.max(self.next_rec_id);
        self.next_rec_id = id + 1;
        id
    }

    /// Stops the recording: both files flushed and closed; the reply names them.
    fn stop_recording(&mut self, wall: NaiveDateTime) -> Result<String, String> {
        let Some(mut r) = self.rec.take() else {
            return Err("no recording is running".into());
        };
        let flushed = flush(&mut r);
        self.store.send(StoreMsg::RecordingStop {
            id: r.id,
            stopped: wall,
            frames: r.rec.frames,
        });
        let names = r.rec.file_names();
        self.log.info(&format!(
            "recording stopped: {} frames, {}",
            r.rec.frames,
            r.files[0].display()
        ));
        flushed.map_err(|e| format!("could not save the recording: {e}"))?;
        Ok(format!("recording saved  ·  {}  +  {}", names[0], names[1]))
    }

    // ---- Output ----

    /// A footer message for `secs` seconds.
    pub(crate) fn flash(&mut self, text: &str, secs: f64) {
        self.flash = Some((text.to_string(), Clock::now() + secs));
    }

    pub(crate) fn toast(&self, text: &str, tone: &str) {
        self.emit(EngineEvent::Toast {
            text: text.to_string(),
            tone: tone.to_string(),
            ms: 4000,
        });
    }

    /// Hands `event` to the interface; dropped when it does not keep up.
    fn emit(&self, event: EngineEvent) {
        let _ = self.events_tx.try_send(event);
    }

    /// Writes the settings file and tells the handles and the interface.
    pub(crate) fn save_settings(&mut self) {
        if let Err(e) = save_settings(&self.paths.settings_path(), &self.settings) {
            self.log.warn(&format!("could not save the settings: {e}"));
        }
        *lock(&self.shared.settings) = self.settings.clone();
        self.emit(EngineEvent::SettingsChanged(self.settings.to_json()));
    }

    // ---- Commands ----

    /// Applies `cmd` at `now` and wall time `wall`.
    pub fn command(&mut self, cmd: EngineCmd, now: f64, wall: NaiveDateTime) {
        match cmd {
            EngineCmd::Connect(spec) => self.connect(spec, now, wall),
            EngineCmd::Pause(on) => self.pipe.set_paused(on),
            EngineCmd::ResetTotal => {
                self.pipe.reset_total(wall);
                self.last_total_mm3 = 0.0;
                self.flash("total reset", FLASH_S);
                self.dash_note = "total reset".into();
            }
            EngineCmd::SetCentre(reply) => {
                let text = if self.pipe.track.state == TrackState::None {
                    "load centre: nothing on the belt".to_string()
                } else {
                    self.pipe.set_centre();
                    self.settings.track_ref_mm = self.pipe.track.ref_mm;
                    self.save_settings();
                    let unit = self.settings.units;
                    format!(
                        "load centre set  ({} {} from the sensor row)",
                        length_text(self.pipe.track.ref_mm, unit, None),
                        unit.name()
                    )
                };
                self.flash(&text, FLASH_S);
                self.dash_note = text.clone();
                let _ = reply.send(text);
            }
            EngineCmd::SetSpeed(mm_s) => {
                self.pipe.set_speed(mm_s);
                self.settings.speed_mms = mm_s;
                self.save_settings();
            }
            EngineCmd::SetSpeedMode(mode, reply) => {
                let text = self.pipe.set_speed_mode(mode, now);
                self.settings.speed_mode = mode;
                self.save_settings();
                self.flash(text, FLASH_MODE_S);
                let _ = reply.send(text.to_string());
            }
            EngineCmd::SetDensity(kgm3) => {
                self.pipe.set_density(kgm3);
                self.settings.density_kgm3 = kgm3;
                self.save_settings();
            }
            EngineCmd::SetGeometry { h_mm, spacing_mm } => self.set_geometry(h_mm, spacing_mm),
            EngineCmd::SetUnits(unit, tb) => {
                self.settings.units = unit;
                self.settings.time_base = tb;
                self.save_settings();
            }
            EngineCmd::SetFilter {
                on,
                max_h_mm,
                spike_mm,
                confirm,
                fill,
                around,
            } => {
                let mut fs: FilterSettings = self.pipe.filter_settings;
                fs.on = on.unwrap_or(fs.on);
                fs.max_height_mm = max_h_mm.unwrap_or(fs.max_height_mm);
                fs.spike_mm = spike_mm.unwrap_or(fs.spike_mm);
                fs.confirm = confirm.unwrap_or(fs.confirm);
                fs.fill = fill.unwrap_or(fs.fill);
                fs.around = around.unwrap_or(fs.around);
                self.pipe.set_filter(fs);
                self.settings.fill_mode = fs.fill;
                self.settings.fill_around = fs.around;
                self.save_settings();
            }
            EngineCmd::SetTrack { max_mm, wobble_mm } => {
                let tr = &mut self.pipe.track;
                tr.max_mm = max_mm.unwrap_or(tr.max_mm);
                tr.wobble_mm = wobble_mm.unwrap_or(tr.wobble_mm);
                tr.classify();
                self.settings.track_max_mm = tr.max_mm;
                self.settings.track_wobble_mm = tr.wobble_mm;
                self.save_settings();
            }
            EngineCmd::SetRange { lo_mm, hi_mm, auto } => {
                let s = &mut self.settings;
                s.range_lo_mm = lo_mm.unwrap_or(s.range_lo_mm);
                if let Some(hi) = hi_mm {
                    s.range_hi_mm = hi.is_finite().then_some(hi);
                }
                s.range_auto = auto.unwrap_or(s.range_auto);
                self.save_settings();
            }
            EngineCmd::SetPalette(p) => {
                self.settings.palette = p;
                self.save_settings();
            }
            EngineCmd::SetAvgSamples(k) => {
                let k = k.clamp(1, AVG_MAX as u32);
                self.pipe.set_avg_samples(k as usize);
                self.settings.avg_samples = k;
                self.save_settings();
            }
            EngineCmd::SetRawView(v) => {
                self.settings.raw_view = v;
                self.save_settings();
            }
            EngineCmd::Flash(text, secs) => self.flash(&text, secs),
            EngineCmd::TareStart(mode, reply) => {
                let _ = reply.send(self.tare_start(mode, now, wall));
            }
            EngineCmd::TareCancel(reply) => {
                let text = if self.pipe.tare_test.is_some() {
                    self.pipe.tare_cancel();
                    self.tare_run = None;
                    self.set_empty(false);
                    "tare test cancelled · nothing changed"
                } else {
                    "no tare test is running"
                };
                self.tare_line(text, wall);
                let _ = reply.send(text.to_string());
            }
            EngineCmd::TareToggle(on, reply) => {
                self.pipe.set_tare_on(on);
                self.tare_saved();
                let text = if on {
                    "tare ON"
                } else {
                    "tare OFF · every zone uses the belt height"
                };
                self.tare_line(text, wall);
                let _ = reply.send(text.to_string());
            }
            EngineCmd::TareEdit {
                sensor,
                zone,
                mm,
                reply,
            } => {
                let text = self.tare_edit(sensor, zone, mm);
                self.tare_line(&text, wall);
                let _ = reply.send(text);
            }
            EngineCmd::TareUndo(reply) => {
                let text = if self.pipe.tare_undo() {
                    self.tare_saved();
                    "undone · previous tare back"
                } else {
                    "nothing to undo"
                };
                self.tare_line(text, wall);
                let _ = reply.send(text.to_string());
            }
            EngineCmd::TareClear(reply) => {
                let res = self.pipe.res;
                let text = if self.pipe.tare_clear() {
                    self.tare_saved();
                    format!("{res}x{res} tare cleared (UNDO brings it back)")
                } else {
                    format!("no {res}x{res} tare to clear")
                };
                self.tare_line(&text, wall);
                let _ = reply.send(text);
            }
            EngineCmd::SpikeReset => {
                self.pipe.filter.reset_stats_at(now);
                self.stats_since = wall;
                self.spike_note = "counters reset".into();
            }
            EngineCmd::SpikeData(reply) => {
                let _ = reply.send(self.spike_data(now));
            }
            EngineCmd::DashboardData(range, reply) => {
                let _ = reply.send(self.dashboard_data(&range, now, wall));
            }
            EngineCmd::ExportData(period, reply) => {
                let _ = reply.send(self.export_data(&period, wall));
            }
            EngineCmd::ExportCsv(period, reply) => {
                let _ = reply.send(self.export_csv(&period, now, wall));
            }
            EngineCmd::ExportSpikeCsv(reply) => {
                let _ = reply.send(self.export_spike_csv(wall));
            }
            EngineCmd::ExportVolumeCsv(reply) => {
                let _ = reply.send(self.export_volume_csv(wall));
            }
            EngineCmd::RecordingStart(reply) => {
                let _ = reply.send(self.start_recording(now, wall));
            }
            EngineCmd::RecordingStop(reply) => {
                let _ = reply.send(self.stop_recording(wall));
            }
            EngineCmd::SavePng(bytes, reply) => {
                let _ = reply.send(self.save_png(&bytes, wall));
            }
            EngineCmd::Stop => self.shutdown(),
        }
    }

    /// New belt height and spacing; ignored where the pipeline refuses them.
    fn set_geometry(&mut self, h_mm: f64, spacing_mm: f64) {
        self.pipe.set_geometry(h_mm, spacing_mm);
        let geo = &self.pipe.geo;
        if (geo.h_mm, geo.spacing_mm) != (h_mm, spacing_mm) {
            return;
        }
        if let Some(demo) = &self.demo_geo
            && !demo.set(self.pipe.n, self.pipe.res, h_mm, spacing_mm)
        {
            self.log
                .warn("the simulated belt cannot take this geometry; it keeps the old one");
        }
        self.settings.belt_height_mm = h_mm;
        self.settings.spacing_mm = spacing_mm;
        self.save_settings();
    }

    /// Starts a tare test; frames still waiting belong to the time before it.
    fn tare_start(&mut self, mode: TestMode, now: f64, wall: NaiveDateTime) -> String {
        self.drain_reader(now);
        self.pipe.tare_start(mode, now);
        self.tare_run = Some(TareRun { mode, t0: now });
        self.set_empty(true);
        let what = match mode {
            TestMode::Seconds(s) => {
                self.settings.tare_duration = s;
                self.settings.tare_duration_mode =
                    mining_sentry_core::settings::DurationMode::Seconds;
                format!("{s} s")
            }
            TestMode::Frames(k) => {
                self.settings.tare_duration = f64::from(k);
                self.settings.tare_duration_mode =
                    mining_sentry_core::settings::DurationMode::Frames;
                format!("{k} frames per sensor")
            }
        };
        self.save_settings();
        let text = format!("> TARE TEST {what} · keep the belt EMPTY");
        self.tare_line(&text, wall);
        text
    }

    /// Sets one zone's tare; the reply is the terminal line.
    fn tare_edit(&mut self, sensor: usize, zone: usize, mm: Option<f32>) -> String {
        let res = self.pipe.res;
        if sensor >= self.pipe.n || zone >= res * res {
            return "! no such zone".into();
        }
        let unit = self.settings.units;
        let u = unit.name();
        let (r, c) = (zone / res + 1, zone % res + 1);
        if let Some(v) = mm
            && !(10.0..=10000.0).contains(&v)
        {
            let fmt = |mm: f64| mining_sentry_core::status::fmt_in(mm, unit);
            return format!(
                "! '{}' is not a distance ({}..{} {u})",
                fmt(f64::from(v)),
                fmt(10.0),
                fmt(10000.0)
            );
        }
        self.pipe.tare_edit(sensor, zone, mm);
        self.tare_saved();
        let val = match mm {
            None => "not set (belt height)".to_string(),
            Some(v) => format!("{} {u}", length_text(f64::from(v), unit, None)),
        };
        format!("S{} R{r} C{c} = {val}", sensor + 1)
    }
}

/// Every message waiting in `rx` (those there when the drain starts, and one more), and
/// whether the source has ended (its sender is gone and nothing is left).
fn take_messages(rx: &Receiver<ReaderMsg>) -> (Vec<ReaderMsg>, bool) {
    let waiting = rx.len();
    let mut msgs = Vec::with_capacity(waiting + 1);
    for _ in 0..waiting {
        match rx.try_recv() {
            Ok(m) => msgs.push(m),
            Err(_) => break,
        }
    }
    let gone = match rx.try_recv() {
        Ok(m) => {
            msgs.push(m);
            false
        }
        Err(TryRecvError::Empty) => false,
        Err(TryRecvError::Disconnected) => true,
    };
    (msgs, gone)
}

/// Writes both files of a recording through to the disk cache.
fn flush(r: &mut Recording) -> std::io::Result<()> {
    r.frames.flush()?;
    r.kpi.flush()
}

/// A link that is not connected.
fn not_connected(text: &str) -> LinkState {
    LinkState {
        text: text.to_string(),
        ok: false,
        demo: false,
        replay: false,
    }
}
