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
//!
//! The engine's methods are spread over a few files: the source and its drain in
//! `engine_source.rs`, the tare in `engine_tare.rs`, recording in `engine_rec.rs`, the
//! snapshot and the data of the dashboard and the spike monitor in `engine_data.rs`, and the
//! export actions in [`crate::exports`].

use std::collections::VecDeque;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use arc_swap::ArcSwap;
use chrono::{Local, NaiveDate, NaiveDateTime};
use crossbeam_channel::{Receiver, RecvTimeoutError, Sender, TrySendError};
use mining_sentry_core::filter::{FillMode, FilterSettings};
use mining_sentry_core::flow::MinuteRow;
use mining_sentry_core::history::VolumeLog;
use mining_sentry_core::pipeline::{AVG_MAX, Pipeline, RENDER_FPS};
use mining_sentry_core::settings::{Palette, RawView, Settings, SpeedMode};
use mining_sentry_core::status::LinkState;
use mining_sentry_core::tare::{Tare, TestMode};
use mining_sentry_core::track::TrackState;
use mining_sentry_core::units::{TimeBase, Unit, length_text};
use serde::Serialize;
use serde_json::{Map, Value};

use crate::args::Args;
use crate::engine_rec::Recording;
use crate::engine_source::not_connected;
use crate::logging::Logger;
use crate::paths::AppPaths;
use crate::settings_file::save_settings;
use crate::snapshot::empty;
use crate::sources::{Clock, DemoGeometry, Reader, SourceKind};
use crate::store::{SecondRow, Store, StoreHandle, StoreMsg};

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
/// How long [`EngineHandle::request`] waits for a reply.
const REPLY_LIMIT: Duration = Duration::from_secs(2);
/// How long [`EngineHandle::stop`] waits for the thread.
const STOP_LIMIT: Duration = Duration::from_secs(3);
/// Lines kept in the tare terminal.
pub(crate) const TARE_LOG_LINES: usize = 10;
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
    /// Settings-file keys and values to take, each checked as the file is; the engine follows
    /// every value that changed, saves the file once and replies.
    SettingsPatch(Value, Sender<SettingsReply>),
    Stop,
}

/// The settings after a patch, and the patch's keys that were not taken (their stored values
/// are kept).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct SettingsReply {
    pub settings: Value,
    pub rejected: Vec<String>,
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

/// Figures that several outputs show alike.
pub(crate) struct LiveFigures {
    /// The measured belt speed while the motion is fresh.
    pub(crate) measured_mms: Option<f64>,
    /// The load centre's offset from the reference; None with nothing on the belt.
    pub(crate) offset_mm: Option<f64>,
    /// The flow while it is counted, else 0.
    pub(crate) flow_mm3s: f64,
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
    pub(crate) log: Logger,
    pub(crate) mesh: usize,
    pub(crate) pipe: Pipeline,
    pub(crate) vlog: VolumeLog,
    pub(crate) link: LinkState,
    pub(crate) kind: Option<SourceKind>,
    pub(crate) last_note: Option<String>,
    pub(crate) reader: Option<Reader>,
    pub(crate) demo_geo: Option<DemoGeometry>,
    pub(crate) finishing: Option<f64>,
    pub(crate) waiting_port: Option<(u32, f64)>,
    pub(crate) store_serial: StoreHandle,
    pub(crate) store: StoreHandle,
    pub(crate) db: Option<Store>,
    pub(crate) next_rec_id: i64,
    pub(crate) bad_base: u32,
    pub(crate) bad_last: u32,
    pub(crate) dropped_frames: u64,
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

    /// The volume history the dashboard and the exports read.
    pub fn volume_log(&self) -> &VolumeLog {
        &self.vlog
    }

    /// Frames dropped because a drain held more than [`DRAIN_FRAMES_MAX`].
    pub fn dropped_frames(&self) -> u64 {
        self.dropped_frames
    }

