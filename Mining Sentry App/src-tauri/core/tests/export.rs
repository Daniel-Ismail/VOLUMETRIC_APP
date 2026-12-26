use chrono::{NaiveDate, NaiveDateTime, TimeDelta};
use serde_json::json;

use mining_sentry_core::export::{
    Cell, LiveState, Period, PeriodFigures, Sheet, SheetContext, export_period, sheets, spike_csv,
    stamp_name, track_sub, track_summary, volume_csv, window_lines,
};
use mining_sentry_core::filter::{FillMode, FilterSettings, SpikeStats};
use mining_sentry_core::flow::{Integrator, MinuteRow};
use mining_sentry_core::history::VolumeLog;
use mining_sentry_core::settings::{Settings, SpeedMode};
use mining_sentry_core::units::{TimeBase, Unit};

fn on(day: u32, h: u32, m: u32, s: u32) -> NaiveDateTime {
    NaiveDate::from_ymd_opt(2026, 12, day)
        .unwrap()
        .and_hms_opt(h, m, s)
        .unwrap()
}

fn at(h: u32, m: u32, s: u32) -> NaiveDateTime {
    on(10, h, m, s)
}

fn close(a: f64, b: f64) -> bool {
    (a - b).abs() <= 1e-9 * b.abs().max(1.0)
}

fn row(
    minute: NaiveDateTime,
    vol_m3: f64,
    live_s: f64,
    centre_mm: Option<f64>,
    wander_mm: Option<f64>,
) -> MinuteRow {
    MinuteRow {
        minute,
        vol_m3,
        live_s,
        mass_t: None,
        speed_mms: 1000.0,
        centre_mm,
        wander_mm,
    }
}

fn filter() -> FilterSettings {
    FilterSettings {
        on: true,
        max_height_mm: 680.0,
        spike_mm: 120.0,
        confirm: 3,
        fill: FillMode::Hold,
        around: 1,
    }
}

fn context() -> SheetContext {
    SheetContext {
        n: 3,
        res: 8,
        mesh: 4,
        link: "COM3 · 921600".to_string(),
        settings_file: r"C:\ms\data\settings.json".to_string(),
        volume_log: r"C:\ms\data\mining_sentry.db".to_string(),
        export_dir: r"C:\ms\exports".to_string(),
    }
}

/// The sheets in m per hour without a density.
fn typed_sheets_m(
    f: &PeriodFigures,
    settings: &Settings,
    live: Option<&LiveState>,
    now: NaiveDateTime,
) -> Vec<Sheet> {
    sheets(
        f,
        settings,
        &filter(),
        &context(),
        Unit::M,
        TimeBase::Hour,
        None,
        live,
        now,
    )
}

/// The sheets of [`typed_sheets_m`] as their names and texts, the header row first.
fn sheets_m(
    f: &PeriodFigures,
    settings: &Settings,
    live: Option<&LiveState>,
    now: NaiveDateTime,
) -> Vec<(String, Vec<Vec<String>>)> {
    typed_sheets_m(f, settings, live, now)
        .into_iter()
        .map(|sheet| {
            let mut rows = vec![sheet.header];
            for row in &sheet.rows {
                rows.push(row.iter().map(|cell| cell.text()).collect());
            }
            (sheet.name, rows)
        })
        .collect()
}

/// The row of `sheet` whose first cell is `item`.
fn item(sheet: &[Vec<String>], item: &str) -> Vec<String> {
    sheet
        .iter()
        .find(|r| r[0] == item)
        .unwrap_or_else(|| panic!("no row {item:?}"))
        .clone()
}

