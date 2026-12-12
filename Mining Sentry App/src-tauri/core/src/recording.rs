//! Recordings and their replay (viewer `Recorder` and the file side of `ReplaySource`).
//!
//! A recording is two CSV files in the export folder: the frames file, one row per sensor
//! frame as the board sent it, and the key-figure file, about one row a second. This module
//! names the files and composes their rows; opening, writing and flushing the files is left
//! to the caller, which also supplies every wall time and monotonic time.
//!
//! A frames file plays back through the same text parser as the board: this module reads its
//! header and rows back into frames and paces them as the viewer does.

use chrono::NaiveDateTime;

use crate::history::g6;
use crate::parser::Frame;

/// The frames file's columns: `time, t_s, sensor, res`, then one per zone `d00` to `d63`.
/// Every frames file has all 68, whatever the resolution of its frames.
const FRAME_LEAD: [&str; 4] = ["time", "t_s", "sensor", "res"];

/// Value columns of the frames file (the zones of an 8x8 frame).
const FRAME_VALUES: usize = 64;

/// The key-figure file's columns.
const KPI_FIELDS: [&str; 15] = [
    "time",
    "t_s",
    "peak_mm",
    "mean_mm",
    "occupied_pct",
    "volume_mm3",
    "flow_mm3s",
    "total_mm3",
    "speed_mms",
    "speed_meas_mms",
    "direction",
    "centre_mm",
    "track_state",
    "paused",
    "fresh",
];

/// Seconds between two flushes of the open files.
pub const FLUSH_S: f64 = 1.0;

/// Longest wait between two replayed frames, in seconds.
pub const REPLAY_MAX_WAIT_S: f64 = 1.0;

/// Format of the `time` column: local wall time, milliseconds truncated.
const ROW_STAMP: &str = "%Y-%m-%d %H:%M:%S%.3f";

/// Suffix of a frames file's name.
const FRAMES_SUFFIX: &str = "_frames.csv";

/// `recording_YYYYmmdd_HHMMSS` of `now`: the common part of the two file names.
pub fn recording_base(now: NaiveDateTime) -> String {
    now.format("recording_%Y%m%d_%H%M%S").to_string()
}

/// The header row of the frames file (68 columns).
pub fn frames_header() -> Vec<String> {
    FRAME_LEAD
        .iter()
        .map(|s| s.to_string())
        .chain((0..FRAME_VALUES).map(|i| format!("d{i:02}")))
        .collect()
}

/// The header row of the key-figure file (15 columns).
pub fn kpi_header() -> Vec<String> {
    KPI_FIELDS.iter().map(|s| s.to_string()).collect()
}

/// `x` with `dec` decimals as Python's fixed format writes it: rounded half to even on the
/// exact binary value; non-finite values read "nan", "inf" and "-inf".
fn fixed(x: f64, dec: usize) -> String {
    if x.is_nan() {
        "nan".to_string()
    } else if x.is_infinite() {
        if x > 0.0 { "inf" } else { "-inf" }.to_string()
    } else {
        format!("{x:.dec$}")
    }
}

/// An optional figure with one decimal: empty for None or a value that is not finite.
fn opt_fixed1(x: Option<f64>) -> String {
    x.filter(|v| v.is_finite())
        .map(|v| fixed(v, 1))
        .unwrap_or_default()
}

/// A 0 or 1 flag cell.
fn flag(on: bool) -> String {
    if on { "1" } else { "0" }.to_string()
}

/// The key figures of one second, as the viewer's `_kpi_row` collects them. The caller
/// gathers them; [`Recorder::kpi_row`] only writes them.
#[derive(Debug, Clone, PartialEq)]
pub struct KpiRowInput {
    /// Highest load height in mm.
    pub peak_mm: f64,
    /// Mean load height in mm.
    pub mean_mm: f64,
    /// Occupied share of the belt in %.
    pub occ_pct: f64,
    /// Volume under the sensors now, mm³.
    pub vol_mm3: f64,
    /// Volume flow in mm³/s; 0 when the belt is not running (the viewer's `running()`).
    pub flow_mm3s: f64,
    /// Volume since the last reset, mm³.
    pub total_mm3: f64,
    /// Belt speed in use, mm/s.
    pub speed_used: f64,
    /// Measured belt speed in mm/s while the motion estimate is fresh, else None.
    pub speed_meas: Option<f64>,
    /// Direction label of the motion estimate while it is fresh, else empty.
    pub direction: String,
    /// Load centre offset in mm, None when unknown.
    pub centre_mm: Option<f64>,
    /// State of the belt tracking.
    pub track_state: String,
    /// The display is paused.
    pub paused: bool,
    /// Data is fresh.
    pub fresh: bool,
}

