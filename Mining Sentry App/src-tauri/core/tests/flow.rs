use chrono::{NaiveDate, NaiveDateTime};

use mining_sentry_core::flow::{Integrator, Speed, fmt_hms};
use mining_sentry_core::settings::SpeedMode;

fn close(a: f64, b: f64) -> bool {
    (a - b).abs() <= 1e-12 * b.abs().max(1.0)
}

fn at(h: u32, m: u32, s: u32, ms: u32) -> NaiveDateTime {
    NaiveDate::from_ymd_opt(2026, 12, 10)
        .unwrap()
        .and_hms_milli_opt(h, m, s, ms)
        .unwrap()
}

#[test]
fn no_speed_texts() {
    let speed = Speed::new(SpeedMode::Manual, 0.0);
    assert_eq!(speed.no_speed_text(), "set the belt speed");

    let mut speed = Speed::new(SpeedMode::Board, 0.0);
    speed.update(0.0, None);
    assert_eq!(speed.no_speed_text(), "no speed from the board");

    speed.push_board(-5.0, None, 0.0);
    speed.update(1.0, None);
    assert_eq!(speed.used(), 0.0);
    assert_eq!(speed.no_speed_text(), "the belt is stopped");
    assert_eq!(speed.live, Some((0.0, 0.0)));

    speed.update(3.0, None);
    assert!(speed.live.is_some());
    speed.update(3.000001, None);
    assert!(speed.live.is_none());
    assert_eq!(speed.no_speed_text(), "no speed from the board");

    let mut speed = Speed::new(SpeedMode::Sensors, 0.0);
    speed.update(0.0, None);
    assert_eq!(speed.no_speed_text(), "no moving load seen");
}

#[test]
fn integrator_follows_the_viewer() {
    let w0 = at(10, 0, 0, 0);
    let mut i = Integrator::new(w0);
    assert_eq!(i.total_since, w0);

    // The first call only starts the clock and the minute.
    assert!(i.step(0.0, w0, true, 1000.0, 2000.0, None).is_none());
    assert_eq!(i.total_mm3, 0.0);
    assert_eq!(i.total_live_s, 0.0);
    assert_eq!(i.acc.vol, 0.0);

    assert!(
        i.step(0.5, at(10, 0, 0, 500), true, 1000.0, 2000.0, None)
            .is_none()
    );
    assert!(close(i.total_mm3, 500.0));
    assert!(close(i.total_live_s, 0.5));
    assert!(close(i.acc.vol, 500.0));
    assert!(close(i.acc.live, 0.5));
    assert!(close(i.acc.spd, 1000.0));

    // A gap longer than 5 s adds nothing, but the clock moves on.
    assert!(
        i.step(6.0, at(10, 0, 6, 0), true, 1000.0, 2000.0, None)
            .is_none()
    );
    assert!(close(i.total_mm3, 500.0));
    assert!(
        i.step(6.5, at(10, 0, 6, 500), true, 1000.0, 2000.0, None)
            .is_none()
    );
    assert!(close(i.total_mm3, 1000.0));
    assert!(close(i.total_live_s, 1.0));

    // The minute changes: the finished minute comes back without the interval that crossed.
    let row = i
        .step(7.0, at(10, 1, 0, 200), true, 1000.0, 3000.0, None)
        .unwrap();
    assert_eq!(row.minute, at(10, 0, 0, 0));
    assert!(close(row.vol_m3, 1000.0 * 1e-9));
    assert!(close(row.live_s, 1.0));
    assert!(close(row.speed_mms, 2000.0));
    assert_eq!(row.mass_t, None);
    assert_eq!(row.centre_mm, None);
    assert_eq!(row.wander_mm, None);
    assert!(close(i.acc.vol, 500.0));
    assert!(close(i.acc.live, 0.5));
    assert!(close(i.acc.spd, 1500.0));
    assert!(close(i.running_minute_vol_mm3(), 500.0));
    assert!(close(i.total_mm3, 1500.0));
    assert!(close(i.total_live_s, 1.5));

    // Offsets: mean and spread; NaN is ignored.
    i.note_offset(2.0);
    i.note_offset(-4.0);
    i.note_offset(f64::NAN);
    assert_eq!(i.acc.off_n, 2);

    let row = i
        .step(7.5, at(10, 2, 0, 0), true, 1000.0, 3000.0, Some(1600.0))
        .unwrap();
    assert_eq!(row.minute, at(10, 1, 0, 0));
    assert!(close(row.vol_m3, 500.0 * 1e-9));
    assert!(close(row.live_s, 0.5));
    assert!(close(row.speed_mms, 3000.0));
    assert!(close(row.mass_t.unwrap(), row.vol_m3 * 1.6));
    assert_eq!(row.centre_mm, Some(-1.0));
    assert_eq!(row.wander_mm, Some(6.0));

    // A minute change backwards also flushes.
    let row = i
        .step(8.0, at(10, 1, 59, 0), false, 1000.0, 3000.0, None)
        .unwrap();
    assert_eq!(row.minute, at(10, 2, 0, 0));
    assert!(close(row.vol_m3, 500.0 * 1e-9));
    assert!(close(row.live_s, 0.5));
    assert_eq!(row.centre_mm, None);

    // A minute in which nothing was counted is still a row, at speed 0.
    let row = i
        .step(8.5, at(10, 2, 0, 0), false, 1000.0, 3000.0, None)
        .unwrap();
    assert_eq!(row.minute, at(10, 1, 0, 0));
    assert_eq!(row.vol_m3, 0.0);
    assert_eq!(row.live_s, 0.0);
    assert_eq!(row.speed_mms, 0.0);

    let w1 = at(10, 3, 0, 0);
    i.reset_total(w1);
    assert_eq!(i.total_mm3, 0.0);
    assert_eq!(i.total_live_s, 0.0);
    assert_eq!(i.total_since, w1);
}

#[test]
fn hms() {
    assert_eq!(fmt_hms(3661.9), "1:01:01");
    assert_eq!(fmt_hms(59.0), "0:00:59");
}
