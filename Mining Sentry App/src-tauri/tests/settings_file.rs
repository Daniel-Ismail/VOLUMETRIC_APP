//! The settings file: read with the viewer's rules, written atomically in its layout.

use std::fs;
use std::path::PathBuf;

use mining_sentry_core::settings::{Settings, SpeedMode};
use mining_sentry_lib::settings_file::{load_settings, save_settings};

fn scratch() -> PathBuf {
    let dir = std::env::temp_dir().join(format!("mining-sentry-settings-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    dir
}

#[test]
fn settings_roundtrip_and_errors() {
    let dir = scratch();
    let path = dir.join("settings.json");

    // Missing file: defaults, nothing to report.
    let (s, msg) = load_settings(&path);
    assert_eq!(s, Settings::default());
    assert_eq!(msg, None);

    // Save then load gives the same record.
    let mut s = Settings {
        belt_height_mm: 900.0,
        spacing_mm: 320.0,
        speed_mms: 2000.0,
        speed_mode: SpeedMode::Board,
        density_kgm3: Some(1600.0),
        range_hi_mm: Some(500.0),
        retention_days: 90,
        ..Settings::default()
    };
    save_settings(&path, &s).unwrap();
    assert!(!dir.join("settings.json.tmp").exists());
    let (back, msg) = load_settings(&path);
    assert_eq!(back, s);
    assert_eq!(msg, None);

    // The viewer's layout: indent 1, "units" first.
    let text = fs::read_to_string(&path).unwrap();
    assert!(text.starts_with("{\n \"units\""), "{text}");
    assert!(text.contains("\n \"belt_height\": 900.0,\n"), "{text}");

    // Saving again replaces the file.
    s.belt_height_mm = 950.0;
    save_settings(&path, &s).unwrap();
    assert_eq!(load_settings(&path).0.belt_height_mm, 950.0);

    // A file that does not parse: defaults and the tare-log line.
    fs::write(&path, "{").unwrap();
    let (s, msg) = load_settings(&path);
    assert_eq!(s, Settings::default());
    let msg = msg.expect("a message for a broken file");
    assert!(msg.starts_with("! could not read settings.json: "), "{msg}");

    // A file that parses with an odd value: that key keeps its default.
    fs::write(&path, r#"{"belt_height": 20, "spacing": 280}"#).unwrap();
    let (s, msg) = load_settings(&path);
    assert_eq!(s.belt_height_mm, 800.0);
    assert_eq!(s.spacing_mm, 280.0);
    assert_eq!(msg, None);

    // Saving into a folder that does not exist fails with an error, not a panic.
    assert!(
        save_settings(
            &dir.join("missing").join("settings.json"),
            &Settings::default()
        )
        .is_err()
    );
    fs::remove_dir_all(&dir).unwrap();
}
