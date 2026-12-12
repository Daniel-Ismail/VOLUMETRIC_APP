//! Where frames come from: the serial port, the simulated belt or the replay of a recording,
//! each run by [`Reader`] on its own thread and delivering [`ReaderMsg`]s to the engine.

mod demo;
mod ports;
mod replay;
mod serial;

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, OnceLock};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use crossbeam_channel::{Receiver, Sender};
use mining_sentry_core::parser::Event;
use mining_sentry_core::status::LinkState;

pub use demo::{DemoGeometry, DemoSource};
pub use ports::{PortEntry, clean_description, list_ports, pick_default};
pub use replay::ReplaySource;
pub use serial::{SERIAL_ERROR_NAME, SerialSource};

/// The kind of a source.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SourceKind {
    Serial,
    Demo,
    Replay,
}

/// What a source delivers.
#[derive(Debug, Clone, PartialEq)]
pub enum ReaderMsg {
    /// A parsed event and the monotonic time ([`Clock::now`]) its bytes were received; every
    /// event decoded from one read shares that time.
    Event(Event, f64),
    /// A non-blank console line, for the raw-data panel.
    Raw(String),
    /// The state of the connection, for the link pill.
    Link(LinkState),
    /// Frames this source's parser has dropped since the source started (a running total,
    /// sent whenever it changes).
    BadFrames(u32),
    /// A detail for the log (written as a warning), such as the operating system's reason for
    /// a serial error. Sent when it changes, not on every retry.
    Note(String),
    /// The source has delivered everything it will deliver (the end of a replay). A link
    /// message may still follow.
    Finished,
}

/// The monotonic clock of the app.
pub struct Clock;

impl Clock {
    /// Seconds since the clock was first read in this process (monotonic).
    pub fn now() -> f64 {
        static START: OnceLock<Instant> = OnceLock::new();
        START.get_or_init(Instant::now).elapsed().as_secs_f64()
    }
}

/// A source of frames, run on the reader thread until `stop` is set or the receiver is gone.
pub trait Source: Send {
    fn kind(&self) -> SourceKind;
    /// Runs the source. `empty` is read by the simulated belt only: the belt runs empty while
    /// a tare test runs.
    fn run(self: Box<Self>, tx: Sender<ReaderMsg>, stop: Arc<AtomicBool>, empty: Arc<AtomicBool>);
}

/// How long [`Reader::stop`] waits for the thread to end.
const STOP_WAIT: Duration = Duration::from_secs(1);

/// The reader thread running one source.
pub struct Reader {
    rx: Receiver<ReaderMsg>,
    kind: SourceKind,
    stop: Arc<AtomicBool>,
    empty: Arc<AtomicBool>,
    handle: Option<JoinHandle<()>>,
}

impl Reader {
    /// Starts `source` on a new thread.
    pub fn start(source: Box<dyn Source>) -> Reader {
        let (tx, rx) = crossbeam_channel::unbounded();
        let kind = source.kind();
        let stop = Arc::new(AtomicBool::new(false));
        let empty = Arc::new(AtomicBool::new(false));
        let (s, e) = (stop.clone(), empty.clone());
        let handle = thread::Builder::new()
            .name("reader".into())
            .spawn(move || source.run(tx, s, e))
            .expect("could not start the reader thread");
        Reader {
            rx,
            kind,
            stop,
            empty,
            handle: Some(handle),
        }
    }

    /// The messages of the source.
    pub fn rx(&self) -> &Receiver<ReaderMsg> {
        &self.rx
    }

    pub fn kind(&self) -> SourceKind {
        self.kind
    }

    /// The simulated belt runs empty (a tare test runs) or carries its load again.
    pub fn set_empty(&self, on: bool) {
        self.empty.store(on, Ordering::Relaxed);
    }

    /// Asks the source to stop and waits up to one second for its thread to end. A thread still
    /// running then (a blocking read) is left to end on its own at its next timeout.
    pub fn stop(mut self) {
        self.stop.store(true, Ordering::Relaxed);
        if let Some(handle) = self.handle.take() {
            let end = Instant::now() + STOP_WAIT;
            while !handle.is_finished() && Instant::now() < end {
                thread::sleep(Duration::from_millis(5));
            }
            if handle.is_finished() {
                let _ = handle.join();
            }
        }
    }
}

impl Drop for Reader {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
    }
}

/// Sleeps `secs` seconds or until `stop` is set; true when stopped.
pub(crate) fn wait(stop: &AtomicBool, secs: f64) -> bool {
    let end = Instant::now() + Duration::from_secs_f64(secs.max(0.0));
    loop {
        if stop.load(Ordering::Relaxed) {
            return true;
        }
        let left = end.saturating_duration_since(Instant::now());
        if left.is_zero() {
            return false;
        }
        thread::sleep(left.min(Duration::from_millis(20)));
    }
}

/// Sends `msg`; false when the receiver is gone (the source should end).
pub(crate) fn send(tx: &Sender<ReaderMsg>, msg: ReaderMsg) -> bool {
    tx.send(msg).is_ok()
}

/// A link message.
pub(crate) fn link(text: String, ok: bool, demo: bool, replay: bool) -> ReaderMsg {
    ReaderMsg::Link(LinkState {
        text,
        ok,
        demo,
        replay,
    })
}

/// A non-blank line as the raw-data panel shows it (trailing CR/LF removed), None for a blank
/// one.
pub(crate) fn raw_line(line: &str) -> Option<ReaderMsg> {
    let line = line.trim_end_matches(['\r', '\n']);
    (!line.trim().is_empty()).then(|| ReaderMsg::Raw(line.to_string()))
}
