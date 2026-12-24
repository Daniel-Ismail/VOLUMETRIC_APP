mod common;

use chrono::NaiveDate;
use mining_sentry_core::filter::FillMode;
use mining_sentry_core::settings::{
    DurationMode, Palette, RawView, SETTINGS_VERSION, Settings, SpeedMode, Theme,
    max_height_default,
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
            if key == "palette" {
                // The default is AUTO, which also replaces the first version's THERMAL.
                let stored = file.get("palette");
                let mapped = stored.is_none()
                    || (stored == Some(&json!("THERMAL"))
                        && file.get("settings_version").is_none());
                let auto = json!("AUTO");
                let want = if mapped { &auto } else { want };
                assert_eq!(&got[key], want, "{name}: palette");
                continue;
            }
            assert_eq!(got.get(key), Some(want), "{name}: {key}");
        }
        assert_eq!(got["theme"], json!("system"), "{name}: theme");
        assert_eq!(got["retention_days"], json!(30), "{name}: retention_days");
        assert_eq!(got["site_name"], json!(""), "{name}: site_name");
        assert_eq!(
            got.get("total_since"),
            Some(&Value::Null),
            "{name}: total_since"
        );
        assert_eq!(
            got.get("daily_reset"),
            Some(&Value::Null),
            "{name}: daily_reset"
        );
        assert_eq!(
            got["settings_version"],
            json!(2),
            "{name}: settings_version"
        );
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
    assert_eq!(from(json!({"theme": "blue"})).theme, Theme::System);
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
        site_name: "Mine A".into(),
        total_since: NaiveDate::from_ymd_opt(2026, 12, 24).and_then(|d| d.and_hms_opt(6, 0, 0)),
        daily_reset: Some((6, 30)),
        daily_reset_since: NaiveDate::from_ymd_opt(2026, 12, 23)
            .and_then(|d| d.and_hms_opt(14, 0, 0)),
        settings_version: SETTINGS_VERSION,
    };
    let json = s.to_json();
    assert_eq!(Settings::from_json(Some(&json)).to_json(), json);
}

#[test]
fn first_version_defaults_are_mapped_once() {
    let s = from(json!({"theme": "dark", "palette": "THERMAL"}));
    assert_eq!(
        (s.theme, s.palette, s.settings_version),
        (Theme::System, Palette::Auto, 2)
    );
    let s = from(json!({"theme": "light", "palette": "CLASSIC"}));
    assert_eq!((s.theme, s.palette), (Theme::Light, Palette::Classic));
    let s = from(json!({"theme": "dark", "palette": "THERMAL", "settings_version": 2}));
    assert_eq!((s.theme, s.palette), (Theme::Dark, Palette::Thermal));

    // A version below 2 is mapped; a later one is taken as is and written back as 2.
    let s = from(json!({"settings_version": 1, "theme": "dark", "palette": "THERMAL"}));
    assert_eq!(
        (s.theme, s.palette, s.settings_version),
        (Theme::System, Palette::Auto, 2)
    );
    let s = from(json!({"settings_version": 3, "theme": "dark", "palette": "THERMAL"}));
    assert_eq!(
        (s.theme, s.palette, s.settings_version),
        (Theme::Dark, Palette::Thermal, 2)
    );
}

