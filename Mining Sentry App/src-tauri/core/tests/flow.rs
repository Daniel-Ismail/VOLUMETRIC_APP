use chrono::{Duration, NaiveDate, NaiveDateTime};

use mining_sentry_core::flow::{Integrator, Speed, daily_reset_due, fmt_hms};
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

#[test]
fn restore_sets_the_totals_and_keeps_the_minute() {
    let wall = at(10, 0, 0, 0);
    let since = wall - Duration::days(3);
    let mut i = Integrator::new(wall);
    for s in 0..4 {
        i.step(f64::from(s), at(10, 0, s, 0), true, 1000.0, 2000.0, None);
    }
    i.note_offset(2.0);
    assert!(close(i.acc.vol, 3000.0));
    let acc = i.acc.clone();

    i.restore(5e9, 120.0, since);
    assert_eq!(i.total_mm3, 5e9);
    assert_eq!(i.total_live_s, 120.0);
    assert_eq!(i.total_since, since);
    assert_eq!(i.acc, acc);
    assert_eq!(i.minute(), Some(wall));

    // The clock goes on too: the next step counts from the previous one.
    i.step(4.0, at(10, 0, 4, 0), true, 1000.0, 2000.0, None);
    assert!(close(i.total_mm3, 5e9 + 1000.0));
    assert!(close(i.total_live_s, 121.0));
    assert!(close(i.acc.vol, 4000.0));

    i.restore(-1.0, f64::NAN, since);
    assert_eq!(i.total_mm3, 0.0);
    assert_eq!(i.total_live_s, 0.0);
}

#[test]
fn drop_minute_empties_the_minute_and_keeps_the_total() {
    let wall = at(10, 0, 0, 0);
    let mut i = Integrator::new(wall);
    for s in 0..4 {
        i.step(f64::from(s), at(10, 0, s, 0), true, 1000.0, 2000.0, None);
    }
    i.note_offset(2.0);
    i.drop_minute();
    assert_eq!(i.running_minute_vol_mm3(), 0.0);
    assert!(close(i.total_mm3, 3000.0));
    assert!(close(i.total_live_s, 3.0));
    assert_eq!(i.total_since, wall);
    assert_eq!(i.minute(), Some(wall));

    // The minute's row has only what came after, one second of it.
    i.step(4.0, at(10, 0, 4, 0), true, 1000.0, 2000.0, None);
    let row = i.step(5.0, at(10, 1, 0, 0), true, 1000.0, 2000.0, None);
    let row = row.expect("the minute ended");
    assert_eq!(row.minute, wall);
    assert!(close(row.vol_m3 * 1e9, 1000.0));
    assert!(close(row.live_s, 1.0));
    assert_eq!(row.centre_mm, None);
    assert!(close(i.total_mm3, 5000.0));
}

#[test]
fn a_future_since_never_triggers_a_daily_reset() {
    let wall = at(10, 0, 0, 0);
    let since = wall + Duration::days(1);
    let mut i = Integrator::new(wall);
    i.restore(1e9, 1.0, since);
    assert_eq!(i.total_mm3, 1e9);
    assert_eq!(i.total_live_s, 1.0);
    assert_eq!(i.total_since, since);
    for hhmm in [(0, 0), (6, 0), (23, 59)] {
        assert_eq!(daily_reset_due(hhmm, since, wall), None);
    }
}

#[test]
fn daily_reset_is_due_once() {
    let d = |s: &str| NaiveDateTime::parse_from_str(s, "%Y-%m-%d %H:%M:%S").unwrap();
    assert_eq!(
        daily_reset_due((6, 0), d("2026-12-23 10:00:00"), d("2026-12-24 06:00:30")),
        Some(d("2026-12-24 06:00:00"))
    );
    assert_eq!(
        daily_reset_due((6, 0), d("2026-12-24 06:00:00"), d("2026-12-24 06:00:30")),
        None
    );
    // Today's 06:00 is ahead, yesterday's is before the start of the total.
    assert_eq!(
        daily_reset_due((6, 0), d("2026-12-23 10:00:00"), d("2026-12-24 05:59:59")),
        None
    );
    assert_eq!(
        daily_reset_due((6, 0), d("2026-12-20 00:00:00"), d("2026-12-24 07:00:00")),
        Some(d("2026-12-24 06:00:00"))
    );
    assert_eq!(
        daily_reset_due((23, 30), d("2026-12-24 23:00:00"), d("2026-12-25 00:10:00")),
        Some(d("2026-12-24 23:30:00"))
    );
}

#[test]
fn a_daily_reset_waits_for_the_next_occurrence_after_it_was_set() {
    let d = |s: &str| NaiveDateTime::parse_from_str(s, "%Y-%m-%d %H:%M:%S").unwrap();
    let total_since = d("2026-12-23 10:00:00");
    let due = |armed: &str, now: &str| daily_reset_due((6, 0), total_since.max(d(armed)), d(now));
    // Set after the day's 06:00: not before tomorrow's.
    let armed = "2026-12-24 14:00:00";
    assert_eq!(due(armed, armed), None);
    assert_eq!(due(armed, "2026-12-24 23:59:59"), None);
    assert_eq!(due(armed, "2026-12-25 05:59:59"), None);
    let tomorrow = Some(d("2026-12-25 06:00:00"));
    assert_eq!(due(armed, "2026-12-25 06:00:00"), tomorrow);
    // Set before it: at the time.
    let armed = "2026-12-24 05:00:00";
    assert_eq!(due(armed, "2026-12-24 05:59:59"), None);
    let today = Some(d("2026-12-24 06:00:00"));
    assert_eq!(due(armed, "2026-12-24 06:00:00"), today);
    // The app was off across the time: at the start.
    assert_eq!(due(armed, "2026-12-24 09:30:00"), today);
}
