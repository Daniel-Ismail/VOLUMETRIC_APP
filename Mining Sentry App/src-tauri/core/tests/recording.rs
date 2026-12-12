use chrono::{NaiveDate, NaiveDateTime};

use mining_sentry_core::parser::Frame;
use mining_sentry_core::recording::{
    KpiRowInput, Recorder, finished_text, frames_header, kpi_header, parse_replay_header,
    parse_replay_row, recording_base, replay_title, replay_wait,
};

fn at(h: u32, m: u32, s: u32, ms: u32) -> NaiveDateTime {
    NaiveDate::from_ymd_opt(2026, 12, 10)
        .unwrap()
        .and_hms_milli_opt(h, m, s, ms)
        .unwrap()
}

fn frame8(sensor: u8) -> Frame {
    Frame {
        sensor,
        res: 8,
        values: (0..64).map(|i| 700.0 + i as f32).collect(),
    }
}

fn kpi_input() -> KpiRowInput {
    KpiRowInput {
        peak_mm: 123.45,
        mean_mm: 40.0,
        occ_pct: 12.25,
        vol_mm3: 1234567.6,
        flow_mm3s: 5000.4,
        total_mm3: 98765432.1,
        speed_used: 2000.0,
        speed_meas: None,
        direction: "forward".to_string(),
        centre_mm: Some(-3.25),
        track_state: "steady".to_string(),
        paused: true,
        fresh: false,
    }
}

#[test]
fn headers() {
    let f = frames_header();
    assert_eq!(f.len(), 68);
    assert_eq!(f[..4], ["time", "t_s", "sensor", "res"]);
    assert_eq!(f[4], "d00");
    assert_eq!(f[67], "d63");
    let k = kpi_header();
    assert_eq!(k.len(), 15);
    assert_eq!(k[..4], ["time", "t_s", "peak_mm", "mean_mm"]);
    assert_eq!(
        k[4..],
        [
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
            "fresh"
        ]
    );
}

#[test]
fn base_name_and_files() {
    assert_eq!(
        recording_base(at(10, 10, 10, 999)),
        "recording_20261210_101010"
    );
    let rec = Recorder::new(at(10, 10, 10, 0), 100.0);
    assert_eq!(rec.name, "recording_20261210_101010");
    assert_eq!(
        rec.file_names(),
        [
            "recording_20261210_101010_frames.csv".to_string(),
            "recording_20261210_101010_kpi.csv".to_string()
        ]
    );
    assert_eq!(rec.duration_s(at(10, 11, 10, 500)), 60.5);
}

#[test]
fn frame_row_format() {
    let mut rec = Recorder::new(at(9, 0, 0, 0), 5.0);
    assert_eq!(rec.t0, None);
    // The first row written sets the origin of t_s.
    let first = rec.frame_row(&frame8(1), 10.0, at(9, 0, 1, 0));
    assert_eq!(first[1], "0.000");
    assert_eq!(rec.t0, Some(10.0));
    let row = rec.frame_row(&frame8(3), 12.3456, at(14, 7, 31, 42));
    assert_eq!(row.len(), 68);
    assert_eq!(row[0], "2026-12-10 14:07:31.042");
    assert_eq!(row[1], "2.346");
    assert_eq!(row[2], "3");
    assert_eq!(row[3], "8");
    assert_eq!(row[4], "700");
    assert_eq!(row[67], "763");
    assert_eq!(rec.frames, 2);

    // Milliseconds are truncated, not rounded.
    let late = NaiveDate::from_ymd_opt(2026, 12, 10)
        .unwrap()
        .and_hms_nano_opt(23, 59, 59, 999_900_000)
        .unwrap();
    assert_eq!(
        rec.frame_row(&frame8(1), 13.0, late)[0],
        "2026-12-10 23:59:59.999"
    );

    // A 4x4 frame fills 16 value cells, then 48 empty ones.
    let small = Frame {
        sensor: 2,
        res: 4,
        values: vec![
            0.0, -5.0, 812.0, 99.0, 1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0, 9.0, 10.0, 11.0, 12.0,
        ],
    };
    let row = rec.frame_row(&small, 14.0, at(14, 7, 32, 0));
    assert_eq!(row.len(), 68);
    assert_eq!(row[3], "4");
    assert_eq!(row[4..8], ["0", "-5", "812", "99"]);
    assert_eq!(row[19], "12");
    assert!(row[20..].iter().all(String::is_empty));
}