/// One recording in progress: its name, the origin of its `t_s` column and its counters.
#[derive(Debug, Clone, PartialEq)]
pub struct Recorder {
    /// Wall time at the start.
    pub started: NaiveDateTime,
    /// `recording_YYYYmmdd_HHMMSS` of the start.
    pub name: String,
    /// Monotonic time of the first row written to either file: the origin of `t_s`.
    /// None until a row is written.
    pub t0: Option<f64>,
    /// Frame rows composed.
    pub frames: u64,
    /// Key-figure rows composed.
    pub kpi_rows: u64,
    /// Monotonic time of the last flush (the start at first).
    flushed: f64,
}

impl Recorder {
    /// A recording started at wall time `wall` and monotonic time `t_mono`.
    pub fn new(wall: NaiveDateTime, t_mono: f64) -> Recorder {
        Recorder {
            started: wall,
            name: recording_base(wall),
            t0: None,
            frames: 0,
            kpi_rows: 0,
            flushed: t_mono,
        }
    }

    /// The names of the frames file and the key-figure file.
    pub fn file_names(&self) -> [String; 2] {
        [
            format!("{}_frames.csv", self.name),
            format!("{}_kpi.csv", self.name),
        ]
    }

    /// Seconds of wall time since the start.
    pub fn duration_s(&self, now: NaiveDateTime) -> f64 {
        (now - self.started).as_seconds_f64()
    }

    /// The `time` and `t_s` cells of a row written at monotonic time `t`, wall time `wall`;
    /// the first row sets the origin.
    fn stamp(&mut self, t: f64, wall: NaiveDateTime) -> [String; 2] {
        let t0 = *self.t0.get_or_insert(t);
        [wall.format(ROW_STAMP).to_string(), fixed(t - t0, 3)]
    }

    /// The frames-file row of `frame`, received at monotonic time `t`, written at wall time
    /// `wall`: time, `t_s`, the board's sensor number, the resolution and the raw distances
    /// as integers; a 4x4 frame's 16 values are followed by 48 empty cells.
    pub fn frame_row(&mut self, frame: &Frame, t: f64, wall: NaiveDateTime) -> Vec<String> {
        let mut row = Vec::with_capacity(FRAME_LEAD.len() + FRAME_VALUES);
        row.extend(self.stamp(t, wall));
        row.push(frame.sensor.to_string());
        row.push(frame.res.to_string());
        // The viewer's int(x): towards zero; the values are whole millimetres.
        row.extend(frame.values.iter().map(|&x| (x as i64).to_string()));
        let width = FRAME_LEAD.len() + FRAME_VALUES;
        if row.len() < width {
            row.resize(width, String::new());
        }
        self.frames += 1;
        row
    }

    /// The key-figure row of `k` at monotonic time `t`, wall time `wall`.
    pub fn kpi_row(&mut self, k: &KpiRowInput, t: f64, wall: NaiveDateTime) -> Vec<String> {
        let mut row = Vec::with_capacity(KPI_FIELDS.len());
        row.extend(self.stamp(t, wall));
        row.extend([
            fixed(k.peak_mm, 1),
            fixed(k.mean_mm, 1),
            fixed(k.occ_pct, 1),
            fixed(k.vol_mm3, 0),
            fixed(k.flow_mm3s, 0),
            fixed(k.total_mm3, 0),
            g6(k.speed_used),
            opt_fixed1(k.speed_meas),
            k.direction.clone(),
            opt_fixed1(k.centre_mm),
            k.track_state.clone(),
            flag(k.paused),
            flag(k.fresh),
        ]);
        self.kpi_rows += 1;
        row
    }

