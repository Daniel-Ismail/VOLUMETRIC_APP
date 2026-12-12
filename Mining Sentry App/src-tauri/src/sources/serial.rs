//! The serial port (viewer `SerialSource`): opens the port, reads it with a short timeout and
//! feeds the bytes to the parser; on any error it reports the port and reconnects every second
//! until stopped.

use std::io::ErrorKind;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use crossbeam_channel::Sender;
use mining_sentry_core::parser::FrameParser;
use serialport::{DataBits, FlowControl, Parity, SerialPort, StopBits};

use super::{Clock, ReaderMsg, Source, SourceKind, link, send, wait};

/// The name shown after the port when opening or reading it fails. The viewer shows the
/// class name of the exception, and pyserial raises `SerialException` for every failure to
/// open, read or query a port (a missing port and a port in use included; the operating
/// system's reason is only in the message).
pub const SERIAL_ERROR_NAME: &str = "SerialException";

/// Read timeout: a stop request is noticed within this time.
const READ_TIMEOUT: Duration = Duration::from_millis(50);
/// Pause before the next attempt after an error, seconds.
const RETRY_S: f64 = 1.0;
/// Bytes read at most at once.
const READ_BUFFER: usize = 4096;

/// A serial port at a baud rate, 8N1, no flow control; nothing is ever written to it.
pub struct SerialSource {
    port: String,
    baud: u32,
}

impl SerialSource {
    pub fn new(port: impl Into<String>, baud: u32) -> SerialSource {
        SerialSource {
            port: port.into(),
            baud,
        }
    }

    fn link(&self, what: impl std::fmt::Display, ok: bool) -> ReaderMsg {
        link(format!("{} \u{b7} {what}", self.port), ok, false, false)
    }
}

impl Source for SerialSource {
    fn kind(&self) -> SourceKind {
        SourceKind::Serial
    }

    fn run(self: Box<Self>, tx: Sender<ReaderMsg>, stop: Arc<AtomicBool>, _empty: Arc<AtomicBool>) {
        if !send(&tx, self.link("connecting", false)) {
            return;
        }
        let mut parser = FrameParser::new();
        let mut bad_sent = 0u32;
        let mut last_note: Option<String> = None;
        let mut buf = vec![0u8; READ_BUFFER];
        let mut events = Vec::new();
        let mut raw = Vec::new();
        // The error link, the reason in a note when it is new, then the pause before the next
        // attempt; false when the source is to end.
        let fail = |note: String, last_note: &mut Option<String>| -> bool {
            if !send(&tx, self.link(SERIAL_ERROR_NAME, false)) {
                return false;
            }
            if last_note.as_deref() != Some(note.as_str()) {
                if !send(&tx, ReaderMsg::Note(note.clone())) {
                    return false;
                }
                *last_note = Some(note);
            }
            !wait(&stop, RETRY_S)
        };
        while !stop.load(Ordering::Relaxed) {
            let opened = serialport::new(&self.port, self.baud)
                .data_bits(DataBits::Eight)
                .parity(Parity::None)
                .stop_bits(StopBits::One)
                .flow_control(FlowControl::None)
                .timeout(READ_TIMEOUT)
                .open();
            let mut port = match opened {
                Ok(port) => port,
                Err(e) => {
                    if !fail(
                        format!("{}: could not open: {e}", self.port),
                        &mut last_note,
                    ) {
                        return;
                    }
                    continue;
                }
            };
            // A new connection starts with an empty line buffer; a repeat of the last failure
            // is worth a new note.
            parser.clear_partial();
            last_note = None;
            if !send(&tx, self.link(self.baud, true)) {
                return;
            }
            while !stop.load(Ordering::Relaxed) {
                let now = match read_once(port.as_mut(), &mut buf) {
                    Ok(0) => continue,
                    Ok(n) => {
                        let now = Clock::now();
                        parser.feed_bytes(&buf[..n], &mut events, &mut raw);
                        now
                    }
                    Err(why) => {
                        drop(port);
                        if !fail(format!("{}: read failed: {why}", self.port), &mut last_note) {
                            return;
                        }
                        break;
                    }
                };
                for line in raw.drain(..) {
                    if !send(&tx, ReaderMsg::Raw(line)) {
                        return;
                    }
                }
                for event in events.drain(..) {
                    if !send(&tx, ReaderMsg::Event(event, now)) {
                        return;
                    }
                }
                if parser.bad_frames != bad_sent {
                    bad_sent = parser.bad_frames;
                    if !send(&tx, ReaderMsg::BadFrames(bad_sent)) {
                        return;
                    }
                }
            }
        }
    }
}

/// One pass of the viewer's read loop: the bytes waiting in the driver are queried first (on
/// Windows this fails once the device is gone), then up to a buffer is read with the timeout.
/// Ok(0) is a timeout; a read that reports readiness but returns no data is an error, as in
/// pyserial.
fn read_once(port: &mut dyn SerialPort, buf: &mut [u8]) -> Result<usize, String> {
    port.bytes_to_read().map_err(|e| e.to_string())?;
    match port.read(buf) {
        Ok(0) => Err("device reports readiness to read but returned no data".into()),
        Ok(n) => Ok(n),
        Err(e)
            if matches!(
                e.kind(),
                ErrorKind::TimedOut | ErrorKind::WouldBlock | ErrorKind::Interrupted
            ) =>
        {
            Ok(0)
        }
        Err(e) => Err(e.to_string()),
    }
}
