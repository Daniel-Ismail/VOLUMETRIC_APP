//! The Python viewer's own files: its settings file as a settings patch, its volume log as
//! minutes.

use chrono::{NaiveDate, NaiveDateTime};
use mining_sentry_core::history::FIELDS;
use mining_sentry_core::settings::{Settings, SpeedMode};
use mining_sentry_core::tare::Tare;
use mining_sentry_core::units::Unit;
use mining_sentry_core::viewer_files::{
    SkippedLines, VIEWER_KEYS, minutes_from_viewer_csv, settings_patch_from_viewer,
};
use serde_json::{Value, json};

/// The clock of the import: noon of the day the minutes are of.
fn noon() -> NaiveDateTime {
    NaiveDate::from_ymd_opt(2026, 12, 10)
        .unwrap()
        .and_hms_opt(12, 0, 0)
        .unwrap()
}

fn malformed(n: usize) -> SkippedLines {
    SkippedLines {
        malformed: n,
        ..SkippedLines::default()
    }
}

/// `sensors` matrices of 8 x 8 zones, all at `mm`.
fn dist(sensors: usize, mm: f64) -> Value {
    json!(vec![vec![vec![mm; 8]; 8]; sensors])
}

/// A settings file as the viewer saves it, with the tare of `sensors` sensors and a key the
/// viewer does not have.
fn viewer_file(sensors: usize) -> String {
    let file = json!({
        "units": "in", "palette": "CLASSIC", "range": [0, 500],
        "range_auto": false, "tare_on": true,
        "raw_view": "avg", "avg_samples": 25,
        "fill_mode": "avg", "fill_around": 2,
        "tare_duration": [10.0, "s"],
        "belt_height": 900.0, "spacing": 350.0,
        "speed": 1200.0, "speed_mode": "auto", "time_base": "min",
        "density": 1600.0,
        "track_max": 60.0, "track_wobble": 35.0, "track_ref": -4.5,
        "tare": {"8": {"when": "2026-12-01 10:00", "dist": dist(sensors, 805.25)}},
        "window": [100, 100]
    });
    serde_json::to_string_pretty(&file).unwrap()
}

#[test]
fn viewer_settings_become_a_patch() {
    let patch = settings_patch_from_viewer(&viewer_file(3)).unwrap();
    let keys: Vec<&str> = patch
        .as_object()
        .unwrap()
        .keys()
        .map(String::as_str)
        .collect();
    assert_eq!(keys, VIEWER_KEYS);
    assert_eq!(patch["units"], "in");
    assert_eq!(patch["range"], json!([0, 500]));
    assert_eq!(patch["tare"]["8"]["dist"], dist(3, 805.25));
    // The values are checked where the patch is applied: "auto" is no speed mode any more.
    let mut settings = Settings::default();
    assert_eq!(settings.apply_patch(&patch), ["speed_mode"]);
    assert_eq!(settings.units, Unit::In);
    assert_eq!(settings.range_hi_mm, Some(500.0));
    assert_eq!(settings.speed_mode, SpeedMode::Manual);
}

#[test]
fn garbage_is_refused() {
    for text in [
        "not json",
        "[1,2]",
        "",
        "12",
        "null",
        "{}",
        r#"{"window": 1}"#,
    ] {
        let error = settings_patch_from_viewer(text).unwrap_err();
        assert!(error.starts_with("not a settings file"), "{text}: {error}");
    }
}

#[test]
fn a_tare_of_another_sensor_count_is_skipped() {
    let mut own = Tare::new(3, 8);
    own.edit(0, 0, Some(801.25));
    let mut settings = Settings {
        tare: own.to_json(),
        ..Settings::default()
    };
    let mut patch = settings_patch_from_viewer(&viewer_file(2)).unwrap();
    let theirs = patch.as_object_mut().unwrap().remove("tare").unwrap();
    assert_eq!(settings.apply_patch(&patch), ["speed_mode"]);
    let mut tare = Tare::from_json(&settings.tare, 3, 8);
    assert!(tare.take(&theirs).is_empty());
    assert_eq!(tare.to_json(), settings.tare);
    assert!(!tare.undo(), "nothing changed, nothing to undo");
    assert_eq!(settings.units, Unit::In);
    assert_eq!(settings.belt_height_mm, 900.0);
    assert_eq!(settings.track_ref_mm, -4.5);
}