    /// Whether both files are to be flushed after a frame row at monotonic time `t`: at
    /// least [`FLUSH_S`] since the last flush. A true answer counts as the flush.
    pub fn flush_due(&mut self, t: f64) -> bool {
        let due = t - self.flushed >= FLUSH_S;
        if due {
            self.flushed = t;
        }
        due
    }
}

// ---------------------------------------------------------------- replay

/// What the header of a frames file tells.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ReplayHeader {
    /// The largest resolution the header has value columns for: 8 for the recorder's 68
    /// columns, 4 for 16 to 63 value columns, 0 for fewer. Replay does not depend on it:
    /// every row carries its own resolution.
    pub res: usize,
}

/// The CSV cells of one line (trailing CR/LF removed, surrounding quotes taken off).
fn split_cells(line: &str) -> Vec<&str> {
    line.trim_end_matches(['\r', '\n'])
        .split(',')
        .map(|c| {
            c.strip_prefix('"')
                .and_then(|c| c.strip_suffix('"'))
                .unwrap_or(c)
        })
        .collect()
}

/// The title of a replayed file: its name without the folder and without `_frames.csv`.
/// Both `\` and `/` separate folders.
pub fn replay_title(path: &str) -> String {
    let name = path.rsplit(['\\', '/']).next().unwrap_or(path);
    name.strip_suffix(FRAMES_SUFFIX).unwrap_or(name).to_string()
}

/// The header line of a frames file, None when its first four cells are not
/// `time,t_s,sensor,res` (the file is then not a recording).
pub fn parse_replay_header(line: &str) -> Option<ReplayHeader> {
    let cells = split_cells(line);
    if cells.len() < FRAME_LEAD.len() || cells[..FRAME_LEAD.len()] != FRAME_LEAD {
        return None;
    }
    let values = cells.len() - FRAME_LEAD.len();
    let res = [8, 4].into_iter().find(|r| values >= r * r).unwrap_or(0);
    Some(ReplayHeader { res })
}

/// One row of a frames file as (`t_s`, frame); None for a row the viewer skips: a cell that
/// does not parse, a resolution other than 4 or 8, too few values. Values are read as the
/// viewer reads them, `int(float(x))`.
pub fn parse_replay_row(line: &str) -> Option<(f64, Frame)> {
    let cells = split_cells(line);
    let t: f64 = cells.get(1)?.trim().parse().ok()?;
    let sensor: i64 = cells.get(2)?.trim().parse().ok()?;
    let res: i64 = cells.get(3)?.trim().parse().ok()?;
    if res != 4 && res != 8 {
        return None;
    }
    let n = (res * res) as usize;
    let raw = cells.get(4..4 + n)?;
    let mut values = Vec::with_capacity(n);
    for cell in raw {
        let x: f64 = cell.trim().parse().ok()?;
        if !x.is_finite() {
            return None;
        }
        // Adding 0.0 turns -0 into 0, as the integer the viewer passes on.
        values.push(x.trunc() as f32 + 0.0);
    }
    // The board's sensor numbers fit a byte; the parser drops frames of others.
    let sensor = u8::try_from(sensor).ok()?;
    Some((
        t,
        Frame {
            sensor,
            res: res as u8,
            values,
        },
    ))
}

/// Seconds to wait before replaying a frame recorded at `t_s` = `t` when the previous one
/// was at `prev_t`: the recorded gap, at most [`REPLAY_MAX_WAIT_S`]; nothing for the first
/// frame or when `t` does not increase. The caller sets `prev_t` to every row's `t`.
pub fn replay_wait(prev_t: Option<f64>, t: f64) -> f64 {
    match prev_t {
        Some(prev) if t > prev => (t - prev).min(REPLAY_MAX_WAIT_S),
        _ => 0.0,
    }
}

/// "1234567" -> "1,234,567".
fn thousands(n: u64) -> String {
    let digits = n.to_string();
    let mut out = String::with_capacity(digits.len() + digits.len() / 3);
    for (i, c) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i).is_multiple_of(3) {
            out.push(',');
        }
        out.push(c);
    }
    out
}

/// The link text once a replay has played its whole file.
pub fn finished_text(count: u64) -> String {
    format!("REPLAY · finished · {} frames", thousands(count))
}