#[test]
fn period_titles() {
    let all = [
        Period::Reset,
        Period::Hour,
        Period::Today,
        Period::Day24,
        Period::All,
    ];
    let keys: Vec<&str> = all.iter().map(|p| p.key()).collect();
    assert_eq!(keys, ["reset", "hour", "today", "24h", "all"]);
    let titles: Vec<&str> = all.iter().map(|p| p.title()).collect();
    assert_eq!(
        titles,
        [
            "SINCE RESET",
            "LAST HOUR",
            "TODAY",
            "LAST 24 H",
            "ALL LOGGED"
        ]
    );
    let descriptions: Vec<&str> = all.iter().map(|p| p.description()).collect();
    assert_eq!(
        descriptions,
        [
            "since RESET TOTAL",
            "the last 60 minutes",
            "since midnight",
            "the last 24 hours",
            "the whole volume log"
        ]
    );
    let parts: Vec<&str> = all.iter().map(|p| p.file_part()).collect();
    assert_eq!(
        parts,
        ["since_reset", "last_hour", "today", "last_24h", "all"]
    );
}

#[test]
fn reset_period_uses_live_totals() {
    let mut integ = Integrator::new(at(10, 0, 0));
    integ.total_mm3 = 2.5e9;
    integ.total_live_s = 3600.0;
    let log = VolumeLog::new();
    let f = export_period(Period::Reset, &log, &integ, None, 50.0, 30.0, at(11, 0, 0));
    assert_eq!(f.title, "SINCE RESET");
    assert_eq!(f.label, "since reset 10:00");
    assert_eq!(f.t0, Some(at(10, 0, 0)));
    assert_eq!(f.t1, at(11, 0, 0));
    assert_eq!(f.vol_mm3, 2.5e9);
    assert_eq!(f.live_s, 3600.0);
    assert_eq!(f.mass_kg, None);
    assert!(!f.running);
    assert!(f.rows.is_empty());

    let (line1, line2) = window_lines(&f, Unit::M, TimeBase::Hour);
    assert_eq!(
        line1,
        "SINCE RESET  ·  2026-12-10 10:00  →  11:00  ·  0 minutes with data"
    );
    assert_eq!(
        line2,
        "2.5 m³  ·  no density  ·  1:00:00 live  ·  mean flow 2.5 m³/h  ·  tracking OK"
    );
    assert_eq!(track_summary(&f), "OK");
    assert_eq!(track_sub(&f), "0 min wander  ·  0 min wobble");

    let f = export_period(
        Period::Reset,
        &log,
        &integ,
        Some(1500.0),
        50.0,
        30.0,
        at(11, 0, 0),
    );
    assert!(close(f.mass_kg.unwrap(), 3750.0));
    let (_, line2) = window_lines(&f, Unit::M, TimeBase::Hour);
    assert_eq!(
        line2,
        "2.5 m³  ·  3.75 t  ·  1:00:00 live  ·  mean flow 2.5 m³/h  ·  tracking OK"
    );
}

