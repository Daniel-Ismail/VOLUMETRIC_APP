//! The binary snapshot the interface reads: its layout, and the fixture the interface's
//! decoder is tested with.

use std::fs;
use std::path::{Path, PathBuf};

use chrono::NaiveDate;
use clap::Parser;
use mining_sentry_core::demo::{DEMO_SEED, DemoScene, link_text};
use mining_sentry_core::parser::FrameParser;
use mining_sentry_core::settings::Settings;
use mining_sentry_core::status::LinkState;
use mining_sentry_core::status::Tone;
use mining_sentry_lib::args::Args;
use mining_sentry_lib::engine::{Engine, EngineCmd};
use mining_sentry_lib::logging::Logger;
use mining_sentry_lib::paths::AppPaths;
use mining_sentry_lib::snapshot::{
    Array, ArrayDesc, MAGIC, SnapshotHead, Warning, WarningsHead, empty, encode,
};
use mining_sentry_lib::sources::ReaderMsg;
use mining_sentry_lib::store::StoreHandle;
use serde_json::Value;

/// A scratch folder, removed when the guard is dropped.
struct Scratch(PathBuf);

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn scratch(name: &str) -> Scratch {
    let dir = std::env::temp_dir().join(format!(
        "mining-sentry-snapshot-{name}-{}",
        std::process::id()
    ));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    Scratch(dir)
}

fn paths_in(dir: &Path) -> AppPaths {
    AppPaths {
        exe_dir: dir.to_path_buf(),
        data_dir: dir.join("data"),
        exports_dir: dir.join("exports"),
        fallback: false,
    }
}

/// A buffer read front to back.
struct Cursor<'a> {
    bytes: &'a [u8],
    at: usize,
}

impl Cursor<'_> {
    fn take(&mut self, k: usize) -> &[u8] {
        let out = &self.bytes[self.at..self.at + k];
        self.at += k;
        out
    }

    fn u32(&mut self) -> u32 {
        u32::from_le_bytes(self.take(4).try_into().unwrap())
    }
}

/// The head and the arrays (kind, values as raw bytes) of an encoded snapshot.
fn decode(bytes: &[u8]) -> (Value, Vec<(u8, Vec<u8>)>) {
    let mut c = Cursor { bytes, at: 0 };
    assert_eq!(c.take(4), MAGIC);
    let head_len = c.u32() as usize;
    let head: Value = serde_json::from_reader(c.take(head_len)).unwrap();
    let mut arrays = Vec::new();
    for _ in head["arrays"].as_array().unwrap() {
        let kind = c.take(1)[0];
        let count = c.u32() as usize;
        let size = if kind == 1 { 4 } else { 1 };
        arrays.push((kind, c.take(count * size).to_vec()));
    }
    assert_eq!(c.at, bytes.len(), "nothing after the last array");
    (head, arrays)
}

fn f32s(bytes: &[u8]) -> Vec<f32> {
    bytes
        .chunks(4)
        .map(|b| f32::from_le_bytes(b.try_into().unwrap()))
        .collect()
}