#[test]
fn viewer_minutes_are_parsed() {
    let text = "2026-12-10T10:02,1.5,60,2.4,500,-3.5,12\r\n\
                2026-12-10T10:00,0.25,30,,500,,\r\n\
                \r\n\
                2026-12-10T10:0x,1,60,,500,,\r\n\
                2026-12-10T10:01,1,60,,500,,\r\n";
    let (rows, skipped) = minutes_from_viewer_csv(text, noon());
    let at = |m| {
        NaiveDate::from_ymd_opt(2026, 12, 10)
            .unwrap()
            .and_hms_opt(10, m, 0)
            .unwrap()
    };
    let minutes: Vec<_> = rows.iter().map(|r| r.minute).collect();
    assert_eq!(minutes, [at(0), at(1), at(2)]);
    assert_eq!(skipped, malformed(1));
    assert_eq!(rows[0].mass_t, None);
    assert_eq!(rows[2].mass_t, Some(2.4));
    assert_eq!(rows[2].centre_mm, Some(-3.5));
}

#[test]
fn the_header_is_not_a_skipped_line() {
    let text = format!("{}\r\n2026-12-10T10:00,1,60,,500,,\r\n", FIELDS.join(","));
    let (rows, skipped) = minutes_from_viewer_csv(&text, noon());
    assert_eq!((rows.len(), skipped), (1, malformed(0)));
    assert_eq!(
        minutes_from_viewer_csv("", noon()),
        (Vec::new(), malformed(0))
    );
}

#[test]
fn a_minute_with_a_figure_that_is_not_finite_is_skipped() {
    let text = "2026-12-10T10:00,nan,60,,500,,\n\
                2026-12-10T10:01,1,60,,inf,,\n\
                2026-12-10T10:02,1,60,,500,nan,\n\
                2026-12-10T10:03,1,60,,500,,\n";
    let (rows, skipped) = minutes_from_viewer_csv(text, noon());
    assert_eq!((rows.len(), skipped), (1, malformed(3)));
}

#[test]
fn a_byte_order_mark_is_no_part_of_either_file() {
    let settings = format!("\u{feff}{}", viewer_file(3));
    let patch = settings_patch_from_viewer(&settings).unwrap();
    assert_eq!(patch["units"], "in");
    let header = FIELDS.join(",");
    for text in [
        format!("\u{feff}{header}\r\n2026-12-10T10:00,1,60,,500,,\r\n"),
        "\u{feff}2026-12-10T10:00,1,60,,500,,\r\n".to_string(),
    ] {
        let (rows, skipped) = minutes_from_viewer_csv(&text, noon());
        assert_eq!((rows.len(), skipped), (1, malformed(0)), "{text:?}");
    }
}

#[test]
fn a_minute_after_the_clock_is_skipped() {
    // The minute that starts now and the next one are within the tolerance.
    let text = "2026-12-10T12:00,1,60,,500,,\n\
                2026-12-10T12:01,1,60,,500,,\n\
                2026-12-10T12:02,1,60,,500,,\n";
    let (rows, skipped) = minutes_from_viewer_csv(text, noon());
    assert_eq!(rows.len(), 2);
    let future = SkippedLines {
        future: 1,
        ..SkippedLines::default()
    };
    assert_eq!(skipped, future);
}

#[test]
fn a_minute_given_twice_is_taken_once() {
    let text = "2026-12-10T10:00,1,60,,500,,\n\
                2026-12-10T10:00,2,60,,500,,\n";
    let (rows, skipped) = minutes_from_viewer_csv(text, noon());
    assert_eq!((rows.len(), rows[0].vol_m3), (1, 1.0));
    assert_eq!(skipped.duplicate, 1);
}

#[test]
fn skipped_lines_name_their_causes() {
    let text = |malformed, duplicate, future| {
        SkippedLines {
            malformed,
            duplicate,
            future,
        }
        .to_string()
    };
    assert_eq!(text(0, 0, 0), "0 lines skipped");
    assert_eq!(text(2, 0, 0), "2 lines skipped: 2 malformed");
    assert_eq!(
        text(1, 3, 2),
        "6 lines skipped: 1 malformed, 3 duplicate, 2 in the future"
    );
}
