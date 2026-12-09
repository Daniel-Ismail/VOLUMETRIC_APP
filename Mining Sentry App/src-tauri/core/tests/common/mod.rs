//! Shared helpers for the tests that check the core against the reference vectors.

use std::path::PathBuf;

use serde_json::Value;

/// The vector file `tests/vectors/<name>.json` of the app, parsed.
pub fn load(name: &str) -> Value {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../tests/vectors")
        .join(format!("{name}.json"));
    let text = std::fs::read_to_string(&path)
        .unwrap_or_else(|e| panic!("cannot read {}: {e}", path.display()));
    serde_json::from_str(&text).unwrap_or_else(|e| panic!("cannot parse {}: {e}", path.display()))
}

/// A number from a vector file; the string "nan" stands for NaN, which JSON cannot hold.
pub fn num(v: &Value) -> f64 {
    match v {
        Value::Number(n) => n.as_f64().expect("number out of range"),
        Value::String(s) if s == "nan" => f64::NAN,
        other => panic!("expected a number or \"nan\", got {other}"),
    }
}
