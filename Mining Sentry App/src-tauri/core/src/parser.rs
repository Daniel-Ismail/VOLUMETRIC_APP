//! Parser for the firmware console: the PRINTF_SENSOR_OUTPUT frame blocks,
//! the belt speed line and the mode banners.
//!
//! The console looks like this, one frame per sensor:
//!
//! ```text
//! Sensor 1 results:
//!   780   778   776   774   772   770   768   766
//!   ... (one row per line, 4 or 8 rows of 4 or 8 values in mm)
//! BELT SPEED: 412.0 mm/s +/- 18.5
//! ==== STATUS PAGE ====
//! ```
//!
//! The behaviour follows the Python viewer line for line, including the way
//! a frame cut short by a blank line or by other text is counted as bad.

use std::sync::LazyLock;

use regex::Regex;

// Whitespace in these patterns is spelled `[\s\x1C-\x1F]` because the viewer's
// regexes, `str.strip` and `str.split` treat the ASCII separators 0x1C to 0x1F
// as whitespace as well, and `\s` alone does not cover them here.
//
// Digits are spelled `[0-9]`: the firmware only ever sends ASCII digits, and
// `\d` would also accept other Unicode digits that the number parsers reject.
static HEADER: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"Sensor[\s\x1C-\x1F]+([0-9]+)[\s\x1C-\x1F]+results:").unwrap());
static ROW: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^-?[0-9]+(?:[\s\x1C-\x1F]+-?[0-9]+)*$").unwrap());
static SPEED: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"(?i)belt[\s\x1C-\x1F]*speed[\s\x1C-\x1F]*[:=][\s\x1C-\x1F]*(-?[0-9]*\.?[0-9]+)[\s\x1C-\x1F]*mm/s(?:[\s\x1C-\x1F]*(?:\+/-|±)[\s\x1C-\x1F]*([0-9]*\.?[0-9]+))?",
    )
    .unwrap()
});

/// Mode banners, checked in this order as plain substrings.
const BANNERS: [(&str, Mode); 3] = [
    ("==== SENSOR OUTPUT", Mode::SensorOutput),
    ("==== STATUS PAGE", Mode::StatusPage),
    ("==== SILENT", Mode::Silent),
];

/// A line still waiting for its newline is dropped once it grows past this
/// many bytes: without newlines the input is garbage (wrong baud rate, noise).
const MAX_PARTIAL: usize = 4096;

/// One complete frame of a sensor.
#[derive(Debug, Clone, PartialEq)]
pub struct Frame {
    /// The sensor number as the board sends it, from 1 (S1); 0 is possible on a
    /// garbled header. The rest of the core numbers sensors from 0: see
    /// [`Frame::index`].
    pub sensor: u8,
    /// Rows and columns of the frame (4 or 8).
    pub res: u8,
    /// Distances in mm, row-major, `res * res` long.
    pub values: Vec<f32>,
}

impl Frame {
    /// The sensor's index from 0, as the filter and the tare use it, when the
    /// board's number is one of 1..=`n`; `None` otherwise.
    pub fn index(&self, n: usize) -> Option<usize> {
        let s = usize::from(self.sensor);
        (1..=n).contains(&s).then(|| s - 1)
    }
}

/// Console mode of the board, as announced by its banners.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Mode {
    /// Nothing heard from the board yet.
    Waiting,
    SensorOutput,
    StatusPage,
    Silent,
}

impl Mode {
    /// The name shown in the interface.
    pub fn name(self) -> &'static str {
        match self {
            Mode::Waiting => "WAITING FOR DATA",
            Mode::SensorOutput => "SENSOR OUTPUT",
            Mode::StatusPage => "STATUS PAGE",
            Mode::Silent => "SILENT",
        }
    }
}

/// Something the parser recognised on the console.
#[derive(Debug, Clone, PartialEq)]
pub enum Event {
    Frame(Frame),
    /// Belt speed measured by the board, with its spread when the board gives one.
    Speed {
        mm_s: f64,
        spread: Option<f64>,
    },
    Mode(Mode),
}

/// A frame whose header has been seen and whose rows are still coming.
struct OpenFrame {
    /// `None` when the header names a sensor number above 255: its rows are
    /// consumed like any other frame's, but the frame cannot be reported.
    sensor: Option<u8>,
    /// Length of the first row, 0 before it arrives.
    width: usize,
    values: Vec<f32>,
}

/// Line parser for the firmware console.
pub struct FrameParser {
    /// Frames cut short: a blank line, other text, a new header or a row of
    /// the wrong length before the frame was complete.
    pub bad_frames: u32,
    open: Option<OpenFrame>,
    partial: Vec<u8>,
}

