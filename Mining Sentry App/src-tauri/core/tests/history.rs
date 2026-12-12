use chrono::{NaiveDate, NaiveDateTime, TimeDelta};

use mining_sentry_core::flow::MinuteRow;
use mining_sentry_core::history::{
    Bucket, FIELDS, VOLUME_LOG_DAYS, VolumeLog, g6, gapped, parse, record, short_path,
};

fn at(h: u32, m: u32, s: u32) -> NaiveDateTime {
    NaiveDate::from_ymd_opt(2026, 12, 10)
        .unwrap()
        .and_hms_opt(h, m, s)
        .unwrap()
}

fn row(minute: NaiveDateTime, vol_m3: f64, live_s: f64, mass_t: Option<f64>) -> MinuteRow {
    MinuteRow {
        minute,
        vol_m3,
        live_s,
        mass_t,
        speed_mms: 1000.0,
        centre_mm: None,
        wander_mm: None,
    }
}

fn close6(a: f64, b: f64) -> bool {
    (a - b).abs() <= 5e-6 * b.abs()
}

#[test]
fn g6_matches_python() {
    assert_eq!(g6(14.201012195581065), "14.201");
    assert_eq!(g6(0.000012345678), "1.23457e-05");
    assert_eq!(g6(1791.4345), "1791.43");
    assert_eq!(g6(0.0), "0");
    assert_eq!(g6(3.2e-9), "3.2e-09");
    assert_eq!(g6(1234567.0), "1.23457e+06");
    assert_eq!(g6(100.0), "100");
}

#[test]
fn record_and_parse_roundtrip() {
    assert_eq!(
        FIELDS,
        [
            "minute",
            "vol_m3",
            "live_s",
            "mass_t",
            "speed_mms",
            "centre_mm",
            "wander_mm"
        ]
    );
    let minute_row = MinuteRow {
        minute: at(10, 1, 0),
        vol_m3: 6.592962004482175,
        live_s: 45.26666600000001,
        mass_t: Some(10.548739207171478),
        speed_mms: 1029.4781289736634,
        centre_mm: Some(-17.68676902767569),
        wander_mm: Some(27.82269502087397),
    };
    let line = record(&minute_row);
    assert_eq!(
        line,
        "2026-12-10T10:01,6.59296,45.2667,10.5487,1029.48,-17.6868,27.8227"
    );

    let back = parse(&line).unwrap();
    assert_eq!(back.minute, minute_row.minute);
    assert!(close6(back.vol_m3, minute_row.vol_m3));
    assert!(close6(back.live_s, minute_row.live_s));
    assert!(close6(back.mass_t.unwrap(), minute_row.mass_t.unwrap()));
    assert!(close6(back.speed_mms, minute_row.speed_mms));
    assert!(close6(
        back.centre_mm.unwrap(),
        minute_row.centre_mm.unwrap()
    ));
    assert!(close6(
        back.wander_mm.unwrap(),
        minute_row.wander_mm.unwrap()
    ));
    assert_eq!(record(&back), line);

    // Empty optional fields read as None; the header and rows without volume or live time are dropped.
    let bare = parse("2026-12-10T10:02,0,0,,0,,").unwrap();
    assert_eq!(bare.mass_t, None);
    assert_eq!(bare.centre_mm, None);
    assert_eq!(bare.wander_mm, None);
    assert_eq!(record(&bare), "2026-12-10T10:02,0,0,,0,,");
    assert!(parse(&FIELDS.join(",")).is_none());
    assert!(parse("2026-12-10T10:02,,5,,0,,").is_none());
    assert!(parse("2026-12-10T10:02,1,,,0,,").is_none());
    assert!(parse("2026-12-10T10:02,1,5,x,0,,").is_none());
    assert!(parse("2026-12-10T10:02,1,5,,0,").is_none());
}

