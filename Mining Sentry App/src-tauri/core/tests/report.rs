//! The throughput report page: its texts, its time axis and the files made from it.

use chrono::{NaiveDate, NaiveDateTime, TimeDelta};

use mining_sentry_core::export::{Period, PeriodFigures, SheetContext, export_period};
use mining_sentry_core::flow::{Integrator, MinuteRow};
use mining_sentry_core::history::{Bucket, BucketSum, VolumeLog};
use mining_sentry_core::report::{
    ReportInput, ReportStatus, render_report, report_bucket, report_svg, time_ticks,
};
use mining_sentry_core::settings::Settings;
use mining_sentry_core::units::{TimeBase, Unit};

const NO_DATA: &str = "no data in this period";

fn on(day: u32, h: u32, m: u32, s: u32) -> NaiveDateTime {
    NaiveDate::from_ymd_opt(2026, 12, day)
        .unwrap()
        .and_hms_opt(h, m, s)
        .unwrap()
}

fn at(h: u32, m: u32, s: u32) -> NaiveDateTime {
    on(10, h, m, s)
}

fn minute(minute: NaiveDateTime, vol_m3: f64, centre_mm: f64, wander_mm: f64) -> MinuteRow {
    MinuteRow {
        minute,
        vol_m3,
        live_s: 60.0,
        mass_t: Some(vol_m3 * 1.6),
        speed_mms: 1000.0,
        centre_mm: Some(centre_mm),
        wander_mm: Some(wander_mm),
    }
}

/// Three minutes in a row, the last one swinging more than the wobble limit.
fn three_minutes() -> Vec<MinuteRow> {
    vec![
        minute(at(10, 0, 0), 1.25, 8.0, 12.0),
        minute(at(10, 1, 0), 1.5, -6.0, 14.0),
        minute(at(10, 2, 0), 1.4, 4.0, 65.0),
    ]
}

