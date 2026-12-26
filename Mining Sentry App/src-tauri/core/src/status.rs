//! Every status text the screen shows that is composed from the measurement state: the
//! BELT tab tiles, the header pills, the 3D overlay, the sensor health cards, the outlier
//! counter, the footer, the 3D subtitle, the sensor positions and the tare tab label.
//!
//! The interface shows these strings as they are; the wording, spacing and middle dots
//! (U+00B7, two spaces each side inside tile texts, one in the pills) match the viewer.

use chrono::NaiveDateTime;

use crate::filter::{STALE_S, SpikeStats};
use crate::flow::fmt_hms;
use crate::geometry::Geometry;
use crate::motion::Axis;
use crate::parser::Mode;
use crate::pipeline::Pipeline;
use crate::settings::SpeedMode;
use crate::track::{BeltTrack, TrackState};
use crate::units::{
    TimeBase, Unit, flow_text, fmt_compact, fmt_plain, fmt_sig, length_text, mass_rate_text,
    mass_text, speed_text,
};

/// A measured speed further than this share from the speed in use DIFFERS.
const DIFFERS_FRAC: f64 = 0.25;
/// Longest link text shown in the pill and the overlay, in characters.
const LINK_MAX_CHARS: usize = 38;
/// Blocked for at least this long (s), the time is given in minutes.
const BLOCKED_MINUTES_FROM_S: f64 = 90.0;
/// The direction label of a load that is not moving.
const STOPPED_LABEL: &str = "■ STOPPED";

/// The colour role of a text.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Tone {
    Ink,
    Muted,
    Ok,
    Warn,
    Bad,
    Accent,
}

// ---- Unit texts ----

/// A length in the display unit as a text box shows it: five significant digits.
pub fn fmt_in(mm: f64, unit: Unit) -> String {
    fmt_general(mm / unit.spec().f, 5)
}

/// `x` as Python's `{:.<sig>g}` writes it: `sig` significant digits, trailing zeros
/// dropped, an exponent below 1e-4 and from 10^sig on.
fn fmt_general(x: f64, sig: usize) -> String {
    if x.is_nan() {
        return "nan".into();
    }
    if x.is_infinite() {
        return if x > 0.0 { "inf".into() } else { "-inf".into() };
    }
    if x == 0.0 {
        return if x.is_sign_negative() {
            "-0".into()
        } else {
            "0".into()
        };
    }
    let sci = format!("{:.*e}", sig - 1, x);
    let (mantissa, exp) = sci.split_once('e').expect("exponent format has an e");
    let exp: i64 = exp.parse().expect("exponent is a number");
    if exp < -4 || exp >= sig as i64 {
        let sign = if exp < 0 { '-' } else { '+' };
        format!("{}e{sign}{:02}", strip_zeros(mantissa), exp.abs())
    } else {
        strip_zeros(&format!("{:.*}", (sig as i64 - 1 - exp) as usize, x))
    }
}

/// Trailing zeros of the decimals and a bare decimal point dropped.
fn strip_zeros(s: &str) -> String {
    if s.contains('.') {
        s.trim_end_matches('0').trim_end_matches('.').to_string()
    } else {
        s.to_string()
    }
}

/// The unit of belt speeds, e.g. "m/min".
pub fn speed_label(unit: Unit, tb: TimeBase) -> String {
    format!("{}/{}", unit.name(), tb.name())
}

/// The unit of flows, e.g. "m³/h".
pub fn flow_label(unit: Unit, tb: TimeBase) -> String {
    format!("{}/{}", unit.spec().vol.0, tb.name())
}

/// The unit of mass flows, e.g. "t/h".
pub fn mass_label(unit: Unit, tb: TimeBase) -> String {
    format!("{}/{}", unit.spec().mass.0, tb.name())
}

/// The unit of densities: "t/m³" or "lb/ft³".
pub fn dens_label(unit: Unit) -> &'static str {
    unit.spec().dens.0
}

/// A density (kg/m³) as the DENSITY box shows it, "" when none is set.
pub fn dens_text(density: Option<f64>, unit: Unit) -> String {
    density.map_or_else(String::new, |d| fmt_plain(d / unit.spec().dens.1, 5))
}