#[test]
fn hour_period_sums_rows() {
    let now = at(10, 30, 20);
    let mut log = VolumeLog::new();
    log.load(
        vec![
            row(at(9, 20, 0), 9.0, 60.0, None, None),
            row(at(9, 45, 0), 0.5, 60.0, Some(60.0), Some(10.0)),
            row(at(10, 0, 0), 0.5, 20.0, Some(-10.0), Some(40.0)),
            row(at(10, 15, 0), 0.2, 60.0, Some(-50.0), Some(30.0)),
        ],
        now,
    );
    let mut integ = Integrator::new(at(8, 0, 0));
    integ.acc.vol = 1e8;
    integ.acc.live = 12.0;
    integ.acc.spd = 12000.0;

    let f = export_period(Period::Hour, &log, &integ, Some(1500.0), 50.0, 30.0, now);
    assert_eq!(f.title, "LAST HOUR");
    assert_eq!(f.label, "the last 60 minutes");
    assert_eq!(f.t0, Some(now - TimeDelta::hours(1)));
    assert_eq!(f.minutes, 4);
    assert!(f.running);
    let last = f.rows.last().unwrap();
    assert_eq!(last.minute, at(10, 30, 0));
    assert!(close(last.vol_m3, 0.1));
    assert_eq!(last.live_s, 12.0);
    assert_eq!(last.speed_mms, 1000.0);
    assert_eq!(last.centre_mm, None);
    assert!(close(f.vol_mm3, 1.3e9));
    assert!(close(f.live_s, 152.0));
    // Only the running minute carries a mass.
    assert!(close(f.mass_kg.unwrap(), 150.0));
    // 10:00 has the highest flow but only 20 live seconds.
    assert!(close(f.peak_flow_mm3s.unwrap(), 0.5e9 / 60.0));
    assert_eq!(f.peak_minute, Some(at(9, 45, 0)));
    assert_eq!(f.wander_minutes, 1);
    assert_eq!(f.wobble_minutes, 1);
    assert_eq!(track_summary(&f), "1 min WANDER");
    assert_eq!(track_sub(&f), "1 min wander  ·  1 min wobble");
    let (line1, _) = window_lines(&f, Unit::M, TimeBase::Hour);
    assert_eq!(
        line1,
        "LAST HOUR  ·  2026-12-10 09:30  →  10:30  ·  4 minutes with data"
    );

    // Nothing in the running minute: it is not added.
    let idle = Integrator::new(at(8, 0, 0));
    let f = export_period(Period::Hour, &log, &idle, None, 50.0, 30.0, now);
    assert!(!f.running);
    assert_eq!(f.minutes, 3);
    assert_eq!(f.mass_kg, None);

    // The running minute keeps the integrator's minute when `now` is already in the next one.
    let mut late = Integrator::new(at(8, 0, 0));
    late.step(100.0, at(10, 29, 50), true, 1e6, 1000.0, None);
    late.step(101.0, at(10, 29, 51), true, 1e6, 1000.0, None);
    assert_eq!(late.minute(), Some(at(10, 29, 0)));
    let f = export_period(Period::Hour, &log, &late, None, 50.0, 30.0, now);
    assert!(f.running);
    assert_eq!(f.rows.last().unwrap().minute, at(10, 29, 0));
}

#[test]
fn today_24h_and_all_periods() {
    let now = at(10, 30, 20);
    // 1500 minutes from 09:00 the day before to 09:59 today.
    let start = on(9, 9, 0, 0);
    let rows: Vec<MinuteRow> = (0..1500)
        .map(|i| row(start + TimeDelta::minutes(i), 0.01, 60.0, None, None))
        .collect();
    let mut log = VolumeLog::new();
    log.load(rows, now);
    let idle = Integrator::new(on(9, 8, 0, 0));

    let f = export_period(Period::Today, &log, &idle, None, 50.0, 30.0, now);
    assert_eq!(f.label, "since midnight");
    assert_eq!(f.t0, Some(at(0, 0, 0)));
    assert_eq!(f.minutes, 600);

    let f = export_period(Period::Day24, &log, &idle, None, 50.0, 30.0, now);
    assert_eq!(f.label, "the last 24 hours");
    assert_eq!(f.t0, Some(on(9, 10, 30, 20)));
    assert_eq!(f.minutes, 1410);

    let f = export_period(Period::All, &log, &idle, None, 50.0, 30.0, now);
    assert_eq!(f.label, "all logged (2 days)");
    assert_eq!(f.t0, Some(start));
    assert_eq!(f.minutes, 1500);
    assert!(close(f.vol_mm3, 15e9));
    let (line1, _) = window_lines(&f, Unit::M, TimeBase::Hour);
    assert_eq!(
        line1,
        "ALL LOGGED  ·  2026-12-09 09:00  →  10:30  ·  1,500 minutes with data"
    );

    let mut one_day = VolumeLog::new();
    one_day.load(vec![row(at(10, 0, 0), 0.1, 60.0, None, None)], now);
    let f = export_period(Period::All, &one_day, &idle, None, 50.0, 30.0, now);
    assert_eq!(f.label, "all logged (1 day)");

    let f = export_period(Period::All, &VolumeLog::new(), &idle, None, 50.0, 30.0, now);
    assert_eq!(f.label, "all logged (nothing yet)");
    assert_eq!(f.t0, Some(now));
    assert_eq!(f.minutes, 0);
}