#[test]
fn buckets_and_sums() {
    let mut log = VolumeLog::new();
    log.load(
        vec![
            row(at(10, 0, 0), 1.0, 10.0, None),
            row(at(10, 1, 0), 2.0, 20.0, None),
            row(at(10, 59, 0), 3.0, 30.0, None),
        ],
        at(10, 59, 30),
    );
    let now = at(10, 59, 30);

    let minutes = log.buckets(Bucket::Min, now);
    assert_eq!(minutes.len(), 60);
    assert_eq!(minutes[0].start, at(10, 0, 0));
    assert_eq!(minutes[0].vol_m3, 1.0);
    assert_eq!(minutes[1].vol_m3, 2.0);
    assert_eq!(minutes[59].start, at(10, 59, 0));
    assert_eq!(minutes[59].vol_m3, 3.0);
    assert_eq!(minutes[59].live_s, 30.0);
    assert!(minutes.iter().all(|b| b.mass_t.is_none()));

    let hours = log.buckets(Bucket::Hour, now);
    assert_eq!(hours.len(), 24);
    assert_eq!(hours[23].start, at(10, 0, 0));
    assert_eq!(hours[23].vol_m3, 6.0);
    assert_eq!(hours[23].live_s, 60.0);
    assert_eq!(hours[22].vol_m3, 0.0);

    let days = log.buckets(Bucket::Day, now);
    assert_eq!(days.len(), VOLUME_LOG_DAYS as usize);
    assert_eq!(days[30].start, at(0, 0, 0));
    assert_eq!(days[30].vol_m3, 6.0);

    assert_eq!(log.sum_since(at(10, 0, 0)), (6.0, None, 60.0));
    assert_eq!(log.sum_since(at(10, 1, 0)), (5.0, None, 50.0));

    // The mass of a bucket stays None until a row with a mass lands in it.
    log.append(row(at(11, 0, 0), 4.0, 40.0, Some(0.5)));
    let now = at(11, 0, 10);
    let minutes = log.buckets(Bucket::Min, now);
    assert_eq!(minutes[59].mass_t, Some(0.5));
    assert_eq!(minutes[58].mass_t, None);
    assert_eq!(minutes[58].vol_m3, 3.0);
    assert_eq!(log.sum_since(at(10, 0, 0)), (10.0, Some(0.5), 100.0));

    let rows = log.bucket_rows(at(10, 0, 0), at(10, 59, 0), Bucket::Hour);
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].start, at(10, 0, 0));
    assert_eq!(rows[0].vol_m3, 6.0);
    assert_eq!(rows[0].mass_t, None);

    let rows = log.bucket_rows(at(10, 0, 0), at(11, 0, 0), Bucket::Min);
    assert_eq!(rows.len(), 61);
    assert_eq!(rows[60].vol_m3, 4.0);

    assert_eq!(log.rows_between(at(10, 1, 0), at(10, 59, 0)).len(), 2);
}

#[test]
fn append_trims_31_days() {
    let t = at(10, 0, 0);
    let days = TimeDelta::days(VOLUME_LOG_DAYS);
    let mut log = VolumeLog::new();
    assert_eq!(log.version, 0);
    log.append(row(t, 1.0, 1.0, None));
    log.append(row(t + days, 2.0, 1.0, None));
    assert_eq!(log.rows.len(), 2);
    log.append(row(t + days + TimeDelta::minutes(1), 3.0, 1.0, None));
    assert_eq!(log.rows.len(), 2);
    assert_eq!(log.rows[0].vol_m3, 2.0);
    assert_eq!(log.version, 3);

    log.trim(t + days + TimeDelta::minutes(1));
    assert_eq!(log.rows.len(), 1);
    assert_eq!(log.rows[0].vol_m3, 3.0);

    // Loading keeps only the last 31 days, merged in time order with the rows already held.
    let mut log = VolumeLog::new();
    log.append(row(t + TimeDelta::minutes(5), 5.0, 1.0, None));
    log.load(
        vec![
            row(t - days - TimeDelta::minutes(1), 9.0, 1.0, None),
            row(t + TimeDelta::minutes(1), 1.0, 1.0, None),
        ],
        t + TimeDelta::minutes(6),
    );
    let vols: Vec<f64> = log.rows.iter().map(|r| r.vol_m3).collect();
    assert_eq!(vols, vec![1.0, 5.0]);
    assert_eq!(log.version, 2);
}

#[test]
fn gapped_and_short_path() {
    let times = [at(10, 0, 0), at(10, 1, 0), at(10, 4, 0)];
    let (xs, ys) = gapped(&times, &[1.0, 2.0, 3.0], 60.0);
    assert_eq!(
        xs,
        vec![at(10, 0, 0), at(10, 1, 0), at(10, 2, 0), at(10, 4, 0)]
    );
    assert_eq!(ys.len(), 4);
    assert_eq!((ys[0], ys[1], ys[3]), (1.0, 2.0, 3.0));
    assert!(ys[2].is_nan());

    let (xs, ys) = gapped(&times[..2], &[1.0, 2.0], 60.0);
    assert_eq!(xs.len(), 2);
    assert_eq!(ys, vec![1.0, 2.0]);

    let path = format!("C:\\{}", "a".repeat(67));
    assert_eq!(path.chars().count(), 70);
    let short = short_path(&path, 64);
    assert!(short.starts_with('…'));
    assert_eq!(short.chars().count(), 64);
    assert!(short.ends_with(&"a".repeat(63)));
    assert_eq!(short_path("C:\\exports", 64), "C:\\exports");
}
