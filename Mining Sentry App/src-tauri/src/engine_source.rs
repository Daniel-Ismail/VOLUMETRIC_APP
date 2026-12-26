//! The source of the engine: connecting one (the simulated belt, a replay, a serial port,
//! or the preferred port once one appears), and draining its channel into the pipeline each
//! tick.

use std::time::Duration;

use chrono::{NaiveDateTime, TimeDelta};
use crossbeam_channel::{Receiver, TryRecvError};
use mining_sentry_core::history::{VOLUME_LOG_DAYS, VolumeLog};
use mining_sentry_core::parser::Event;
use mining_sentry_core::status::LinkState;

use crate::engine::{DRAIN_FRAMES_MAX, Engine, EngineEvent, SourceSpec, local_now};
use crate::sources::{
    Clock, DemoSource, Reader, ReaderMsg, ReplaySource, SerialSource, SourceKind, list_ports,
    pick_default,
};
use crate::store::StoreHandle;

/// While no serial port is found, the ports are listed again this often (s).
const PORT_RETRY_S: f64 = 2.0;
/// How long the restore of the total waits for the rows still on their way to the database.
const FLUSH_LIMIT: Duration = Duration::from_secs(2);
/// A finished replay's thread is waited for this long (s) after its last frame.
const FINISH_WAIT_S: f64 = 1.0;

impl Engine {
    /// Takes every message waiting in `rx` and hands it to the pipeline; returns the frames
    /// dropped because there were more than [`DRAIN_FRAMES_MAX`].
    pub fn drain(&mut self, rx: &Receiver<ReaderMsg>) -> u64 {
        let (msgs, _) = take_messages(rx);
        self.apply_messages(msgs)
    }