#[test]
fn spike_csv_layout() {
    let mut stats = SpikeStats::new(3, 8);
    stats.zone_hits[0] = 1;
    stats.frames[0] = 10;
    stats.zones[0] = 640;
    stats.high[0] = 2;
    stats.lone[0] = 1;
    stats.hist_excess[1] = 4;
    let rows = spike_csv(
        &stats,
        at(9, 0, 0),
        at(10, 0, 5),
        800.0,
        true,
        680.0,
        120.0,
        3,
        3,
    );
    assert_eq!(rows[0], ["Mining Sentry - spike statistics"]);
    assert_eq!(rows[1], ["counting since", "2026-12-10 09:00:00"]);
    assert_eq!(rows[2], ["saved", "2026-12-10 10:00:05"]);
    assert_eq!(
        rows[3],
        [
            "belt height mm",
            "800.0",
            "filter",
            "ON",
            "max height mm",
            "680",
            "spike mm",
            "120",
            "confirm frames",
            "3"
        ]
    );
    assert!(rows[4].is_empty());
    assert_eq!(
        rows[5],
        [
            "sensor",
            "frames",
            "zones checked",
            "too high",
            "lone spikes",
            "confirmed real",
            "removed",
            "outlier %"
        ]
    );
    assert_eq!(rows[6], ["S1", "10", "640", "2", "1", "0", "0", "0.469"]);
    assert_eq!(rows[8], ["S3", "0", "0", "0", "0", "0", "0", "0.000"]);
    assert!(rows[9].is_empty());
    assert_eq!(
        rows[10],
        ["S1 outliers per zone (as TOP VIEW: top row = far end along the belt)"]
    );
    // The last matrix row is written first.
    assert_eq!(rows[11], vec!["0"; 8]);
    assert_eq!(rows[18][0], "1");
    assert_eq!(
        rows[20][0],
        "S2 outliers per zone (as TOP VIEW: top row = far end along the belt)"
    );
    assert!(rows[39].is_empty());
    assert_eq!(
        rows[40],
        ["mm above highest neighbour (bin start)", "zones"]
    );
    assert_eq!(rows[41], ["0", "0"]);
    assert_eq!(rows[42], ["20", "4"]);
    assert_eq!(rows.len(), 41 + 60);

    // More sensors asked for than counted: only the counted ones are written.
    let rows = spike_csv(
        &stats,
        at(9, 0, 0),
        at(10, 0, 5),
        800.0,
        true,
        680.0,
        120.0,
        3,
        4,
    );
    assert_eq!(rows.len(), 41 + 60);
}

/// A period of one logged minute off track and the running minute.
fn period_with_running(now: NaiveDateTime) -> PeriodFigures {
    let mut log = VolumeLog::new();
    log.load(
        vec![row(at(10, 15, 0), 0.2, 60.0, Some(60.0), Some(40.0))],
        now,
    );
    let mut integ = Integrator::new(at(8, 0, 0));
    integ.acc.vol = 1e8;
    integ.acc.live = 12.0;
    integ.acc.spd = 12000.0;
    export_period(Period::Hour, &log, &integ, None, 50.0, 30.0, now)
}

