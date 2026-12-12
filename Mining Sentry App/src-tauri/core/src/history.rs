//! The volume log: one row per wall-clock minute, kept in memory for the last 31 days, and
//! the figures drawn from it (minute, hour and day buckets, sums since a time, the export's
//! bucket rows, broken plot lines).
//!
//! All times are local wall times without a zone; the caller supplies them.

use chrono::{NaiveDateTime, TimeDelta, Timelike};

use crate::flow::MinuteRow;

/// Days of minutes the log keeps; also the number of day buckets.
pub const VOLUME_LOG_DAYS: i64 = 31;

/// Column names of the volume log file, in order.
pub const FIELDS: [&str; 7] = [
    "minute",
    "vol_m3",
    "live_s",
    "mass_t",
    "speed_mms",
    "centre_mm",
    "wander_mm",
];

/// Format of the minute column.
const STAMP: &str = "%Y-%m-%dT%H:%M";

/// Significant digits written for each number in the file.
const SIG_DIGITS: i32 = 6;

/// A gap between two plotted stamps longer than this many steps breaks the line.
const GAP_STEPS: f64 = 1.5;

/// `x` written the way Python's `format(x, ".6g")` writes it: six significant digits, the
/// exponent form when the decimal exponent is below −4 or at least 6 (`1.23457e-05`,
/// `1e+06`), trailing zeros and a trailing point removed.
pub fn g6(x: f64) -> String {
    if x.is_nan() {
        return "nan".to_string();
    }
    if x.is_infinite() {
        return if x > 0.0 { "inf" } else { "-inf" }.to_string();
    }
    // The exponent is taken after rounding to six digits, so 999999.5 becomes 1e+06.
    let sci = format!("{:.*e}", (SIG_DIGITS - 1) as usize, x);
    let (mantissa, exp) = sci.split_once('e').expect("exponent form");
    let exp: i32 = exp.parse().expect("exponent digits");
    if !(-4..SIG_DIGITS).contains(&exp) {
        let sign = if exp < 0 { '-' } else { '+' };
        format!("{}e{}{:02}", strip_zeros(mantissa), sign, exp.abs())
    } else {
        let fixed = format!("{:.*}", (SIG_DIGITS - 1 - exp) as usize, x);
        strip_zeros(&fixed).to_string()
    }
}

/// `text` without trailing zeros after its decimal point, nor the point itself.
fn strip_zeros(text: &str) -> &str {
    if text.contains('.') {
        text.trim_end_matches('0').trim_end_matches('.')
    } else {
        text
    }
}

/// An optional number as a file field: empty for None.
fn opt_field(x: Option<f64>) -> String {
    x.map(g6).unwrap_or_default()
}

/// The file line of one minute, without line end.
pub fn record(row: &MinuteRow) -> String {
    [
        row.minute.format(STAMP).to_string(),
        g6(row.vol_m3),
        g6(row.live_s),
        opt_field(row.mass_t),
        g6(row.speed_mms),
        opt_field(row.centre_mm),
        opt_field(row.wander_mm),
    ]
    .join(",")
}

/// One minute read back from a file line; None for a line the log skips: not seven fields,
/// a minute that does not read, a non-empty field that is not a number, or no volume or no
/// live time. Empty fields are None; an empty belt speed reads as 0.
pub fn parse(line: &str) -> Option<MinuteRow> {
    let fields: Vec<&str> = line.split(',').collect();
    if fields.len() != FIELDS.len() {
        return None;
    }
    let minute = NaiveDateTime::parse_from_str(fields[0], STAMP).ok()?;
    let mut vals = [None; 6];
    for (val, text) in vals.iter_mut().zip(&fields[1..]) {
        if !text.is_empty() {
            *val = Some(text.trim().parse::<f64>().ok()?);
        }
    }
    let [vol_m3, live_s, mass_t, speed_mms, centre_mm, wander_mm] = vals;
    Some(MinuteRow {
        minute,
        vol_m3: vol_m3?,
        live_s: live_s?,
        mass_t,
        speed_mms: speed_mms.unwrap_or(0.0),
        centre_mm,
        wander_mm,
    })
}