    /// Drains the running source; a source whose thread has ended, or a finished replay
    /// after [`FINISH_WAIT_S`], is stopped and dropped (its picture stays).
    pub(crate) fn drain_reader(&mut self, now: f64) {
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
            ReaderMsg::Link(link) => self.set_link(link, wall),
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

    /// The link's new state; one that turns ok is an event.
    fn set_link(&mut self, link: LinkState, wall: NaiveDateTime) {
        if link != self.link {
            self.log.info(&format!("link: {}", link.text));
            self.emit(EngineEvent::Link(link.clone()));
        }
        if link.ok && !self.link.ok {
            self.event("source", &link.text, wall);
        }
        self.link = link;
    }

    /// Stops and drops the running source.
    pub(crate) fn end_reader(&mut self) {
        if let Some(reader) = self.reader.take() {
            reader.stop();
        }
        self.finishing = None;
        self.demo_geo = None;
    }

    /// Connects a new source: the old one is stopped, a running tare test is cancelled, the
    /// pipeline forgets what it received and the outlier statistics count from now; the
    /// motion and the tracking are kept, the trend history starts afresh, and the open warning
    /// spans end. The running minute is
    /// kept from one serial port to the next only, so that no row mixes simulated or replayed
    /// material with the real one.
    /// The total is kept too, except that a serial port brings its stored one back.
    pub(crate) fn connect(&mut self, spec: SourceSpec, now: f64, wall: NaiveDateTime) {
        self.end_reader();
        self.end_spans(wall);
        self.drop_second();
        if self.simulated() || matches!(spec, SourceSpec::Demo | SourceSpec::Replay(_)) {
            self.drop_minute();
            self.pipe.forget_figures();
        }
        if self.pipe.tare_test.is_some() {
            self.tare_line("tare test cancelled · nothing changed", wall);
        }
        self.tare_run = None;
        self.waiting_port = None;
        self.pipe.connect_reset(now);
        self.pipe.hist.clear();
        self.stats_since = wall;
        self.bad_base = self.bad_base.saturating_add(self.bad_last);
        self.bad_last = 0;
        self.last_note = None;
        self.set_link(not_connected("NOT CONNECTED"), wall);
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
                        self.set_link(not_connected("NO COM PORT FOUND"), wall);
                        self.waiting_port = Some((baud, now));
                        let before = self.kind.replace(SourceKind::Serial);
                        self.store = self.store_serial.clone();
                        self.reset_history(SourceKind::Serial, wall);
                        self.restore_total(before, wall);
                        self.emit(EngineEvent::SourceChanged(SourceKind::Serial));
                    }
                },
            },
        }
    }

    fn begin_serial(&mut self, port: String, baud: u32, wall: NaiveDateTime) {
        self.set_link(not_connected(&format!("{port} · connecting")), wall);
        let reader = Reader::start(Box::new(SerialSource::new(port, baud)));
        self.begin(SourceKind::Serial, reader, wall);
    }

    /// The source `reader` runs: the store and the volume history follow (only a serial
    /// port writes, and only its minutes are kept with the database's).
    fn begin(&mut self, kind: SourceKind, reader: Reader, wall: NaiveDateTime) {
        self.reader = Some(reader);
        let before = self.kind.replace(kind);
        self.store = if kind == SourceKind::Serial {
            self.store_serial.clone()
        } else {
            StoreHandle::disabled()
        };
        self.reset_history(kind, wall);
        if kind == SourceKind::Serial {
            self.restore_total(before, wall);
        }
        self.emit(EngineEvent::SourceChanged(kind));
    }

    /// Takes over the total the database holds since the saved start. A start after `wall`
    /// (the clock was set back) gives way to an empty total from `wall` on, and a daily reset
    /// changed after `wall` counts as changed at `wall`. Without a database the total goes on
    /// from one serial port to the next; `before`, the source until now, takes its own with it
    /// when it was the simulated belt or a replay.
    pub(crate) fn restore_total(&mut self, before: Option<SourceKind>, wall: NaiveDateTime) {
        if self.settings.daily_reset_since.is_some_and(|t| t > wall) {
            self.settings.daily_reset_since = Some(wall);
            self.save_settings();
        }
        let Some(since) = self.settings.total_since else {
            return;
        };
        if since > wall {
            self.settings.total_since = Some(wall);
            self.save_settings();
            self.pipe.reset_total(wall);
        } else if let Some(db) = &self.db {
            if !self.store_serial.flush(FLUSH_LIMIT) {
                self.log
                    .warn("the last rows are not in the database yet: the total may lack them");
            }
            match db.sum_since(since) {
                Ok((m3, live_s)) => self.pipe.integrator.restore(m3 * 1e9, live_s, since),
                Err(e) => {
                    self.log.warn(&format!("could not read the total: {e}"));
                    return;
                }
            }
        } else {
            let from = match before {
                Some(SourceKind::Demo) => "DEMO",
                Some(SourceKind::Replay) => "REPLAY",
                Some(SourceKind::Serial) => {
                    self.log
                        .warn("no database: total kept across the reconnect");
                    return;
                }
                None => return,
            };
            self.log.warn(&format!(
                "no database: total restarted at the switch from {from}"
            ));
            self.pipe.reset_total(wall);
        }
        self.last_total_mm3 = self.pipe.integrator.total_mm3;
    }

    /// Starts the volume history afresh for a source of `kind`, so that simulated or
    /// replayed minutes never mix with the real ones: empty for the simulated belt and a
    /// replay, the database's minutes of the last 31 days for a serial port (read again at
    /// every connect).
    pub(crate) fn reset_history(&mut self, kind: SourceKind, wall: NaiveDateTime) {
        self.vlog = VolumeLog {
            rows: Vec::new(),
            version: self.vlog.version + 1,
        };
        self.vlog_starts += 1;
        if kind != SourceKind::Serial {
            return;
        }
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
    pub(crate) fn retry_port(&mut self, now: f64, wall: NaiveDateTime) {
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

/// A link that is not connected.
pub(crate) fn not_connected(text: &str) -> LinkState {
    LinkState {
        text: text.to_string(),
        ok: false,
        demo: false,
        replay: false,
    }
}