#[test]
fn sheets_have_the_viewer_titles() {
    let now = at(10, 30, 20);
    let f = period_with_running(now);
    let out = sheets_m(&f, &Settings::default(), None, now);
    let names: Vec<&str> = out.iter().map(|(n, _)| n.as_str()).collect();
    assert_eq!(names, ["Summary", "Minutes", "Hours", "Days", "Settings"]);

    let summary = &out[0].1;
    let items: Vec<&str> = summary.iter().map(|r| r[0].as_str()).collect();
    assert_eq!(
        items,
        [
            "Item",
            "Period",
            "From",
            "To",
            "Total volume",
            "Total mass",
            "Live time",
            "Live time (s)",
            "Mean flow",
            "Peak flow (best minute)",
            "Minutes with data",
            "Minutes with belt wander",
            "Minutes with wobble",
            "Speed source",
            "Belt speed (in use)",
            "Measured speed (now)",
            "Direction (now)",
            "Load centre (now)",
            "Density",
            "Generated"
        ]
    );
    assert_eq!(summary[0], ["Item", "Value", "Unit / note"]);
    assert_eq!(summary[1], ["Period", "LAST HOUR", "the last 60 minutes"]);
    assert_eq!(item(summary, "Total volume"), ["Total volume", "0.3", "m³"]);
    assert_eq!(
        item(summary, "Total mass"),
        ["Total mass", "", "no density set"]
    );
    assert_eq!(
        item(summary, "Live time"),
        ["Live time", "0:01:12", "h:mm:ss"]
    );
    assert_eq!(item(summary, "Live time (s)"), ["Live time (s)", "72", "s"]);
    assert_eq!(item(summary, "Mean flow"), ["Mean flow", "15", "m³/h"]);
    assert_eq!(
        item(summary, "Peak flow (best minute)"),
        ["Peak flow (best minute)", "12", "m³/h"]
    );
    assert_eq!(
        item(summary, "Minutes with belt wander"),
        ["Minutes with belt wander", "1", "beyond 0.050 m"]
    );
    assert_eq!(
        item(summary, "Minutes with wobble"),
        ["Minutes with wobble", "1", "over 0.030 m peak to peak"]
    );

    let minutes = &out[1].1;
    assert_eq!(
        minutes[0],
        [
            "Minute",
            "Volume (m³)",
            "Mass (t)",
            "Live (s)",
            "Belt speed (m/h)",
            "Load centre (m)",
            "Swing p-p (m)",
            "Flow (m³/h)",
            "Wander",
            "Wobble",
            "Note"
        ]
    );
    assert_eq!(
        minutes[1],
        [
            "2026-12-10 10:15:00",
            "0.2",
            "",
            "60",
            "3600",
            "0.06",
            "0.04",
            "12",
            "yes",
            "yes",
            ""
        ]
    );
    assert_eq!(
        minutes[2],
        [
            "2026-12-10 10:30:00",
            "0.1",
            "",
            "12",
            "3600",
            "",
            "",
            "30",
            "",
            "",
            "running"
        ]
    );
    assert_eq!(minutes.len(), 3);

    // The hour and day buckets count the running minute too.
    let hours = &out[2].1;
    assert_eq!(
        hours[0],
        [
            "Hour",
            "Volume (m³)",
            "Mass (t)",
            "Live (s)",
            "Mean flow (m³/h)"
        ]
    );
    assert_eq!(hours[1], ["2026-12-10 09:00:00", "0", "", "0", "0"]);
    assert_eq!(hours[2], ["2026-12-10 10:00:00", "0.3", "", "72", "15"]);
    assert_eq!(hours.len(), 3);
    let days = &out[3].1;
    assert_eq!(
        days[0],
        [
            "Day",
            "Volume (m³)",
            "Mass (t)",
            "Live (s)",
            "Mean flow (m³/h)"
        ]
    );
    assert_eq!(days[1], ["2026-12-10 00:00:00", "0.3", "", "72", "15"]);
    assert_eq!(days.len(), 2);
}

#[test]
fn cell_texts() {
    assert_eq!(Cell::Empty.text(), "");
    assert_eq!(Cell::Text("yes".to_string()).text(), "yes");
    assert_eq!(Cell::Num(0.1 + 0.2).text(), "0.3");
    assert_eq!(Cell::Num(-0.0125).text(), "-0.0125");
    assert_eq!(Cell::Num(3.0).text(), "3");
    assert_eq!(Cell::Num(f64::NAN).text(), "");
    assert_eq!(Cell::Num(f64::INFINITY).text(), "");
    assert_eq!(Cell::Time(at(9, 5, 7)).text(), "2026-12-10 09:05:07");
}