/// The spread of a belt speed (mm/s) as "±12" in the display speed unit, "" when 0.
pub fn var_text(spread_mms: f64, unit: Unit, tb: TimeBase) -> String {
    if spread_mms == 0.0 {
        return String::new();
    }
    format!("±{}", fmt_sig(spread_mms * tb.seconds() / unit.spec().f, 2))
}

// ---- BELT tab tiles ----

/// One key-figure tile: caption and unit on top, the value, one line below.
#[derive(Debug, Clone, PartialEq)]
pub struct Tile {
    pub caption: String,
    pub value: String,
    pub unit: String,
    /// Colour of the value.
    pub tone: Tone,
    pub sub: String,
    /// Colour of the line below the value.
    pub sub_tone: Tone,
}

/// The belt figures, shared by the BELT tab and the dashboard.
#[derive(Debug, Clone, PartialEq)]
pub struct BeltState {
    pub flow: Tile,
    pub total: Tile,
    pub direction: Tile,
    /// The measured speed.
    pub speed: Tile,
    /// The load centre.
    pub centre: Tile,
    /// The measured speed differs from the speed in use (the speed line shows DIFFERS).
    pub differs: bool,
    /// The measured speed in the display speed unit, "—" without a fresh reading.
    pub spd_text: String,
    /// The spread of the speed reading in use ("±12"), "" without one.
    pub var_text: String,
}