    /// The figures the second's row, the recording, the snapshot and the export share at
    /// `now`, computed in one place.
    pub(crate) fn live_figures(&self, now: f64) -> LiveFigures {
        let p = &self.pipe;
        let m = &p.motion;
        let off = p.track.offset_mm();
        LiveFigures {
            measured_mms: (m.fresh(now) && m.speed_mms.is_finite()).then_some(m.speed_mms),
            offset_mm: off.is_finite().then_some(off),
            flow_mm3s: if p.running() { p.flow_mm3s } else { 0.0 },
        }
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
        let live = self.live_figures(now);
        let p = &self.pipe;
        let running = p.running();
        let total = p.integrator.total_mm3;
        let vol = if total >= self.last_total_mm3 {
            total - self.last_total_mm3
        } else {
            total
        };
        self.last_total_mm3 = total;
        self.store.send(StoreMsg::Second(SecondRow {
            t_wall: wall,
            flow_mm3s: live.flow_mm3s,
            speed_mms: p.speed.used(),
            vol_mm3: vol,
            live: running,
            centre_mm: live.offset_mm,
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

    // ---- Output ----

    /// A footer message for `secs` seconds.
    pub(crate) fn flash(&mut self, text: &str, secs: f64, now: f64) {
        self.flash = Some((text.to_string(), now + secs));
    }

    pub(crate) fn toast(&self, text: &str, tone: &str) {
        self.emit(EngineEvent::Toast {
            text: text.to_string(),
            tone: tone.to_string(),
            ms: 4000,
        });
    }

    /// Hands `event` to the interface; when it does not keep up, the oldest waiting event
    /// gives way, so the newest link and source are never lost.
    pub(crate) fn emit(&self, event: EngineEvent) {
        if let Err(TrySendError::Full(event)) = self.events_tx.try_send(event) {
            let _ = self.events_rx.try_recv();
            let _ = self.events_tx.try_send(event);
        }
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
                self.flash("total reset", FLASH_S, now);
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
                self.flash(&text, FLASH_S, now);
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
                self.flash(text, FLASH_MODE_S, now);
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
            EngineCmd::Flash(text, secs) => self.flash(&text, secs, now),
            EngineCmd::SettingsPatch(patch, reply) => {
                let _ = reply.send(self.settings_patch(&patch, now));
            }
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
                let _ = reply.send(self.save_png(&bytes, now, wall));
            }
            EngineCmd::Stop => self.shutdown(),
        }
    }

    /// New belt height and spacing; ignored where the pipeline refuses them.
    fn set_geometry(&mut self, h_mm: f64, spacing_mm: f64) {
        if self.apply_geometry(h_mm, spacing_mm) {
            self.settings.belt_height_mm = h_mm;
            self.settings.spacing_mm = spacing_mm;
            self.save_settings();
        }
    }

    /// Gives the pipeline and the simulated belt a new belt height and spacing; false when the
    /// pipeline refuses them.
    fn apply_geometry(&mut self, h_mm: f64, spacing_mm: f64) -> bool {
        self.pipe.set_geometry(h_mm, spacing_mm);
        let geo = &self.pipe.geo;
        if (geo.h_mm, geo.spacing_mm) != (h_mm, spacing_mm) {
            return false;
        }
        if let Some(demo) = &self.demo_geo
            && !demo.set(self.pipe.n, self.pipe.res, h_mm, spacing_mm)
        {
            self.log
                .warn("the simulated belt cannot take this geometry; it keeps the old one");
        }
        true
    }

    /// Takes the keys of `patch` one by one, each as the settings file is read; a key whose
    /// value is not taken in full is rejected and leaves its stored value as it was. Then
    /// follows every value that changed as its own command does, saves the file once (when
    /// anything changed) and returns the settings with the rejected keys.
    fn settings_patch(&mut self, patch: &Value, now: f64) -> SettingsReply {
        let before = self.settings.clone();
        let mut next = before.clone();
        let mut rejected = Vec::new();
        for (key, value) in patch.as_object().into_iter().flatten() {
            let mut one = Map::new();
            one.insert(key.clone(), value.clone());
            let mut trial = next.clone();
            if trial.apply_patch(&Value::Object(one)).is_empty() {
                next = trial;
            } else {
                rejected.push(key.clone());
            }
        }
        if (next.belt_height_mm, next.spacing_mm) != (before.belt_height_mm, before.spacing_mm)
            && !self.apply_geometry(next.belt_height_mm, next.spacing_mm)
        {
            next.belt_height_mm = before.belt_height_mm;
            next.spacing_mm = before.spacing_mm;
            for key in ["belt_height", "spacing"] {
                if patch.get(key).is_some() && !rejected.iter().any(|k| k == key) {
                    rejected.push(key.to_string());
                }
            }
        }
        if next.speed_mms != before.speed_mms {
            self.pipe.set_speed(next.speed_mms);
        }
        if next.speed_mode != before.speed_mode {
            let text = self.pipe.set_speed_mode(next.speed_mode, now);
            self.flash(text, FLASH_MODE_S, now);
        }
        if next.density_kgm3 != before.density_kgm3 {
            self.pipe.set_density(next.density_kgm3);
        }
        if (next.fill_mode, next.fill_around) != (before.fill_mode, before.fill_around) {
            let mut fs: FilterSettings = self.pipe.filter_settings;
            fs.fill = next.fill_mode;
            fs.around = next.fill_around;
            self.pipe.set_filter(fs);
        }
        let tr = &mut self.pipe.track;
        if (next.track_max_mm, next.track_wobble_mm, next.track_ref_mm)
            != (tr.max_mm, tr.wobble_mm, tr.ref_mm)
        {
            tr.max_mm = next.track_max_mm;
            tr.wobble_mm = next.track_wobble_mm;
            tr.ref_mm = next.track_ref_mm;
            tr.classify();
        }
        if next.avg_samples != before.avg_samples {
            self.pipe.set_avg_samples(next.avg_samples as usize);
        }
        if next.tare != before.tare {
            // Checked as at start; the file keeps the tare as the pipeline took it.
            self.pipe.tare = Tare::from_json(&next.tare, self.pipe.n, self.pipe.res);
            next.tare = self.pipe.tare.to_json();
        }
        if next.tare != before.tare || next.tare_on != before.tare_on {
            self.pipe.set_tare_on(next.tare_on);
        }
        self.settings = next;
        if self.settings != before {
            self.save_settings();
        }
        SettingsReply {
            settings: self.settings.to_json(),
            rejected,
        }
    }
}
