use chrono::{NaiveDate, NaiveDateTime};

use mining_sentry_core::filter::SpikeStats;
use mining_sentry_core::geometry::Geometry;
use mining_sentry_core::motion::{Axis, Sample};
use mining_sentry_core::parser::Mode;
use mining_sentry_core::pipeline::Pipeline;
use mining_sentry_core::settings::{Settings, SpeedMode};
use mining_sentry_core::status::{
    LinkState, Tone, belt_state, blocked_duration, fmt_in, footer, header_subtitle, link_pill,
    mode_pill, outlier_counter, overlay, run_pill, sensor_health, sensor_position_text,
    subtitle_3d, tare_tab_text,
};
use mining_sentry_core::units::{TimeBase, Unit};

fn wall0() -> NaiveDateTime {
    NaiveDate::from_ymd_opt(2026, 12, 10)
        .unwrap()
        .and_hms_opt(10, 0, 0)
        .unwrap()
}

fn pipeline() -> Pipeline {
    Pipeline::new(&Settings::default(), 3, 4, wall0())
}

/// Makes the measured belt speed `mm_s` (spread `spread`) fresh at time `t`.
fn measure(p: &mut Pipeline, mm_s: f64, spread: f64, t: f64) {
    p.motion.speed_mms = mm_s;
    p.motion.spread_mms = spread;
    p.motion.direction = 1;
    p.motion.axis = Axis::Y;
    p.motion.samples.push_back(Sample {
        t,
        dt: 0.07,
        sx: 0.0,
        sy: 1.0,
    });
}

fn link(text: &str, ok: bool, demo: bool) -> LinkState {
    LinkState {
        text: text.to_string(),
        ok,
        demo,
        replay: false,
    }
}

#[test]
fn belt_tiles_manual_without_speed() {
    let mut p = pipeline();
    p.set_speed_mode(SpeedMode::Manual, 0.0);
    p.tick(0.0, wall0());
    let st = belt_state(&p, 0.0, Unit::Mm, TimeBase::Hour, wall0());

    assert_eq!(st.flow.caption, "FLOW");
    assert_eq!(st.flow.value, "—");
    assert_eq!(st.flow.unit, "L/h");
    assert_eq!(st.flow.sub, "set the belt speed");
    assert_eq!(st.flow.sub_tone, Tone::Warn);

    assert_eq!(st.total.caption, "TOTAL  since 10:00");
    assert_eq!(st.total.sub, "0:00:00 live");

    assert_eq!(st.direction.value, "—");
    assert_eq!(st.direction.sub, "no moving load seen");
    assert_eq!(st.direction.sub_tone, Tone::Muted);

    assert_eq!(st.speed.value, "—");
    assert_eq!(st.speed.unit, "mm/h");
    assert_eq!(st.speed.sub, "no belt speed set");
    assert_eq!(st.speed.sub_tone, Tone::Muted);

    assert_eq!(st.centre.value, "—");
    assert_eq!(st.centre.sub, "no load");
    assert_eq!(st.centre.sub_tone, Tone::Muted);
    assert!(!st.differs);
}

#[test]
fn belt_tiles_board_differs() {
    let mut p = pipeline();
    p.set_speed_mode(SpeedMode::Board, 0.0);
    p.push_speed(1000.0, Some(10.0), 0.0);
    measure(&mut p, 1500.0, 20.0, 0.0);
    p.tick(0.5, wall0());
    let st = belt_state(&p, 0.5, Unit::Mm, TimeBase::Hour, wall0());
    assert_eq!(st.speed.value, "5,400,000");
    assert_eq!(st.speed.sub, "board  ±36,000  ·  DIFFERS");
    assert_eq!(st.speed.sub_tone, Tone::Bad);
    assert!(st.differs);
    assert_eq!(st.spd_text, "5,400,000");
    assert_eq!(st.var_text, "±36,000");

    p.push_speed(1000.0, None, 1.0);
    measure(&mut p, 1200.0, 20.0, 1.0);
    p.tick(1.0, wall0());
    let st = belt_state(&p, 1.0, Unit::Mm, TimeBase::Hour, wall0());
    assert_eq!(st.speed.sub, "board 3600000");
    assert_eq!(st.speed.sub_tone, Tone::Muted);
    assert!(!st.differs);
    assert_eq!(st.var_text, "");
}