/// The texts and tones of the belt figures at `now` (seconds on the steady clock of the
/// pipeline), in `unit` and per `tb`. `_wall` is the local time of the call; no text
/// depends on it.
pub fn belt_state(
    p: &Pipeline,
    now: f64,
    unit: Unit,
    tb: TimeBase,
    _wall: NaiveDateTime,
) -> BeltState {
    let spec = unit.spec();
    let used = p.speed.used();
    let live = p.speed.live;
    let has_speed = used > 0.0;

    let (flow_sub, flow_sub_tone) = if !has_speed {
        (p.speed.no_speed_text().to_string(), Tone::Warn)
    } else if p.paused {
        ("paused".to_string(), Tone::Warn)
    } else if !p.fresh {
        ("no sensor data".to_string(), Tone::Warn)
    } else if let Some(d) = p.density_kgm3 {
        let rate = mass_rate_text(p.flow_mm3s, d, unit, tb);
        (format!("{rate} {}", mass_label(unit, tb)), Tone::Muted)
    } else {
        let speed = speed_text(used, unit, tb);
        (format!("at {speed} {}", speed_label(unit, tb)), Tone::Muted)
    };
    let flow = Tile {
        caption: "FLOW".into(),
        value: if has_speed {
            flow_text(p.flow_mm3s, unit, tb)
        } else {
            "—".into()
        },
        unit: flow_label(unit, tb),
        tone: Tone::Ink,
        sub: flow_sub,
        sub_tone: flow_sub_tone,
    };

    let it = &p.integrator;
    let mass = match p.density_kgm3 {
        Some(d) => format!("{} {}  ·  ", mass_text(it.total_mm3, d, unit), spec.mass.0),
        None => String::new(),
    };
    let total = Tile {
        caption: format!("TOTAL  since {}", it.total_since.format("%H:%M")),
        value: fmt_compact(it.total_mm3 / spec.vol.1, 4),
        unit: spec.vol.0.into(),
        tone: Tone::Ink,
        sub: format!("{mass}{} live", fmt_hms(it.total_live_s)),
        sub_tone: Tone::Muted,
    };

    let m = &p.motion;
    let fresh_m = m.fresh(now);
    let label = if fresh_m { m.label() } else { "—" };
    let stopped = label == STOPPED_LABEL;
    let (dir_sub, dir_sub_tone) = if !fresh_m {
        ("no moving load seen", Tone::Muted)
    } else if stopped {
        ("the load is not moving", Tone::Warn)
    } else if m.axis == Axis::Y {
        ("along the belt", Tone::Muted)
    } else {
        ("across the sensor row", Tone::Warn)
    };
    let direction = Tile {
        caption: "DIRECTION".into(),
        value: label.into(),
        unit: String::new(),
        tone: if stopped { Tone::Warn } else { Tone::Ink },
        sub: dir_sub.into(),
        sub_tone: dir_sub_tone,
    };

    let meas = (fresh_m && m.speed_mms.is_finite()).then_some(m.speed_mms);
    let spd_text = meas.map_or_else(
        || "—".to_string(),
        |v| fmt_sig(v * tb.seconds() / spec.f, 4),
    );
    let var = live.map_or_else(String::new, |(_, spread)| var_text(spread, unit, tb));
    let differs =
        has_speed && meas.is_some_and(|v| v > 0.0 && (v - used).abs() > DIFFERS_FRAC * used);
    let with_var = |s: String| {
        if var.is_empty() {
            s
        } else {
            format!("{s}  {var}")
        }
    };
    let (spd_sub, spd_sub_tone) = match p.speed.mode {
        SpeedMode::Sensors => {
            if live.is_none() {
                ("no moving load seen".to_string(), Tone::Warn)
            } else if !has_speed {
                ("the load is not moving".to_string(), Tone::Warn)
            } else {
                (
                    format!("SENSORS  ·  in use  {var}").trim_end().to_string(),
                    Tone::Ok,
                )
            }
        }
        SpeedMode::Board => {
            if live.is_none() {
                ("no speed from the board".to_string(), Tone::Warn)
            } else if differs {
                (with_var("board".into()) + "  ·  DIFFERS", Tone::Bad)
            } else {
                let board = speed_text(used, unit, tb);
                let board = if board.is_empty() { "0".into() } else { board };
                (with_var(format!("board {board}")), Tone::Muted)
            }
        }
        SpeedMode::Manual => {
            let set = speed_text(p.speed.manual_mms, unit, tb);
            if !has_speed {
                ("no belt speed set".to_string(), Tone::Muted)
            } else if differs {
                (format!("set {set}  ·  DIFFERS"), Tone::Bad)
            } else {
                (format!("set {set}"), Tone::Muted)
            }
        }
    };
    let speed = Tile {
        caption: "MEASURED SPEED".into(),
        value: spd_text.clone(),
        unit: speed_label(unit, tb),
        tone: Tone::Ink,
        sub: spd_sub,
        sub_tone: spd_sub_tone,
    };

    let tr = &p.track;
    let off = tr.offset_mm();
    let off_bad = matches!(tr.state, TrackState::Wander | TrackState::Wobble);
    let len = |mm: f64| length_text(mm, unit, None);
    let (ctr_sub, ctr_sub_tone) = match tr.state {
        TrackState::None => ("no load".to_string(), Tone::Muted),
        TrackState::Wander => (format!("WANDER  ·  limit {}", len(tr.max_mm)), Tone::Bad),
        TrackState::Wobble => (
            format!(
                "WOBBLE ±{}  ·  limit {}",
                len(tr.pp_mm / 2.0),
                len(tr.wobble_mm)
            ),
            Tone::Bad,
        ),
        TrackState::Ok => (
            format!(
                "swing ±{}  ·  limit {}",
                len(tr.pp_mm / 2.0),
                len(tr.wobble_mm)
            ),
            Tone::Muted,
        ),
    };
    let centre = Tile {
        caption: "LOAD CENTRE".into(),
        value: if tr.state == TrackState::None {
            "—".into()
        } else {
            let sign = if off >= 0.0 { '+' } else { '−' };
            format!("{sign}{}", len(off.abs()))
        },
        unit: unit.name().into(),
        tone: if off_bad { Tone::Bad } else { Tone::Ink },
        sub: ctr_sub,
        sub_tone: ctr_sub_tone,
    };

    BeltState {
        differs: speed.sub_tone == Tone::Bad,
        flow,
        total,
        direction,
        speed,
        centre,
        spd_text,
        var_text: var,
    }
}

// ---- Header pills ----

/// The connection as the link pill and the overlay show it.
#[derive(Debug, Clone, PartialEq)]
pub struct LinkState {
    /// "COM3 · 921600", "NOT CONNECTED", "DEMO · simulated belt", ...
    pub text: String,
    /// Frames can arrive.
    pub ok: bool,
    /// The simulated belt is the source.
    pub demo: bool,
    /// A recording is being replayed.
    pub replay: bool,
}

