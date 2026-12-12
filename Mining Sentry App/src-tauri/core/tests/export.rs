use chrono::{NaiveDate, NaiveDateTime, TimeDelta};

use mining_sentry_core::export::{
    LiveState, Period, export_period, period_texts, sheets, spike_csv, stamp_name, track_summary,
    volume_csv,
};
use mining_sentry_core::filter::SpikeStats;
use mining_sentry_core::flow::{Integrator, MinuteRow};
use mining_sentry_core::history::VolumeLog;
use mining_sentry_core::settings::Settings;
use mining_sentry_core::units::{TimeBase, Unit};

fn at(h: u32, m: u32, s: u32) -> NaiveDateTime {
    NaiveDate::from_ymd_opt(2026, 12, 10)
        .unwrap()
        .and_hms_opt(h, m, s)
        .unwrap()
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

fn text<'a>(texts: &'a [(String, String)], label: &str) -> &'a str {
    texts
        .iter()
        .find(|(l, _)| l == label)
        .map(|(_, v)| v.as_str())
        .unwrap_or_else(|| panic!("no line {label:?} in {texts:?}"))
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

    let texts = period_texts(&f, Unit::M, TimeBase::Hour);
    assert!(texts.contains(&("Total volume".to_string(), "2.5 m³".to_string())));
    assert_eq!(text(&texts, "Total mass"), "no density set");
    assert_eq!(text(&texts, "Live time"), "1:00:00");
    assert_eq!(text(&texts, "Mean flow"), "2.5 m³/h");
    assert_eq!(text(&texts, "Peak flow (best minute)"), "2.5 m³/h");
    assert_eq!(track_summary(&f), "OK");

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
    let texts = period_texts(&f, Unit::M, TimeBase::Hour);
    assert_eq!(text(&texts, "Total mass"), "3.75 t");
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
    let texts = period_texts(&f, Unit::M, TimeBase::Hour);
    assert_eq!(text(&texts, "Minutes with data"), "4");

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
}

#[test]
fn sheets_have_the_viewer_titles() {
    let now = at(10, 30, 20);
    let mut log = VolumeLog::new();
    log.load(vec![row(at(10, 15, 0), 0.2, 60.0, None, None)], now);
    let integ = Integrator::new(at(8, 0, 0));
    let f = export_period(Period::Hour, &log, &integ, None, 50.0, 30.0, now);
    let settings = Settings::default();
    let out = sheets(
        &f,
        &log,
        &settings,
        Unit::M,
        TimeBase::Hour,
        None,
        None,
        now,
    );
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
    assert_eq!(summary[5], ["Total mass", "", "no density set"]);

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
    assert_eq!(minutes.len(), 2);
    assert_eq!(
        out[2].1[0],
        [
            "Hour",
            "Volume (m³)",
            "Mass (t)",
            "Live (s)",
            "Mean flow (m³/h)"
        ]
    );
    assert_eq!(
        out[3].1[0],
        [
            "Day",
            "Volume (m³)",
            "Mass (t)",
            "Live (s)",
            "Mean flow (m³/h)"
        ]
    );
    assert_eq!(out[4].1[1][0], "units");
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
    let log = VolumeLog::new();
    let integ = Integrator::new(at(8, 0, 0));
    let f = export_period(Period::Hour, &log, &integ, None, 50.0, 30.0, now);
    let settings = Settings::default();
    let live = LiveState {
        speed_used_mms: 1000.0,
        measured_mms: Some(950.0),
        direction: "▲ FORWARD".to_string(),
        direction_sub: "along the belt (▲ arrow)".to_string(),
        offset_mm: -12.5,
    };
    let out = sheets(
        &f,
        &log,
        &settings,
        Unit::M,
        TimeBase::Hour,
        None,
        Some(&live),
        now,
    );
    let summary = &out[0].1;
    let item = |name: &str| summary.iter().find(|r| r[0] == name).unwrap().clone();
    assert_eq!(
        item("Belt speed (in use)"),
        ["Belt speed (in use)", "3600", "m/h"]
    );
    assert_eq!(
        item("Measured speed (now)"),
        ["Measured speed (now)", "3420", "m/h"]
    );
    assert_eq!(
        item("Direction (now)"),
        ["Direction (now)", "▲ FORWARD", "along the belt (▲ arrow)"]
    );
    assert_eq!(
        item("Load centre (now)"),
        ["Load centre (now)", "-0.0125", "m"]
    );

    let still = LiveState {
        speed_used_mms: 0.0,
        measured_mms: None,
        direction: "—".to_string(),
        direction_sub: "no moving load seen".to_string(),
        offset_mm: f64::NAN,
    };
    let out = sheets(
        &f,
        &log,
        &settings,
        Unit::M,
        TimeBase::Hour,
        None,
        Some(&still),
        now,
    );
    let summary = &out[0].1;
    let item = |name: &str| summary.iter().find(|r| r[0] == name).unwrap().clone();
    assert_eq!(item("Belt speed (in use)")[1], "");
    assert_eq!(item("Measured speed (now)")[1], "");
    assert_eq!(item("Load centre (now)")[1], "");

    let out = sheets(
        &f,
        &log,
        &settings,
        Unit::M,
        TimeBase::Hour,
        None,
        None,
        now,
    );
    let summary = &out[0].1;
    let item = |name: &str| summary.iter().find(|r| r[0] == name).unwrap().clone();
    assert_eq!(
        item("Measured speed (now)"),
        ["Measured speed (now)", "", "m/h"]
    );
    assert_eq!(item("Direction (now)"), ["Direction (now)", "", ""]);
    assert_eq!(item("Load centre (now)"), ["Load centre (now)", "", "m"]);
}