#[test]
fn belt_tiles_sensors_in_use() {
    let mut p = pipeline();
    measure(&mut p, 1000.0, 2.0, 0.0);
    p.set_speed_mode(SpeedMode::Sensors, 0.0);
    let st = belt_state(&p, 0.0, Unit::Mm, TimeBase::Min, wall0());
    assert_eq!(st.speed.sub, "SENSORS  ·  in use  ±120");
    assert_eq!(st.speed.sub_tone, Tone::Ok);
    assert_eq!(st.direction.value, "▲ FORWARD");
    assert_eq!(st.direction.sub, "along the belt");

    measure(&mut p, 1000.0, 0.0, 0.0);
    p.set_speed_mode(SpeedMode::Sensors, 0.0);
    let st = belt_state(&p, 0.0, Unit::Mm, TimeBase::Min, wall0());
    assert_eq!(st.speed.sub, "SENSORS  ·  in use");
    assert!(!st.differs);
}

#[test]
fn pills_and_overlay() {
    assert_eq!(
        link_pill(&link("COM3 · 921600", true, false)),
        ("●  COM3 · 921600".to_string(), Tone::Ok)
    );
    assert_eq!(
        link_pill(&link("NOT CONNECTED", false, false)),
        ("○  NOT CONNECTED".to_string(), Tone::Bad)
    );
    let long = "x".repeat(50);
    assert_eq!(
        link_pill(&link(&long, true, false)).0,
        format!("●  {}…", "x".repeat(37))
    );
    assert_eq!(
        link_pill(&link("DEMO · simulated belt", true, true)),
        ("●  DEMO · simulated belt".to_string(), Tone::Warn)
    );

    assert_eq!(
        mode_pill(Mode::SensorOutput, true, false),
        ("BOARD · NO FRAMES".to_string(), Tone::Warn)
    );
    assert_eq!(
        mode_pill(Mode::SensorOutput, true, true),
        ("BOARD · SENSOR OUTPUT".to_string(), Tone::Ok)
    );
    assert_eq!(
        mode_pill(Mode::Waiting, false, false),
        ("BOARD · WAITING FOR DATA".to_string(), Tone::Muted)
    );

    assert_eq!(run_pill(true, true), ("○  PAUSED".to_string(), Tone::Warn));
    assert_eq!(run_pill(false, true), ("●  REC".to_string(), Tone::Bad));
    assert_eq!(
        run_pill(false, false),
        ("●  LIVE".to_string(), Tone::Accent)
    );

    let ok = link("COM3 · 921600", true, false);
    assert_eq!(
        overlay(Mode::StatusPage, &ok, 10).as_deref(),
        Some(
            "Board is on the STATUS PAGE - no sensor matrices are printed.\n\
             Press the blue USER button 2× to get back to SENSOR OUTPUT."
        )
    );
    assert_eq!(overlay(Mode::SensorOutput, &ok, 10), None);
    assert_eq!(
        overlay(Mode::Waiting, &ok, 0).as_deref(),
        Some(
            "Connected - waiting for sensor frames…\n\
             If the board is on the status page / silent, press the blue USER button."
        )
    );
}

