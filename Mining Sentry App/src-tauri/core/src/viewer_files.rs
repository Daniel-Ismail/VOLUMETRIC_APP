//! The Python viewer's own files, read for an import: its settings file as a patch in the
//! app's settings layout, and its volume log as minutes.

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

/// The [`VIEWER_KEYS`] of the viewer's settings file `text`, their values as they stand there;
/// other keys are left out. An error for a text that is not a JSON object with at least one of
/// them.
pub fn settings_patch_from_viewer(text: &str) -> Result<Value, String> {
    let file: Value =
        serde_json::from_str(text).map_err(|e| format!("not a settings file ({e})"))?;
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

/// The minutes of the viewer's volume log `text` in time order, and the number of lines that
/// are no minute: those the log skips itself and those with a figure that is not finite.
/// Blank lines and the header are not counted.
pub fn minutes_from_viewer_csv(text: &str) -> (Vec<MinuteRow>, usize) {
    let header = FIELDS.join(",");
    let mut rows = Vec::new();
    let mut skipped = 0;
    for line in text.lines().map(str::trim) {
        if line.is_empty() || line == header {
            continue;
        }
        match parse(line).filter(finite) {
            Some(row) => rows.push(row),
            None => skipped += 1,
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