impl Default for FrameParser {
    fn default() -> Self {
        FrameParser::new()
    }
}

/// Whitespace as the viewer's `str.strip` and `str.split` see it.
fn is_space(c: char) -> bool {
    c.is_whitespace() || ('\x1C'..='\x1F').contains(&c)
}

/// Bytes decoded the way the viewer decodes the serial port: ASCII, with every
/// byte above 0x7F replaced by U+FFFD.
fn decode(head: &[u8], tail: &[u8]) -> String {
    head.iter()
        .chain(tail)
        .map(|&b| {
            if b.is_ascii() {
                char::from(b)
            } else {
                '\u{FFFD}'
            }
        })
        .collect()
}

/// A token accepted by the row pattern, as the f32 the viewer stores.
fn row_value(token: &str) -> f32 {
    // Cannot fail on `-?[0-9]+`; an absurdly long number becomes infinite.
    // Adding 0.0 turns "-0" into 0.0, as the viewer's integer conversion does.
    token.parse::<f64>().unwrap_or(f64::NAN) as f32 + 0.0
}

impl FrameParser {
    pub fn new() -> Self {
        FrameParser {
            bad_frames: 0,
            open: None,
            partial: Vec::new(),
        }
    }

    /// Parses one console line (a trailing `\r\n` is allowed).
    pub fn feed_line(&mut self, line: &str) -> Option<Event> {
        let line = line.trim_matches(is_space);

        if let Some(caps) = HEADER.captures(line) {
            if self.open.is_some() {
                self.count_bad_frame();
            }
            self.open = Some(OpenFrame {
                sensor: caps.get(1).and_then(|m| m.as_str().parse().ok()),
                width: 0,
                values: Vec::new(),
            });
            return None;
        }

        if let Some(frame) = self.open.as_mut() {
            if !line.is_empty() && ROW.is_match(line) {
                let tokens = || line.split(is_space).filter(|t| !t.is_empty());
                let n = tokens().count();
                if !(n == 4 || n == 8) || (frame.width != 0 && n != frame.width) {
                    self.abort();
                    return None;
                }
                frame.width = n;
                frame.values.extend(tokens().map(row_value));
                if frame.values.len() == n * n {
                    let done = self.open.take()?;
                    return done.sensor.map(|sensor| {
                        Event::Frame(Frame {
                            sensor,
                            res: n as u8,
                            values: done.values,
                        })
                    });
                }
                return None;
            }
            // A blank line or other text cuts the frame; the line itself may
            // still be a speed line or a banner.
            self.abort();
        }

        if let Some(caps) = SPEED.captures(line) {
            let mm_s = caps
                .get(1)
                .and_then(|m| m.as_str().parse().ok())
                .unwrap_or(f64::NAN);
            let spread = caps.get(2).and_then(|m| m.as_str().parse().ok());
            return Some(Event::Speed { mm_s, spread });
        }

        BANNERS
            .iter()
            .find(|(key, _)| line.contains(key))
            .map(|&(_, mode)| Event::Mode(mode))
    }

    /// Parses a chunk of bytes from the serial port. Complete lines go through
    /// [`FrameParser::feed_line`], their events into `out` and every non-blank
    /// line into `raw`; an unfinished line is kept for the next call.
    pub fn feed_bytes(&mut self, bytes: &[u8], out: &mut Vec<Event>, raw: &mut Vec<String>) {
        let mut rest = bytes;
        while let Some(i) = rest.iter().position(|&b| b == b'\n') {
            let line = decode(&self.partial, &rest[..i]);
            self.partial.clear();
            rest = &rest[i + 1..];
            let line = line.trim_end_matches(['\r', '\n']);
            if !line.trim_matches(is_space).is_empty() {
                raw.push(line.to_string());
            }
            out.extend(self.feed_line(line));
        }
        if self.partial.len() + rest.len() > MAX_PARTIAL {
            self.partial.clear();
        } else {
            self.partial.extend_from_slice(rest);
        }
    }

    /// Drops the unfinished line kept by [`FrameParser::feed_bytes`], as a new connection
    /// starts with an empty buffer; a frame in progress and the counters are kept.
    pub fn clear_partial(&mut self) {
        self.partial.clear();
    }

    fn abort(&mut self) {
        self.count_bad_frame();
        self.open = None;
    }

    fn count_bad_frame(&mut self) {
        self.bad_frames = self.bad_frames.saturating_add(1);
    }
}