#[test]
fn health_counter_footer() {
    assert_eq!(
        sensor_health(None, 0.0),
        ("○ no data".to_string(), Tone::Muted)
    );
    assert_eq!(
        sensor_health(Some(3.0), 0.0),
        ("● NO DATA 3s".to_string(), Tone::Bad)
    );
    assert_eq!(
        sensor_health(Some(0.1), 14.9),
        ("● 14.9 Hz".to_string(), Tone::Ok)
    );
    assert_eq!(
        sensor_health(Some(0.1), 4.9),
        ("●  4.9 Hz".to_string(), Tone::Ok)
    );

    let mut stats = SpikeStats::new(3, 8);
    stats.high = vec![2, 0, 0];
    stats.lone = vec![0, 1, 0];
    stats.per_sec.push_back((0, 2, 1));
    assert_eq!(
        outlier_counter(&stats, 10.0, true),
        (
            "OUTLIERS   too high 2  ·  lone 1  ·  now 0.0/s  ·  removed".to_string(),
            Tone::Muted
        )
    );
    assert_eq!(
        outlier_counter(&stats, 10.0, false).0,
        "OUTLIERS   too high 2  ·  lone 1  ·  now 0.0/s  ·  filter OFF, not removed"
    );
    assert_eq!(
        outlier_counter(&stats, 2.0, true),
        (
            "OUTLIERS   too high 2  ·  lone 1  ·  now 0.6/s  ·  removed".to_string(),
            Tone::Warn
        )
    );

    assert_eq!(
        footer(None, None, None, 12, 1),
        ("frames 12  ·  bad 1".to_string(), Tone::Muted)
    );
    let blocked = "S1 R2 C3 blocked 12 s  ·  clean the window";
    let track = "WOBBLE ±20 mm";
    assert_eq!(
        footer(None, Some(blocked), Some(track), 12, 1),
        (blocked.to_string(), Tone::Bad)
    );
    assert_eq!(
        footer(None, None, Some(track), 12, 1),
        (track.to_string(), Tone::Bad)
    );
    assert_eq!(
        footer(Some("total reset"), Some(blocked), Some(track), 12, 1),
        ("total reset".to_string(), Tone::Muted)
    );

    assert_eq!(blocked_duration(90.0), "2 min");
    assert_eq!(blocked_duration(89.0), "89 s");
}

#[test]
fn subtitle_and_tare_tab() {
    let geo = Geometry::new(3, 8, 800.0, 300.0, 4);
    assert_eq!(
        subtitle_3d(&geo, Unit::Mm, false, true),
        "belt 800 mm  ·  spacing 300 mm  ·  footprint 663 × 663 mm per sensor  ·  \
         8×8 zones → 33×62 mesh  ·  no tare (flat belt)"
    );
    assert!(subtitle_3d(&geo, Unit::Mm, true, false).ends_with("  ·  tare 8×8 OFF"));
    assert_eq!(fmt_in(800.0, Unit::In), "31.496");
    assert_eq!(fmt_in(100000.0, Unit::Mm), "1e+05");
    assert_eq!(fmt_in(0.01, Unit::Mm), "0.01");
    assert_eq!(fmt_in(0.00001, Unit::Mm), "1e-05");

    assert_eq!(tare_tab_text(true, true, None), "TARE  ●");
    assert_eq!(tare_tab_text(true, false, None), "TARE  ○");
    assert_eq!(tare_tab_text(false, true, None), "TARE");
    assert_eq!(tare_tab_text(false, false, None), "TARE");
    assert_eq!(tare_tab_text(true, true, Some(0.5)), "TARE  50%");
    assert_eq!(tare_tab_text(false, false, Some(0.5)), "TARE  50%");
}

#[test]
fn header_subtitles() {
    assert_eq!(
        header_subtitle(3, 8),
        "3 × VL53L8CX 8×8  ·  inverted ranging: height = belt height − distance  ·  \
         TOF DEV BOARD v4.0"
    );
    assert!(header_subtitle(2, 4).starts_with("2 × VL53L8CX 4×4  ·  "));
}

#[test]
fn sensor_position_texts() {
    let text = |sensor, n, sx| sensor_position_text(sensor, n, sx, Unit::Mm);
    assert_eq!(text(0, 3, -300.0), "left · x \u{2212}300 mm");
    assert_eq!(text(1, 3, 0.0), "centre · x 0 mm");
    assert_eq!(text(2, 3, 300.0), "right · x 300 mm");
    assert_eq!(text(0, 2, -150.0), "left · x \u{2212}150 mm");
    assert_eq!(text(1, 2, 150.0), "right · x 150 mm");
    assert_eq!(text(0, 1, -0.0), "centre · x 0 mm");
    assert_eq!(
        sensor_position_text(0, 3, -300.0, Unit::Cm),
        "left · x \u{2212}30.0 cm"
    );
}