#[test]
fn kpi_row_format() {
    let mut rec = Recorder::new(at(9, 0, 0, 0), 0.0);
    // A key-figure row also sets the shared origin when it comes first.
    let row = rec.kpi_row(&kpi_input(), 20.0, at(9, 0, 1, 250));
    assert_eq!(rec.t0, Some(20.0));
    assert_eq!(rec.kpi_rows, 1);
    assert_eq!(
        row,
        [
            "2026-12-10 09:00:01.250",
            "0.000",
            "123.5",
            "40.0",
            "12.2",
            "1234568",
            "5000",
            "98765432",
            "2000",
            "",
            "forward",
            "-3.2",
            "steady",
            "1",
            "0"
        ]
    );
    let frame = rec.frame_row(&frame8(1), 21.5, at(9, 0, 2, 750));
    assert_eq!(frame[1], "1.500");

    let mut k = kpi_input();
    k.speed_used = 1234.5;
    k.speed_meas = Some(1180.04);
    k.centre_mm = None;
    k.paused = false;
    k.fresh = true;
    k.direction = String::new();
    let row = rec.kpi_row(&k, 22.0, at(9, 0, 3, 0));
    assert_eq!(row[1], "2.000");
    assert_eq!(row[8], "1234.5");
    assert_eq!(row[9], "1180.0");
    assert_eq!(row[10], "");
    assert_eq!(row[11], "");
    assert_eq!(row[13], "0");
    assert_eq!(row[14], "1");

    // Six significant digits for the speed in use, as the viewer's "g".
    k.speed_used = 1234567.0;
    assert_eq!(rec.kpi_row(&k, 23.0, at(9, 0, 4, 0))[8], "1.23457e+06");
    k.speed_meas = Some(f64::NAN);
    k.centre_mm = Some(f64::INFINITY);
    let row = rec.kpi_row(&k, 24.0, at(9, 0, 5, 0));
    assert_eq!(row[9], "");
    assert_eq!(row[11], "");
}

#[test]
fn flush_cadence() {
    let mut rec = Recorder::new(at(9, 0, 0, 0), 100.0);
    assert!(!rec.flush_due(100.5));
    assert!(rec.flush_due(101.0));
    assert!(!rec.flush_due(101.9));
    assert!(rec.flush_due(102.2));
}

#[test]
fn replay_parsing() {
    let head = frames_header().join(",");
    assert!(parse_replay_header(&head).is_some());
    assert!(parse_replay_header(&format!("{head}\r\n")).is_some());
    assert!(parse_replay_header("time,t_s,sensor,res").is_some());
    assert!(parse_replay_header("time,t_s,sensor").is_none());
    assert!(parse_replay_header("time,t_s,peak_mm,mean_mm").is_none());
    assert!(parse_replay_header("\u{feff}time,t_s,sensor,res").is_none());

    let mut rec = Recorder::new(at(9, 0, 0, 0), 0.0);
    rec.frame_row(&frame8(2), 4.0, at(9, 0, 0, 0));
    let mut cells = rec.frame_row(&frame8(2), 5.25, at(9, 0, 1, 0));
    cells[4] = "12.0".to_string();
    cells[5] = "-7.9".to_string();
    let line = format!("{}\r\n", cells.join(","));
    let (t, f) = parse_replay_row(&line).expect("a frame row");
    assert_eq!(t, 1.25);
    assert_eq!(f.sensor, 2);
    assert_eq!(f.res, 8);
    assert_eq!(f.values.len(), 64);
    assert_eq!(f.values[0], 12.0);
    assert_eq!(f.values[1], -7.0);
    assert_eq!(f.values[63], 763.0);

    // A 4x4 row with or without its 48 empty cells.
    let small = "2026-12-10 09:00:00.000,0.500,1,4,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16";
    let (_, f) = parse_replay_row(small).unwrap();
    assert_eq!(f.res, 4);
    assert_eq!(f.values, (1..=16).map(|v| v as f32).collect::<Vec<_>>());
    assert!(parse_replay_row(&format!("{small}{}", ",".repeat(48))).is_some());

    // Rows the viewer skips.
    let short = cells[..60].join(",");
    assert!(parse_replay_row(&short).is_none());
    assert!(parse_replay_row("").is_none());
    let mut bad = cells.clone();
    bad[3] = "6".to_string();
    assert!(parse_replay_row(&bad.join(",")).is_none());
    let mut bad = cells.clone();
    bad[10] = "x".to_string();
    assert!(parse_replay_row(&bad.join(",")).is_none());
    let mut bad = cells.clone();
    bad[1] = "".to_string();
    assert!(parse_replay_row(&bad.join(",")).is_none());
    let mut bad = cells.clone();
    bad[2] = "2.0".to_string();
    assert!(parse_replay_row(&bad.join(",")).is_none());
    let mut bad = cells.clone();
    bad[7] = "nan".to_string();
    assert!(parse_replay_row(&bad.join(",")).is_none());

    assert_eq!(replay_wait(None, 5.0), 0.0);
    assert_eq!(replay_wait(Some(1.0), 3.5), 1.0);
    assert!((replay_wait(Some(1.0), 1.2) - 0.2).abs() < 1e-12);
    assert_eq!(replay_wait(Some(3.0), 2.0), 0.0);
    assert_eq!(replay_wait(Some(3.0), 3.0), 0.0);

    assert_eq!(
        replay_title("C:\\x\\recording_20261210_101010_frames.csv"),
        "recording_20261210_101010"
    );
    assert_eq!(
        replay_title("/home/x/recording_20261210_101010_frames.csv"),
        "recording_20261210_101010"
    );
    assert_eq!(replay_title("C:/x/other.csv"), "other.csv");
    assert_eq!(finished_text(12345), "REPLAY · finished · 12,345 frames");
    assert_eq!(finished_text(7), "REPLAY · finished · 7 frames");
    assert_eq!(
        finished_text(1234567),
        "REPLAY · finished · 1,234,567 frames"
    );
}