/// The link text cut to [`LINK_MAX_CHARS`] characters, the last one an ellipsis.
fn cut_link(text: &str) -> String {
    if text.chars().count() <= LINK_MAX_CHARS {
        text.to_string()
    } else {
        text.chars().take(LINK_MAX_CHARS - 1).chain(['…']).collect()
    }
}

/// The link pill: the link text with a filled dot when frames can arrive; warning
/// colour for the simulated belt.
pub fn link_pill(link: &LinkState) -> (String, Tone) {
    let dot = if link.ok { "●  " } else { "○  " };
    let tone = match (link.ok, link.demo) {
        (true, true) => Tone::Warn,
        (true, false) => Tone::Ok,
        (false, _) => Tone::Bad,
    };
    (format!("{dot}{}", cut_link(&link.text)), tone)
}

/// The board mode pill; NO FRAMES while the board is in SENSOR OUTPUT and connected but
/// no sensor has sent a frame within [`STALE_S`].
pub fn mode_pill(mode: Mode, link_ok: bool, any_fresh: bool) -> (String, Tone) {
    if mode == Mode::SensorOutput && link_ok && !any_fresh {
        return ("BOARD · NO FRAMES".into(), Tone::Warn);
    }
    let tone = match mode {
        Mode::SensorOutput => Tone::Ok,
        Mode::StatusPage => Tone::Warn,
        Mode::Silent | Mode::Waiting => Tone::Muted,
    };
    (format!("BOARD · {}", mode.name()), tone)
}

/// The run pill: paused, recording or live.
pub fn run_pill(paused: bool, recording: bool) -> (String, Tone) {
    if paused {
        ("○  PAUSED".into(), Tone::Warn)
    } else if recording {
        ("●  REC".into(), Tone::Bad)
    } else {
        ("●  LIVE".into(), Tone::Accent)
    }
}

// ---- 3D overlay ----

/// The message over the 3D view, None when the view is clear. `frames_total` counts the
/// frames received since start.
pub fn overlay(mode: Mode, link: &LinkState, frames_total: u64) -> Option<String> {
    if mode == Mode::StatusPage {
        Some(
            "Board is on the STATUS PAGE - no sensor matrices are printed.\n\
             Press the blue USER button 2× to get back to SENSOR OUTPUT."
                .into(),
        )
    } else if mode == Mode::Silent {
        Some(
            "Board is SILENT - nothing is printed.\n\
             Press the blue USER button 1× to get back to SENSOR OUTPUT."
                .into(),
        )
    } else if !link.ok {
        Some(format!(
            "Not connected: {}\n\
             Pick the USB-UART COM port at the top and press CONNECT,\n\
             or pick DEMO to try the viewer without hardware.",
            cut_link(&link.text)
        ))
    } else if frames_total == 0 {
        Some(
            "Connected - waiting for sensor frames…\n\
             If the board is on the status page / silent, press the blue USER button."
                .into(),
        )
    } else {
        None
    }
}

// ---- Sensor health cards ----

/// The status of one sensor's card: `age` is the time since its last frame (None before
/// the first), `rate_hz` its frame rate.
pub fn sensor_health(age: Option<f64>, rate_hz: f64) -> (String, Tone) {
    match age {
        None => ("○ no data".into(), Tone::Muted),
        Some(a) if a > STALE_S => (format!("● NO DATA {a:.0}s"), Tone::Bad),
        Some(_) => (format!("● {rate_hz:4.1} Hz"), Tone::Ok),
    }
}

// ---- Outlier counter ----

/// Outlier zones a second over the last [`SpikeStats::RATE_WINDOW_S`] before `now`.
fn outlier_rate(stats: &SpikeStats, now: f64) -> f64 {
    stats.rate(now)
}

/// The outlier counter line above the filter controls; warning colour while outliers
/// come in.
pub fn outlier_counter(stats: &SpikeStats, now: f64, filter_on: bool) -> (String, Tone) {
    let rate = outlier_rate(stats, now);
    let high: u64 = stats.high.iter().sum();
    let lone: u64 = stats.lone.iter().sum();
    let fate = if filter_on {
        "removed"
    } else {
        "filter OFF, not removed"
    };
    let text = format!("OUTLIERS   too high {high}  ·  lone {lone}  ·  now {rate:.1}/s  ·  {fate}");
    (text, if rate > 0.0 { Tone::Warn } else { Tone::Muted })
}