#[test]
fn encode_roundtrip() {
    let head = SnapshotHead {
        seq: 42,
        run_pill: ("●  LIVE".into(), "accent".into()),
        arrays: vec![
            ArrayDesc {
                name: "surface".into(),
                kind: 1,
                count: 4,
            },
            ArrayDesc {
                name: "removed".into(),
                kind: 2,
                count: 3,
            },
        ],
        warnings: WarningsHead {
            active: vec![
                Warning::new("no-data:2", "S2 NO DATA".into(), Tone::Bad, 1_000),
                Warning::new(
                    "no-speed",
                    "BELT SPEED NOT SET  ·  nothing is counted".into(),
                    Tone::Warn,
                    2_000,
                ),
            ],
            ..WarningsHead::default()
        },
        ..SnapshotHead::default()
    };
    let surface = [1.5f32, f32::NAN, -0.0, 1e-30];
    let removed = [0u8, 1, 0];
    let bytes = encode(
        &head,
        &[
            Array::F32("surface", &surface),
            Array::U8("removed", &removed),
        ],
    );
    let (json, arrays) = decode(&bytes);
    assert_eq!(json["seq"], 42);
    assert_eq!(json["arrays"][0]["name"], "surface");
    assert_eq!(json["arrays"][0]["kind"], 1);
    assert_eq!(json["arrays"][0]["count"], 4);
    assert_eq!(json["arrays"][1]["name"], "removed");
    assert_eq!(json["arrays"][1]["kind"], 2);
    assert_eq!(json["arrays"][1]["count"], 3);
    assert_eq!(arrays[0].0, 1);
    let back = f32s(&arrays[0].1);
    for (a, b) in back.iter().zip(&surface) {
        assert_eq!(a.to_bits(), b.to_bits());
    }
    assert_eq!(arrays[1], (2, removed.to_vec()));
    assert_eq!(json["run_pill"][1], "accent");
    assert_eq!(
        json["warnings"]["active"][0],
        serde_json::json!({"key": "no-data:2", "text": "S2 NO DATA", "tone": "bad", "since_ms": 1000})
    );
    assert_eq!(
        json["warnings"]["active"][1],
        serde_json::json!({
            "key": "no-speed",
            "text": "BELT SPEED NOT SET  ·  nothing is counted",
            "tone": "warn",
            "since_ms": 2000
        })
    );

    let e = empty(7);
    assert_eq!(e.len(), 16);
    assert_eq!(&e[..4], MAGIC);
    assert_eq!(u32::from_le_bytes(e[4..8].try_into().unwrap()), 0);
    assert_eq!(u64::from_le_bytes(e[8..16].try_into().unwrap()), 7);
}

#[test]
#[ignore]
fn write_fixture() {
    let dir = scratch("fixture");
    let paths = paths_in(&dir.0);
    let log = Logger::open(&dir.0.join("test.log"));
    let args = Args::try_parse_from(["MiningSentry", "--demo"]).unwrap();
    let settings = Settings {
        speed_mms: 260.0,
        ..Settings::default()
    };
    let mut engine = Engine::new(settings, &args, paths, StoreHandle::disabled(), log, None);

    let (tx, rx) = crossbeam_channel::unbounded();
    tx.send(ReaderMsg::Link(LinkState {
        text: link_text().into(),
        ok: true,
        demo: true,
        replay: false,
    }))
    .unwrap();
    let mut scene = DemoScene::new(3, 8, 800.0, 300.0, DEMO_SEED);
    let mut parser = FrameParser::new();
    let wall0 = NaiveDate::from_ymd_opt(2026, 12, 12)
        .unwrap()
        .and_hms_opt(10, 0, 0)
        .unwrap();
    // The total counts from the fixture's own wall time.
    engine.command(EngineCmd::ResetTotal, 100.0, wall0);
    let mut now = 0.0;
    for k in 0..30 {
        now = 100.0 + k as f64 / 15.0;
        for line in scene.step(k as f64 / 15.0) {
            if !line.trim().is_empty() {
                tx.send(ReaderMsg::Raw(line.clone())).unwrap();
            }
            if let Some(ev) = parser.feed_line(&line) {
                tx.send(ReaderMsg::Event(ev, now)).unwrap();
            }
        }
        engine.drain(&rx);
        let wall = wall0 + chrono::TimeDelta::milliseconds((k * 1000 / 15) as i64);
        engine.tick(now, wall);
        engine.render(now);
    }
    let bytes = engine.encode(now, wall0 + chrono::TimeDelta::seconds(2));
    let (head, arrays) = decode(&bytes);
    assert_eq!(head["n"], 3);
    assert_eq!(head["res"], 8);
    assert!(
        head["header_subtitle"]
            .as_str()
            .unwrap()
            .starts_with("3 × VL53L8CX 8×8  ·  ")
    );
    assert_eq!(head["nx"], 62);
    assert_eq!(head["ny"], 33);
    assert_eq!(head["link"]["text"], "DEMO · simulated belt");
    assert!(head["kpis"]["peak_mm"].as_f64().unwrap() > 0.0);
    assert_eq!(arrays.len(), 13);
    for w in head["warnings"]["active"].as_array().unwrap() {
        assert!(w["key"].is_string() && w["text"].is_string() && w["tone"].is_string());
        assert!(w["since_ms"].is_i64());
    }
    let out =
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../src/backend/__fixtures__/snapshot.bin");
    fs::write(&out, &bytes).unwrap();
}