#[test]
fn sheets_have_typed_cells_and_widths() {
    let now = at(10, 30, 20);
    let f = period_with_running(now);
    let out = typed_sheets_m(&f, &Settings::default(), None, now);
    let widths: Vec<&[f64]> = out.iter().map(|s| s.widths.as_slice()).collect();
    let buckets: &[f64] = &[17.0, 13.0, 12.0, 9.0, 18.0];
    assert_eq!(
        widths,
        [
            &[28.0, 22.0, 34.0],
            &[
                17.0, 13.0, 12.0, 9.0, 16.0, 16.0, 14.0, 14.0, 9.0, 9.0, 10.0
            ][..],
            buckets,
            buckets,
            &[28.0, 48.0, 10.0],
        ]
    );
    for sheet in &out {
        assert_eq!(sheet.header.len(), sheet.widths.len(), "{}", sheet.name);
        for row in &sheet.rows {
            assert_eq!(row.len(), sheet.header.len(), "{}", sheet.name);
        }
    }

    let text = |s: &str| Cell::Text(s.to_string());
    let value = |sheet: &Sheet, item: &str| {
        let row = sheet.rows.iter().find(|r| r[0].text() == item);
        row.unwrap_or_else(|| panic!("no row {item:?}"))[1].clone()
    };
    let summary = &out[0];
    assert_eq!(value(summary, "From"), Cell::Time(at(9, 30, 20)));
    assert_eq!(value(summary, "Generated"), Cell::Time(now));
    assert_eq!(value(summary, "Live time"), text("0:01:12"));
    assert_eq!(value(summary, "Live time (s)"), Cell::Num(72.0));
    assert_eq!(value(summary, "Minutes with data"), Cell::Num(2.0));
    assert_eq!(value(summary, "Total mass"), Cell::Empty);

    let first = &out[1].rows[0];
    assert_eq!(first[0], Cell::Time(at(10, 15, 0)));
    assert_eq!(first[1], Cell::Num(0.2));
    assert_eq!(first[2], Cell::Empty);
    assert_eq!(first[8..], [text("yes"), text("yes"), text("")]);
    assert_eq!(out[2].rows[1][0], Cell::Time(at(10, 0, 0)));
    assert_eq!(out[3].rows[0][0], Cell::Time(at(0, 0, 0)));

    assert_eq!(value(&out[4], "Sensors"), Cell::Num(3.0));
    assert_eq!(value(&out[4], "Resolution"), text("8x8"));
    assert_eq!(value(&out[4], "Retention (days)"), Cell::Num(30.0));
}

#[test]
fn settings_sheet_has_the_viewer_rows() {
    let now = at(10, 30, 20);
    let f = period_with_running(now);
    let mut settings = Settings {
        units: Unit::M,
        tare: json!({"8": {"dist": []}, "4": {"dist": []}}),
        ..Settings::default()
    };
    let live = LiveState {
        speed_used_mms: 1000.0,
        measured_mms: None,
        direction: String::new(),
        direction_sub: String::new(),
        offset_mm: f64::NAN,
    };
    let out = sheets_m(&f, &settings, Some(&live), now);
    assert_eq!(out[4].0, "Settings");
    let expected = [
        ["Setting", "Value", "Unit"],
        ["Belt height", "0.8", "m"],
        ["Sensor spacing", "0.3", "m"],
        ["Sensors", "3", ""],
        ["Resolution", "8x8", "zones"],
        ["Mesh samples per zone", "4", ""],
        ["Speed source", "MANUAL", ""],
        ["Belt speed (in use)", "3600", "m/h"],
        ["Time base", "per hour", ""],
        ["Density", "", "t/m³"],
        ["Units", "m", ""],
        ["Max wander", "0.05", "m"],
        ["Wobble limit (peak to peak)", "0.03", "m"],
        ["Load centre reference", "0", "m"],
        ["Outlier filter", "ON", ""],
        ["Max height", "0.68", "m"],
        ["Spike", "0.12", "m"],
        ["Confirm frames", "3", ""],
        ["Fill", "HOLD  1", ""],
        ["Tare", "ON  ·  set for 4x4, 8x8", ""],
        ["Palette", "AUTO", ""],
        ["Colour range", "0.000 .. 0.800", "m"],
        ["Source", "COM3 · 921600", ""],
        ["Settings file", r"C:\ms\data\settings.json", ""],
        ["Volume log", r"C:\ms\data\mining_sentry.db", ""],
        ["Export folder", r"C:\ms\exports", ""],
        ["Theme", "system", ""],
        ["Retention (days)", "30", ""],
    ];
    assert_eq!(out[4].1, expected);

    settings.tare_on = false;
    settings.tare = json!({});
    settings.range_auto = true;
    let out = sheets_m(&f, &settings, None, now);
    let rows = &out[4].1;
    assert_eq!(item(rows, "Tare"), ["Tare", "OFF  ·  not set", ""]);
    assert_eq!(item(rows, "Colour range"), ["Colour range", "AUTO", "m"]);
    assert_eq!(
        item(rows, "Belt speed (in use)"),
        ["Belt speed (in use)", "", "m/h"]
    );

    // No live state: both sheets take the MANUAL speed (the viewer writes `speed_used()` in
    // both), and nothing in another mode.
    settings.speed_mms = 500.0;
    let out = sheets_m(&f, &settings, None, now);
    for sheet in [&out[0].1, &out[4].1] {
        assert_eq!(
            item(sheet, "Belt speed (in use)"),
            ["Belt speed (in use)", "1800", "m/h"]
        );
    }
    settings.speed_mode = SpeedMode::Board;
    let out = sheets_m(&f, &settings, None, now);
    for sheet in [&out[0].1, &out[4].1] {
        assert_eq!(
            item(sheet, "Belt speed (in use)"),
            ["Belt speed (in use)", "", "m/h"]
        );
    }
}