/// The size of a bucket of the volume charts.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Bucket {
    Min,
    Hour,
    Day,
}

impl Bucket {
    /// Length of one bucket (s).
    pub fn step_seconds(self) -> i64 {
        match self {
            Bucket::Min => 60,
            Bucket::Hour => 3600,
            Bucket::Day => 86400,
        }
    }

    /// Number of buckets in the chart window: the last hour, day or 31 days.
    pub fn count(self) -> usize {
        match self {
            Bucket::Min => 60,
            Bucket::Hour => 24,
            Bucket::Day => VOLUME_LOG_DAYS as usize,
        }
    }

    /// The bucket's name in titles and labels.
    pub fn name(self) -> &'static str {
        match self {
            Bucket::Min => "minute",
            Bucket::Hour => "hour",
            Bucket::Day => "day",
        }
    }

    /// Length of one bucket.
    fn step(self) -> TimeDelta {
        TimeDelta::seconds(self.step_seconds())
    }
}

/// Start of the bucket holding `t`: the minute, the hour or the local midnight.
pub fn bucket_start(kind: Bucket, t: NaiveDateTime) -> NaiveDateTime {
    let t = t
        .with_nanosecond(0)
        .and_then(|t| t.with_second(0))
        .expect("valid minute start");
    match kind {
        Bucket::Min => t,
        Bucket::Hour => t.with_minute(0).expect("valid hour start"),
        Bucket::Day => t.date().and_hms_opt(0, 0, 0).expect("valid midnight"),
    }
}

/// Number of whole steps from `from` to `to`, rounded.
fn steps_between(from: NaiveDateTime, to: NaiveDateTime, kind: Bucket) -> i64 {
    ((to - from).num_seconds() as f64 / kind.step_seconds() as f64).round() as i64
}

/// The figures of one bucket.
#[derive(Debug, Clone, PartialEq)]
pub struct BucketSum {
    /// Start of the bucket.
    pub start: NaiveDateTime,
    /// Volume counted (m³).
    pub vol_m3: f64,
    /// Mass (t); None when no row in the bucket had a mass.
    pub mass_t: Option<f64>,
    /// Seconds during which material was counted.
    pub live_s: f64,
}

impl BucketSum {
    fn empty(start: NaiveDateTime) -> BucketSum {
        BucketSum {
            start,
            vol_m3: 0.0,
            mass_t: None,
            live_s: 0.0,
        }
    }

    fn add(&mut self, row: &MinuteRow) {
        self.vol_m3 += row.vol_m3;
        self.live_s += row.live_s;
        if let Some(m) = row.mass_t {
            self.mass_t = Some(self.mass_t.unwrap_or(0.0) + m);
        }
    }
}

/// The finished minutes of the last 31 days, oldest first.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct VolumeLog {
    /// The minutes held, in time order.
    pub rows: Vec<MinuteRow>,
    /// Bumped whenever the rows change, so figures drawn from them can be kept until then.
    pub version: u64,
}

impl VolumeLog {
    /// An empty log.
    pub fn new() -> VolumeLog {
        VolumeLog::default()
    }

    /// Takes in the minutes read from the file: those older than 31 days before `now` are
    /// dropped, the rest merged in time order with the minutes already held.
    pub fn load(&mut self, rows: Vec<MinuteRow>, now: NaiveDateTime) {
        let cut = now - TimeDelta::days(VOLUME_LOG_DAYS);
        self.rows
            .extend(rows.into_iter().filter(|r| r.minute >= cut));
        self.rows.sort_by_key(|r| r.minute);
        self.version += 1;
    }

    /// Adds one finished minute and drops the minutes more than 31 days older than it.
    pub fn append(&mut self, row: MinuteRow) {
        let cut = row.minute - TimeDelta::days(VOLUME_LOG_DAYS);
        self.rows.push(row);
        self.trim(cut);
        self.version += 1;
    }