// ---- Footer ----

/// The footer line: an active flash message, else a warning (blocked zones before the
/// belt tracking), else the frame counts.
pub fn footer(
    flash: Option<&str>,
    blocked: Option<&str>,
    track: Option<&str>,
    frames_total: u64,
    bad_frames: u32,
) -> (String, Tone) {
    if let Some(msg) = flash {
        return (msg.into(), Tone::Muted);
    }
    match blocked.or(track) {
        Some(warn) => (warn.into(), Tone::Bad),
        None => (
            format!("frames {frames_total}  ·  bad {bad_frames}"),
            Tone::Muted,
        ),
    }
}

/// The footer warning of the belt tracking, only while the belt wanders or wobbles.
pub fn track_text(track: &BeltTrack, unit: Unit) -> Option<String> {
    matches!(track.state, TrackState::Wander | TrackState::Wobble)
        .then(|| track.text(&|mm| format!("{} {}", length_text(mm, unit, None), unit.name())))
}

/// How long the longest zone has been blocked: minutes from 90 s on, else seconds.
pub fn blocked_duration(seconds: f64) -> String {
    if seconds >= BLOCKED_MINUTES_FROM_S {
        format!("{:.0} min", seconds / 60.0)
    } else {
        format!("{seconds:.0} s")
    }
}

// ---- Subtitles and tab labels ----

/// The subtitle of the 3D view: belt height, spacing, footprint, zones and mesh, tare.
/// `tare_exists` says whether a tare is set for the resolution in use.
pub fn subtitle_3d(geo: &Geometry, unit: Unit, tare_exists: bool, tare_on: bool) -> String {
    let u = unit.name();
    let res = geo.res;
    let tare = if tare_exists {
        format!("tare {res}×{res} {}", if tare_on { "ON" } else { "OFF" })
    } else {
        "no tare (flat belt)".to_string()
    };
    let foot = length_text(2.0 * geo.half, unit, None);
    format!(
        "belt {} {u}  ·  spacing {} {u}  ·  footprint {foot} × {foot} {u} per sensor  ·  \
         {res}×{res} zones → {}×{} mesh  ·  {tare}",
        fmt_in(geo.h_mm, unit),
        fmt_in(geo.spacing_mm, unit),
        geo.ny,
        geo.nx
    )
}

/// Where `sensor` (from 0, of `n`) sits across the belt, its centre at `sx_mm`:
/// "left · x −300 mm", "centre · x 0 mm", "right · x 300 mm".
pub fn sensor_position_text(sensor: usize, n: usize, sx_mm: f64, unit: Unit) -> String {
    let side = if sensor < n / 2 {
        "left"
    } else if n % 2 == 1 && sensor == n / 2 {
        "centre"
    } else {
        "right"
    };
    let sign = if sx_mm < 0.0 { "\u{2212}" } else { "" };
    let x = length_text(sx_mm.abs(), unit, None);
    format!("{side} · x {sign}{x} {}", unit.name())
}

/// The TARE tab button: the progress of a running test, else a filled dot for a tare in
/// use, an open dot for one switched off, nothing without a tare.
pub fn tare_tab_text(exists: bool, on: bool, test_progress: Option<f32>) -> String {
    if let Some(fraction) = test_progress {
        return format!("TARE  {}%", (100.0 * f64::from(fraction)) as i64);
    }
    match (exists, on) {
        (true, true) => "TARE  ●".into(),
        (true, false) => "TARE  ○".into(),
        (false, _) => "TARE".into(),
    }
}

/// The line about the device: `n` sensors of `res`×`res` zones, how they measure, the board.
pub fn header_subtitle(n: usize, res: usize) -> String {
    format!(
        "{n} × VL53L8CX {res}×{res}  ·  inverted ranging: height = belt height − distance  ·  \
         TOF DEV BOARD v4.0"
    )
}