#[test]
fn new_keys_round_trip_and_validate() {
    let mut s = Settings::default();
    let none: Vec<String> = Vec::new();

    assert_eq!(s.apply_patch(&json!({"site_name": "  Mine A  "})), none);
    assert_eq!(s.site_name, "Mine A");
    assert_eq!(s.apply_patch(&json!({"site_name": 7})), ["site_name"]);
    assert_eq!(s.site_name, "Mine A");
    // The cut counts characters, and leaves no blank at the end.
    assert_eq!(
        from(json!({"site_name": "é".repeat(100)})).site_name,
        "é".repeat(64)
    );
    let gap = format!("{} {}", "x".repeat(63), "y".repeat(36));
    assert_eq!(from(json!({"site_name": gap})).site_name, "x".repeat(63));

    let since = json!("2026-12-24T06:00:00");
    assert_eq!(s.apply_patch(&json!({"total_since": since})), none);
    let at = NaiveDate::from_ymd_opt(2026, 12, 24).and_then(|d| d.and_hms_opt(6, 0, 0));
    assert!(at.is_some());
    assert_eq!(s.total_since, at);
    assert_eq!(s.to_json()["total_since"], since);
    for bad in [
        json!("yesterday"),
        json!("2026-12-24 06:00:00"),
        json!("2026-12-24T6:00:00"),
        json!("2026-02-30T06:00:00"),
        json!(5),
    ] {
        let rejected = s.apply_patch(&json!({"total_since": bad}));
        assert_eq!(rejected, ["total_since"], "{bad}");
        assert_eq!(s.total_since, at, "{bad}");
    }
    assert_eq!(from(json!({"total_since": "yesterday"})).total_since, None);

    assert_eq!(s.apply_patch(&json!({"daily_reset": "06:30"})), none);
    assert_eq!(s.daily_reset, Some((6, 30)));
    assert_eq!(s.to_json()["daily_reset"], json!("06:30"));
    for bad in [
        json!("24:00"),
        json!("6:30"),
        json!("06:60"),
        json!("06:30:00"),
        json!(630),
    ] {
        let rejected = s.apply_patch(&json!({"daily_reset": bad}));
        assert_eq!(rejected, ["daily_reset"], "{bad}");
        assert_eq!(s.daily_reset, Some((6, 30)), "{bad}");
    }
    assert_eq!(from(json!({"daily_reset": "24:00"})).daily_reset, None);

    // A file from before the key has none.
    assert_eq!(
        from(json!({"daily_reset": "06:30"})).daily_reset_since,
        None
    );
    let set_at = json!("2026-12-24T14:00:00");
    assert_eq!(s.apply_patch(&json!({"daily_reset_since": set_at})), none);
    assert_eq!(s.to_json()["daily_reset_since"], set_at);
    assert_eq!(
        s.apply_patch(&json!({"daily_reset_since": "14:00"})),
        ["daily_reset_since"]
    );
    assert_eq!(s.to_json()["daily_reset_since"], set_at);

    assert_eq!(s.apply_patch(&json!({"palette": "AUTO"})), none);
    assert_eq!(s.palette, Palette::Auto);
    assert_eq!(s.apply_patch(&json!({"palette": "BLUE"})), none);
    assert_eq!(s.palette, Palette::Blue);
    assert_eq!(s.apply_patch(&json!({"palette": "blue"})), ["palette"]);
    assert_eq!(s.palette, Palette::Blue);
    assert_eq!(Palette::Auto.resolve(true), Palette::Thermal);
    assert_eq!(Palette::Auto.resolve(false), Palette::Blue);
    assert_eq!(Palette::Classic.resolve(false), Palette::Classic);
    assert_eq!(Palette::Thermal.next(), Palette::Classic);
    assert_eq!(Palette::Classic.next(), Palette::Blue);
    assert_eq!(Palette::Blue.next(), Palette::Auto);
    assert_eq!(Palette::Auto.next(), Palette::Thermal);

    // The version belongs to the file, not to a change of the settings.
    assert_eq!(
        s.apply_patch(&json!({"settings_version": 3})),
        ["settings_version"]
    );
    assert_eq!(s.settings_version, 2);

    let written = s.to_json();
    assert_eq!(from(written.clone()), s);
    let keys: Vec<&str> = written
        .as_object()
        .unwrap()
        .keys()
        .map(String::as_str)
        .collect();
    assert_eq!(
        keys[keys.len() - 7..],
        [
            "theme",
            "retention_days",
            "site_name",
            "total_since",
            "daily_reset",
            "daily_reset_since",
            "settings_version"
        ]
    );

    let cleared = s.apply_patch(&json!({"total_since": null, "daily_reset": null}));
    assert_eq!(cleared, none);
    assert_eq!((s.total_since, s.daily_reset), (None, None));
}
