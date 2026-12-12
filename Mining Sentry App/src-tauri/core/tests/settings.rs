mod common;

use mining_sentry_core::filter::FillMode;
use mining_sentry_core::settings::{
    DurationMode, Palette, RawView, Settings, SpeedMode, Theme, max_height_default,
};
use mining_sentry_core::tare::Tare;
use mining_sentry_core::units::{TimeBase, Unit};
use serde_json::{Value, json};

use common::{load, num};

fn from(file: Value) -> Settings {
    Settings::from_json(Some(&file))
}

#[test]
fn settings_match_the_viewer() {
    let vectors = load("settings");
    for case in vectors["cases"].as_array().unwrap() {
        let name = case["name"].as_str().unwrap();
        let file = &case["input"]["file"];
        let settings = Settings::from_json(if file.is_null() { None } else { Some(file) });
        let got = settings.to_json();
        let expected = case["expected"].as_object().unwrap();
        for (key, want) in expected {
            if key == "max_height_mm" {
                assert!(want.is_i64(), "{name}: max_height_mm is a whole number");
                assert_eq!(
                    max_height_default(settings.belt_height_mm),
                    num(want),
                    "{name}: max_height_mm"
                );
                continue;
            }
            assert_eq!(got.get(key), Some(want), "{name}: {key}");
        }
        assert_eq!(got["theme"], json!("dark"), "{name}: theme");
        assert_eq!(got["retention_days"], json!(30), "{name}: retention_days");
    }
}

#[test]
fn clamps_and_truthiness() {
    assert!(from(json!({"range_auto": "false"})).range_auto);

    let s = from(json!({"range": [10, "x"]}));
    assert_eq!(s.range_lo_mm, 10.0);
    assert_eq!(s.range_hi_mm, None);

    assert_eq!(from(json!({"avg_samples": 12.7})).avg_samples, 12);
    assert_eq!(from(json!({"avg_samples": "12.5"})).avg_samples, 20);
    assert_eq!(from(json!({"fill_around": 9})).fill_around, 7);

    let s = from(json!({"tare_duration": [0, "s"]}));
    assert_eq!(s.tare_duration, 5.0);
    assert_eq!(s.tare_duration_mode, DurationMode::Seconds);
    let s = from(json!({"tare_duration": [900, "f"]}));
    assert_eq!(s.tare_duration, 900.0);
    assert_eq!(s.tare_duration_mode, DurationMode::Frames);

    assert_eq!(from(json!({"belt_height": 49})).belt_height_mm, 800.0);
    assert_eq!(from(json!({"belt_height": true})).belt_height_mm, 800.0);
    assert_eq!(from(json!({"density": -1})).density_kgm3, None);
    assert_eq!(
        from(json!({"speed_mode": "auto"})).speed_mode,
        SpeedMode::Manual
    );
    assert_eq!(from(json!({"theme": "blue"})).theme, Theme::Dark);
    assert_eq!(from(json!({"retention_days": 0})).retention_days, 30);
    assert_eq!(from(json!({"retention_days": 365})).retention_days, 365);
}

#[test]
fn patch_reports_rejections() {
    let mut s = Settings::default();
    let rejected = s.apply_patch(&json!({"units": "furlong", "speed": 1200}));
    assert_eq!(rejected, vec!["units".to_string()]);
    assert_eq!(s.speed_mms, 1200.0);
    assert_eq!(s.units, Unit::Mm);
}

#[test]
fn json_roundtrips() {
    let mut tare = Tare::new(3, 8);
    tare.edit(0, 0, Some(801.25));
    tare.edit(1, 9, Some(799.5));
    tare.edit(2, 63, Some(812.0));
    let s = Settings {
        units: Unit::Ft,
        palette: Palette::Classic,
        range_lo_mm: 12.5,
        range_hi_mm: Some(640.0),
        range_auto: true,
        tare_on: false,
        raw_view: RawView::Avg,
        avg_samples: 250,
        fill_mode: FillMode::Zero,
        fill_around: 3,
        tare_duration: 900.0,
        tare_duration_mode: DurationMode::Frames,
        belt_height_mm: 1200.0,
        spacing_mm: 450.0,
        speed_mms: 2000.0,
        speed_mode: SpeedMode::Sensors,
        time_base: TimeBase::Min,
        density_kgm3: Some(1600.0),
        track_max_mm: 80.0,
        track_wobble_mm: 25.0,
        track_ref_mm: -12.5,
        tare: tare.to_json(),
        theme: Theme::System,
        retention_days: 90,
    };
    let json = s.to_json();
    assert_eq!(Settings::from_json(Some(&json)).to_json(), json);
}