/// The figures of the last hour before 10:30:20 over the logged `rows`, and their buckets.
fn last_hour(rows: Vec<MinuteRow>) -> (PeriodFigures, Vec<BucketSum>) {
    let now = at(10, 30, 20);
    let settings = Settings::default();
    let mut log = VolumeLog::new();
    log.load(rows, now);
    let idle = Integrator::new(at(8, 0, 0));
    let f = export_period(
        Period::Hour,
        &log,
        &idle,
        Some(1600.0),
        settings.track_max_mm,
        settings.track_wobble_mm,
        now,
    );
    let buckets = log.bucket_rows(f.t0.unwrap(), f.t1, Bucket::Min);
    (f, buckets)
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

fn status() -> ReportStatus {
    ReportStatus {
        speed_row: "MANUAL  ·  60 m/min  ·  measured 58.7".to_string(),
        direction_row: "FORWARD  ·  along the belt (arrow)".to_string(),
        centre_row: "+0.004 m right  ·  swing ±0.032 m".to_string(),
        limits_row: "wander 0.050  ·  wobble 0.060 m  ·  reference 0.000 m from the sensor row"
            .to_string(),
        total_row: "12.4 m³ since 08:00  ·  2:10:05 live".to_string(),
        source_row: "COM3 · 921600".to_string(),
        log_row: "1,204 minutes  ·  mining_sentry.db".to_string(),
    }
}

/// The page of `figures` in m per hour, its status rows as given.
fn page(
    figures: &PeriodFigures,
    buckets: &[BucketSum],
    density: Option<f64>,
    status: ReportStatus,
) -> String {
    report_svg(&ReportInput {
        figures,
        buckets,
        bucket: Bucket::Min,
        settings: &Settings::default(),
        ctx: &context(),
        density,
        speed_used_mms: 1000.0,
        unit: Unit::M,
        tb: TimeBase::Hour,
        now: figures.t1,
        status,
    })
}

#[test]
fn report_svg_holds_the_page() {
    let (f, buckets) = last_hour(three_minutes());
    let svg = page(&f, &buckets, Some(1600.0), status());
    for text in [
        "MINING SENTRY",
        "THROUGHPUT REPORT",
        "LAST HOUR  ·  the last 60 minutes",
        "2026-12-10 09:30  to  2026-12-10 10:30",
        "generated 2026-12-10 10:30",
        "belt speed 3600 m/h (MANUAL)",
        "density 1.6 t/m³",
        "TOTAL VOLUME",
        "TOTAL MASS",
        "LIVE TIME",
        "MEAN FLOW",
        "PEAK FLOW",
        "BELT TRACKING",
        "1 min WOBBLE",
        "0 min wander  ·  1 min wobble",
        "VOLUME PER MINUTE  (m³)",
        "LOAD CENTRE",
        "FLOW PER MINUTE",
        "STATUS AT EXPORT",
        "measured 58.7",
        "1,204 minutes  ·  mining_sentry.db",
        "PERIOD",
        "3 with data  ·  3 live",
        "4.15 m³",
        "6.64 t",
    ] {
        assert!(svg.contains(text), "{text:?} is not on the page");
    }
    for text in ["→", "▲", "■", "NaN", "inf", NO_DATA] {
        assert!(!svg.contains(text), "{text:?} is on the page");
    }
}

#[test]
fn the_volume_chart_is_titled_by_its_bucket() {
    let (f, buckets) = last_hour(three_minutes());
    for (bucket, title) in [
        (Bucket::Hour, "VOLUME PER HOUR  (L)"),
        (Bucket::Day, "VOLUME PER DAY  (L)"),
    ] {
        let svg = report_svg(&ReportInput {
            figures: &f,
            buckets: &buckets,
            bucket,
            settings: &Settings::default(),
            ctx: &context(),
            density: None,
            speed_used_mms: 0.0,
            unit: Unit::Mm,
            tb: TimeBase::Min,
            now: f.t1,
            status: status(),
        });
        assert!(svg.contains(title));
        assert!(svg.contains("belt speed — mm/min"));
        assert!(svg.contains("no density set (volume only)"));
    }
}

#[test]
fn texts_are_escaped() {
    let (f, buckets) = last_hour(three_minutes());
    let status = ReportStatus {
        source_row: "REPLAY · <belt> & \"co\"\u{1}".to_string(),
        ..status()
    };
    let svg = page(&f, &buckets, None, status);
    assert!(svg.contains("REPLAY · &lt;belt&gt; &amp; &quot;co&quot;<"));
    render_report(&svg).unwrap();
}

#[test]
fn time_ticks_fit_between_three_and_eight() {
    let t0 = on(3, 10, 3, 20);
    for span in [
        TimeDelta::minutes(10),
        TimeDelta::minutes(55),
        TimeDelta::days(1),
        TimeDelta::days(31),
    ] {
        let t1 = t0 + span;
        let ticks = time_ticks(t0, t1);
        assert!((3..=8).contains(&ticks.len()), "{span}: {}", ticks.len());
        assert!(ticks.iter().all(|(t, _)| (t0..=t1).contains(t)), "{span}");
    }
}

#[test]
fn time_ticks_stand_on_whole_steps() {
    let labels = |t0, t1| -> Vec<String> { time_ticks(t0, t1).into_iter().map(|t| t.1).collect() };
    assert_eq!(
        labels(at(10, 3, 20), at(10, 58, 20)),
        ["10:15", "10:30", "10:45"]
    );
    assert_eq!(
        labels(on(10, 9, 30, 0), on(11, 9, 30, 0)),
        ["12-10 12:00", "12-10 18:00", "12-11 00:00", "12-11 06:00"]
    );
    // Too short for three ticks at any step: the minutes there are.
    assert_eq!(labels(at(10, 0, 30), at(10, 1, 10)), ["10:01"]);
    assert!(labels(at(10, 0, 30), at(10, 0, 40)).is_empty());
}

#[test]
fn the_bucket_follows_the_length_of_the_period() {
    let t0 = at(10, 0, 0);
    for (span, bucket) in [
        (TimeDelta::hours(2), Bucket::Min),
        (TimeDelta::minutes(121), Bucket::Hour),
        (TimeDelta::days(3), Bucket::Hour),
        (TimeDelta::hours(73), Bucket::Day),
    ] {
        assert_eq!(report_bucket(t0, t0 + span), bucket, "{span}");
    }
}

#[test]
fn report_renders_png_and_pdf() {
    let (f, buckets) = last_hour(three_minutes());
    let files = render_report(&page(&f, &buckets, Some(1600.0), status())).unwrap();
    let size = |from: usize| u32::from_be_bytes(files.png[from..from + 4].try_into().unwrap());
    assert_eq!((size(16), size(20)), (1754, 1240));
    assert!(files.png.len() > 20_000, "{} bytes", files.png.len());
    assert!(files.pdf.starts_with(b"%PDF-"));
    if let Some(path) = std::env::var_os("REPORT_PNG_OUT") {
        std::fs::write(path, &files.png).unwrap();
    }
}

#[test]
fn the_pdf_carries_the_bundled_fonts() {
    let (f, buckets) = last_hour(three_minutes());
    let files = render_report(&page(&f, &buckets, Some(1600.0), status())).unwrap();
    for font in [
        "SourceSans3-Regular",
        "SourceSans3-Semibold",
        "SourceSans3-Bold",
    ] {
        assert!(
            files.pdf.windows(font.len()).any(|w| w == font.as_bytes()),
            "{font} is not in the PDF"
        );
    }
}

#[test]
fn an_empty_period_renders() {
    let (f, _) = last_hour(Vec::new());
    let svg = page(&f, &[], None, status());
    assert!(svg.contains(NO_DATA));
    for text in ["NaN", "nan", "inf"] {
        assert!(!svg.contains(text), "{text:?} is on the page");
    }
    render_report(&svg).unwrap();

    // The period as the engine hands it over: one empty bucket at least.
    let bucket = VolumeLog::new().bucket_rows(f.t1, f.t1, Bucket::Min);
    let svg = page(&f, &bucket, None, status());
    assert!(svg.contains(NO_DATA) && !svg.contains("NaN"));
    render_report(&svg).unwrap();
}

#[test]
fn what_is_not_svg_is_refused() {
    assert!(render_report("no page").is_err());
}
