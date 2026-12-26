//! The Python viewer's own files, read for an import: its settings file as a patch in the
//! app's settings layout, and its volume log as minutes.

use std::collections::BTreeSet;
use std::fmt;

use chrono::{NaiveDateTime, TimeDelta};
use serde_json::{Map, Value};

use crate::flow::MinuteRow;
use crate::history::{FIELDS, parse};

/// The keys the viewer writes to its settings file, in its order.
pub const VIEWER_KEYS: [&str; 20] = [
    "units",
    "palette",
    "range",
    "range_auto",
    "tare_on",
    "raw_view",
    "avg_samples",
    "fill_mode",
    "fill_around",
    "tare_duration",
    "belt_height",
    "spacing",
    "speed",
    "speed_mode",
    "time_base",
    "density",
    "track_max",
    "track_wobble",
    "track_ref",
    "tare",
];

/// How far (s) a minute may lie after the clock: more, and its time is a wrong one.
const FUTURE_TOLERANCE_S: i64 = 60;

/// `text` without the byte order mark some editors put in front of it.
fn without_mark(text: &str) -> &str {
    text.strip_prefix('\u{feff}').unwrap_or(text)
}

/// The lines of a volume log that are left out, by cause.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct SkippedLines {
    /// No minute, or one with a figure that is not finite.
    pub malformed: usize,
    /// A minute an earlier line has.
    pub duplicate: usize,
    /// A minute after the clock.
    pub future: usize,
}

impl fmt::Display for SkippedLines {
    /// "3 lines skipped: 1 malformed, 2 in the future"; without a cause when there are none.
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let causes = [
            (self.malformed, "malformed"),
            (self.duplicate, "duplicate"),
            (self.future, "in the future"),
        ];
        let total: usize = causes.iter().map(|(n, _)| n).sum();
        write!(f, "{total} lines skipped")?;
        let mut mark = ": ";
        for (n, cause) in causes.iter().filter(|(n, _)| *n > 0) {
            write!(f, "{mark}{n} {cause}")?;
            mark = ", ";
        }
        Ok(())
    }
}

/// The [`VIEWER_KEYS`] of the viewer's settings file `text`, their values as they stand there;
/// other keys are left out. An error for a text that is not a JSON object with at least one of
/// them.
pub fn settings_patch_from_viewer(text: &str) -> Result<Value, String> {
    let file: Value = serde_json::from_str(without_mark(text))
        .map_err(|e| format!("not a settings file ({e})"))?;
    let Value::Object(file) = file else {
        return Err("not a settings file".to_string());
    };
    let patch: Map<String, Value> = file
        .into_iter()
        .filter(|(key, _)| VIEWER_KEYS.contains(&key.as_str()))
        .collect();
    if patch.is_empty() {
        return Err("not a settings file".to_string());
    }
    Ok(Value::Object(patch))
}

/// The minutes of the viewer's volume log `text` in time order, each once, and the lines left
/// out: those the log skips itself, those with a figure that is not finite, a minute given
/// again and one later than `now`. Blank lines and the header are not counted.
pub fn minutes_from_viewer_csv(text: &str, now: NaiveDateTime) -> (Vec<MinuteRow>, SkippedLines) {
    let latest = now + TimeDelta::seconds(FUTURE_TOLERANCE_S);
    let header = FIELDS.join(",");
    let mut rows = Vec::new();
    let mut seen = BTreeSet::new();
    let mut skipped = SkippedLines::default();
    for line in without_mark(text).lines().map(str::trim) {
        if line.is_empty() || line == header {
            continue;
        }
        match parse(line).filter(finite) {
            None => skipped.malformed += 1,
            Some(row) if row.minute > latest => skipped.future += 1,
            Some(row) if !seen.insert(row.minute) => skipped.duplicate += 1,
            Some(row) => rows.push(row),
        }
    }
    rows.sort_by_key(|r| r.minute);
    (rows, skipped)
}

/// Every figure of `row` that is set is a finite number.
fn finite(row: &MinuteRow) -> bool {
    [
        Some(row.vol_m3),
        Some(row.live_s),
        row.mass_t,
        Some(row.speed_mms),
        row.centre_mm,
        row.wander_mm,
    ]
    .into_iter()
    .flatten()
    .all(f64::is_finite)
}