    /// Drops the leading minutes before `before`.
    pub fn trim(&mut self, before: NaiveDateTime) {
        let keep_from = self
            .rows
            .iter()
            .position(|r| r.minute >= before)
            .unwrap_or(self.rows.len());
        self.rows.drain(..keep_from);
    }

    /// The chart window of `kind` ending with the bucket of `now`, oldest first; buckets
    /// without minutes hold zero.
    pub fn buckets(&self, kind: Bucket, now: NaiveDateTime) -> Vec<BucketSum> {
        let count = kind.count();
        let last = bucket_start(kind, now);
        let first = last - kind.step() * (count as i32 - 1);
        let mut out: Vec<BucketSum> = (0..count)
            .map(|i| BucketSum::empty(first + kind.step() * i as i32))
            .collect();
        for r in &self.rows {
            let b = bucket_start(kind, r.minute);
            if b < first || b > last {
                continue;
            }
            let i = count as i64 - 1 - steps_between(b, last, kind);
            out[i as usize].add(r);
        }
        out
    }

    /// Volume (m³), mass (t, None when no minute had one) and live seconds of the minutes
    /// from `t0` on.
    pub fn sum_since(&self, t0: NaiveDateTime) -> (f64, Option<f64>, f64) {
        let mut sum = BucketSum::empty(t0);
        for r in self.rows.iter().filter(|r| r.minute >= t0) {
            sum.add(r);
        }
        (sum.vol_m3, sum.mass_t, sum.live_s)
    }

    /// The minutes from `t0` to `t1`, both included.
    pub fn rows_between(&self, t0: NaiveDateTime, t1: NaiveDateTime) -> Vec<&MinuteRow> {
        self.rows
            .iter()
            .filter(|r| t0 <= r.minute && r.minute <= t1)
            .collect()
    }

    /// Buckets of `kind` from the bucket of `t0` to the bucket of `t1`, both included and at
    /// least one, over the minutes from the minute of `t0` to `t1`.
    pub fn bucket_rows(
        &self,
        t0: NaiveDateTime,
        t1: NaiveDateTime,
        kind: Bucket,
    ) -> Vec<BucketSum> {
        let b0 = bucket_start(kind, t0);
        let b1 = bucket_start(kind, t1);
        let n = steps_between(b0, b1, kind).max(0) + 1;
        let mut out: Vec<BucketSum> = (0..n)
            .map(|i| BucketSum::empty(b0 + kind.step() * i as i32))
            .collect();
        for r in self.rows_between(bucket_start(Bucket::Min, t0), t1) {
            let i = steps_between(b0, bucket_start(kind, r.minute), kind);
            if (0..n).contains(&i) {
                out[i as usize].add(r);
            }
        }
        out
    }
}

/// Stamps and values for a line over regular steps of `step_s` seconds, broken where steps
/// are missing: after two stamps more than one and a half steps apart, a point one step
/// after the earlier stamp with a NaN value is put in between.
pub fn gapped(
    times: &[NaiveDateTime],
    values: &[f64],
    step_s: f64,
) -> (Vec<NaiveDateTime>, Vec<f64>) {
    let mut xs = Vec::with_capacity(times.len());
    let mut ys = Vec::with_capacity(values.len());
    let mut prev: Option<NaiveDateTime> = None;
    for (&t, &v) in times.iter().zip(values) {
        if let Some(p) = prev
            && (t - p).as_seconds_f64() > GAP_STEPS * step_s
        {
            xs.push(p + TimeDelta::milliseconds((step_s * 1000.0).round() as i64));
            ys.push(f64::NAN);
        }
        xs.push(t);
        ys.push(v);
        prev = Some(t);
    }
    (xs, ys)
}

/// `path` as is when it has at most `n` characters, else "…" and its last `n − 1` characters.
pub fn short_path(path: &str, n: usize) -> String {
    let len = path.chars().count();
    if len <= n {
        return path.to_string();
    }
    let tail: String = path.chars().skip(len - n.saturating_sub(1)).collect();
    format!("…{tail}")
}