#[test]
fn volume_csv_and_names() {
    let mut log = VolumeLog::new();
    log.load(
        vec![row(at(10, 15, 0), 0.2, 60.0, None, None)],
        at(10, 30, 0),
    );
    assert_eq!(
        volume_csv(&log),
        [
            "minute,vol_m3,live_s,mass_t,speed_mms,centre_mm,wander_mm",
            "2026-12-10T10:15,0.2,60,,1000,,"
        ]
    );
    assert_eq!(
        stamp_name("spike_stats", at(9, 5, 7), "csv"),
        "spike_stats_20261210_090507.csv"
    );
}

#[test]
fn sheets_fill_the_live_rows() {
    let now = at(10, 30, 20);
    let f = export_period(
        Period::Hour,
        &VolumeLog::new(),
        &Integrator::new(at(8, 0, 0)),
        None,
        50.0,
        30.0,
        now,
    );
    let settings = Settings::default();
    let live = LiveState {
        speed_used_mms: 1000.0,
        measured_mms: Some(950.0),
        direction: "▲ FORWARD".to_string(),
        direction_sub: "along the belt (▲ arrow)".to_string(),
        offset_mm: -12.5,
    };
    let out = sheets_m(&f, &settings, Some(&live), now);
    let summary = &out[0].1;
    assert_eq!(
        item(summary, "Belt speed (in use)"),
        ["Belt speed (in use)", "3600", "m/h"]
    );
    assert_eq!(
        item(summary, "Measured speed (now)"),
        ["Measured speed (now)", "3420", "m/h"]
    );
    assert_eq!(
        item(summary, "Direction (now)"),
        ["Direction (now)", "▲ FORWARD", "along the belt (▲ arrow)"]
    );
    assert_eq!(
        item(summary, "Load centre (now)"),
        ["Load centre (now)", "-0.0125", "m"]
    );

    let still = LiveState {
        speed_used_mms: 0.0,
        measured_mms: None,
        direction: "—".to_string(),
        direction_sub: "no moving load seen".to_string(),
        offset_mm: f64::NAN,
    };
    let out = sheets_m(&f, &settings, Some(&still), now);
    let summary = &out[0].1;
    assert_eq!(item(summary, "Belt speed (in use)")[1], "");
    assert_eq!(item(summary, "Measured speed (now)")[1], "");
    assert_eq!(item(summary, "Load centre (now)")[1], "");

    let out = sheets_m(&f, &settings, None, now);
    let summary = &out[0].1;
    assert_eq!(
        item(summary, "Measured speed (now)"),
        ["Measured speed (now)", "", "m/h"]
    );
    assert_eq!(
        item(summary, "Direction (now)"),
        ["Direction (now)", "", ""]
    );
    assert_eq!(
        item(summary, "Load centre (now)"),
        ["Load centre (now)", "", "m"]
    );
}
