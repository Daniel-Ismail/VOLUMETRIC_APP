//! The serial port (viewer `SerialSource`): opens the port, reads it with a short timeout and
//! feeds the bytes to the parser; on any error it reports the port and reconnects every second
//! until stopped.

use std::io::{ErrorKind, Read};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use crossbeam_channel::Sender;
use mining_sentry_core::parser::FrameParser;
use serialport::{DataBits, FlowControl, Parity, StopBits};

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
        let mut buf = vec![0u8; READ_BUFFER];
        let mut events = Vec::new();
        let mut raw = Vec::new();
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
                Err(_) => {
                    if !send(&tx, self.link(SERIAL_ERROR_NAME, false)) || wait(&stop, RETRY_S) {
                        return;
                    }
                    continue;
                }
            };
            if !send(&tx, self.link(self.baud, true)) {
                return;
            }
            while !stop.load(Ordering::Relaxed) {
                let n = match port.read(&mut buf) {
                    Ok(n) => n,
                    Err(e)
                        if matches!(
                            e.kind(),
                            ErrorKind::TimedOut | ErrorKind::WouldBlock | ErrorKind::Interrupted
                        ) =>
                    {
                        0
                    }
                    Err(_) => {
                        drop(port);
                        if !send(&tx, self.link(SERIAL_ERROR_NAME, false)) || wait(&stop, RETRY_S) {
                            return;
                        }
                        break;
                    }
                };
                if n == 0 {
                    continue;
                }
                let now = Clock::now();
                parser.feed_bytes(&buf[..n], &mut events, &mut raw);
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
