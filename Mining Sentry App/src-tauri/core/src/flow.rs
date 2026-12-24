//! Belt speed, the volume counted from it, and the per-minute rows of the volume log.
//!
//! The speed in force comes from the typed value (MANUAL), the board's BELT SPEED line
//! (BOARD) or the measured shift of the load (SENSORS). The flow times the time between
//! ticks is added to the total and to the running minute; each finished minute becomes
//! one row.

use chrono::{NaiveDateTime, NaiveTime, Timelike};

use crate::motion::BeltMotion;
use crate::settings::SpeedMode;

/// How long the board's last BELT SPEED line stays in force (s).
pub const LIVE_SPEED_S: f64 = 3.0;

/// Fastest belt speed accepted (mm/s).
pub const SPEED_MAX_MMS: f64 = 50000.0;

/// Longest time between ticks (s) that is still counted; longer gaps are clock jumps or stalls.
const MAX_STEP_S: f64 = 5.0;

/// The footer message shown when the speed source changes to `mode`.
pub fn mode_change_text(mode: SpeedMode) -> &'static str {
    match mode {
        SpeedMode::Manual => "MANUAL: the belt is assumed to run at the typed speed",
        SpeedMode::Board => {
            "BOARD: the belt speed follows the board's BELT SPEED line  ·  nothing is counted while none arrives"
        }
        SpeedMode::Sensors => {
            "SENSORS: the belt speed is measured from the movement of the material"
        }
    }
}

/// The board's last BELT SPEED line.
#[derive(Debug, Clone, Copy, PartialEq)]
struct BoardLine {
    mm_s: f64,
    spread: Option<f64>,
    t_rx: f64,
}

/// Where the belt speed comes from and the reading in force.
#[derive(Debug, Clone, PartialEq)]
pub struct Speed {
    /// The selected source.
    pub mode: SpeedMode,
    /// The typed speed (mm/s), 0 when not set.
    pub manual_mms: f64,
    /// The selected source's reading (mm/s, spread mm/s); None in MANUAL and while there is none.
    pub live: Option<(f64, f64)>,
    board: Option<BoardLine>,
}

impl Speed {
    /// A speed source in `mode` with the typed speed `manual_mms` and no reading yet.
    pub fn new(mode: SpeedMode, manual_mms: f64) -> Speed {
        Speed {
            mode,
            manual_mms,
            live: None,
            board: None,
        }
    }

    /// Keeps the board's BELT SPEED line `mm_s` (spread `spread`) received at time `t`,
    /// replacing the previous one.
    pub fn push_board(&mut self, mm_s: f64, spread: Option<f64>, t: f64) {
        self.board = Some(BoardLine {
            mm_s,
            spread,
            t_rx: t,
        });
    }

    /// Forgets the board's last line (the source was changed).
    pub fn clear_board(&mut self) {
        self.board = None;
    }

    /// (mm/s, spread) from the board's last line while it is at most `LIVE_SPEED_S` old;
    /// a negative speed reads as a stopped belt.
    pub fn board_speed(&self, now: f64) -> Option<(f64, f64)> {
        self.board
            .filter(|b| now - b.t_rx <= LIVE_SPEED_S)
            .map(|b| (b.mm_s.max(0.0), b.spread.unwrap_or(0.0)))
    }

    /// Takes the reading of the selected source at `now`: the board's line in BOARD, the
    /// fresh measurement of `motion` in SENSORS, nothing in MANUAL.
    pub fn update(&mut self, now: f64, motion: Option<&BeltMotion>) {
        self.live = match self.mode {
            SpeedMode::Board => self.board_speed(now),
            SpeedMode::Sensors => motion
                .filter(|m| m.fresh(now) && m.speed_mms.is_finite())
                .map(|m| (m.speed_mms, m.spread_mms)),
            SpeedMode::Manual => None,
        };
    }

    /// The belt speed the flow is computed with (mm/s): the typed one in MANUAL, the
    /// reading otherwise, 0 while there is none.
    pub fn used(&self) -> f64 {
        match self.mode {
            SpeedMode::Manual => self.manual_mms,
            _ => self.live.map_or(0.0, |(v, _)| v),
        }
    }

    /// Why nothing is counted while the speed in force is 0.
    pub fn no_speed_text(&self) -> &'static str {
        match (self.mode, self.live) {
            (SpeedMode::Manual, _) => "set the belt speed",
            (_, Some(_)) => "the belt is stopped",
            (SpeedMode::Board, None) => "no speed from the board",
            (SpeedMode::Sensors, None) => "no moving load seen",
        }
    }

    /// Switches the source to `mode` and returns the footer message for it. The reading of
    /// the old source is dropped; the next [`Speed::update`] takes the new one.
    pub fn set_mode(&mut self, mode: SpeedMode) -> &'static str {
        self.mode = mode;
        self.live = None;
        mode_change_text(mode)
    }
}

/// One finished minute of the volume log.
#[derive(Debug, Clone, PartialEq)]
pub struct MinuteRow {
    /// Start of the minute (local wall time).
    pub minute: NaiveDateTime,
    /// Volume counted in the minute (m³).
    pub vol_m3: f64,
    /// Seconds in the minute during which material was counted.
    pub live_s: f64,
    /// Mass (t) at the density in force when the minute ended; None without a density.
    pub mass_t: Option<f64>,
    /// Mean belt speed over the counted seconds (mm/s), 0 when none were counted.
    pub speed_mms: f64,
    /// Mean load-centre offset (mm), None when no load was seen.
    pub centre_mm: Option<f64>,
    /// Largest minus smallest load-centre offset (mm), None when no load was seen.
    pub wander_mm: Option<f64>,
}

/// What the running minute has collected so far.
#[derive(Debug, Clone, PartialEq)]
pub struct MinuteAcc {
    /// Volume (mm³).
    pub vol: f64,
    /// Counted seconds.
    pub live: f64,
    /// Belt speed times counted seconds (mm).
    pub spd: f64,
    /// Sum of the load-centre offsets (mm).
    pub off_sum: f64,
    /// Number of load-centre offsets.
    pub off_n: u32,
    /// Smallest load-centre offset (mm), +inf when none.
    pub off_min: f64,
    /// Largest load-centre offset (mm), -inf when none.
    pub off_max: f64,
}

impl MinuteAcc {
    fn new() -> MinuteAcc {
        MinuteAcc {
            vol: 0.0,
            live: 0.0,
            spd: 0.0,
            off_sum: 0.0,
            off_n: 0,
            off_min: f64::INFINITY,
            off_max: f64::NEG_INFINITY,
        }
    }
}

/// Adds the flow to the total and to the running minute, tick by tick.
#[derive(Debug, Clone, PartialEq)]
pub struct Integrator {
    /// Volume counted since `total_since` (mm³).
    pub total_mm3: f64,
    /// Seconds counted since `total_since`.
    pub total_live_s: f64,
    /// When the total was last reset (local wall time).
    pub total_since: NaiveDateTime,
    /// The running minute.
    pub acc: MinuteAcc,
    int_t: Option<f64>,
    minute: Option<NaiveDateTime>,
}

impl Integrator {
    /// An empty total started at `wall`; the first step starts the clock and the minute.
    pub fn new(wall: NaiveDateTime) -> Integrator {
        Integrator {
            total_mm3: 0.0,
            total_live_s: 0.0,
            total_since: wall,
            acc: MinuteAcc::new(),
            int_t: None,
            minute: None,
        }
    }

    /// One tick at monotonic time `now` and wall time `wall`. When the wall minute has
    /// changed (either way) the finished minute is returned before anything is added, so
    /// the interval that crossed goes to the new minute. While `running`, `flow_mm3s` and
    /// `speed_used` are added for the time since the previous tick when it lies in
    /// (0, 5] s. `density_kgm3` gives the mass of a finished minute.
    pub fn step(
        &mut self,
        now: f64,
        wall: NaiveDateTime,
        running: bool,
        flow_mm3s: f64,
        speed_used: f64,
        density_kgm3: Option<f64>,
    ) -> Option<MinuteRow> {
        let t0 = self.int_t.replace(now);
        let minute = floor_minute(wall);
        let mut row = None;
        match self.minute {
            None => self.minute = Some(minute),
            Some(m) if m != minute => {
                row = Some(self.flush(m, density_kgm3));
                self.minute = Some(minute);
            }
            Some(_) => {}
        }
        let Some(t0) = t0 else {
            return row;
        };
        let dt = now - t0;
        if !(dt > 0.0 && dt <= MAX_STEP_S) {
            return row;
        }
        if running {
            self.total_mm3 += flow_mm3s * dt;
            self.total_live_s += dt;
            self.acc.vol += flow_mm3s * dt;
            self.acc.live += dt;
            self.acc.spd += speed_used * dt;
        }
        row
    }

    /// Adds a load-centre offset (mm) to the running minute; NaN (no load) is ignored.
    pub fn note_offset(&mut self, off_mm: f64) {
        if !off_mm.is_finite() {
            return;
        }
        let acc = &mut self.acc;
        acc.off_sum += off_mm;
        acc.off_n += 1;
        acc.off_min = acc.off_min.min(off_mm);
        acc.off_max = acc.off_max.max(off_mm);
    }

    /// Zeroes the total and starts it again at `wall`.
    pub fn reset_total(&mut self, wall: NaiveDateTime) {
        self.total_mm3 = 0.0;
        self.total_live_s = 0.0;
        self.total_since = wall;
    }

    /// Takes over a total counted earlier: `total_mm3` and `total_live_s` since `since`. A
    /// negative or non-finite figure becomes 0; the running minute goes on.
    pub fn restore(&mut self, total_mm3: f64, total_live_s: f64, since: NaiveDateTime) {
        let counted = |v: f64| if v.is_finite() { v.max(0.0) } else { 0.0 };
        self.total_mm3 = counted(total_mm3);
        self.total_live_s = counted(total_live_s);
        self.total_since = since;
    }

    /// Empties the running minute: what it collected is in no row. The total and the clock go
    /// on.
    pub fn drop_minute(&mut self) {
        self.acc = MinuteAcc::new();
    }

    /// Start of the running minute (local wall time); None before the first step.
    pub fn minute(&self) -> Option<NaiveDateTime> {
        self.minute
    }

    /// Volume of the running minute so far (mm³).
    pub fn running_minute_vol_mm3(&self) -> f64 {
        self.acc.vol
    }

    /// Ends the running minute `minute` and starts an empty one.
    fn flush(&mut self, minute: NaiveDateTime, density_kgm3: Option<f64>) -> MinuteRow {
        let acc = std::mem::replace(&mut self.acc, MinuteAcc::new());
        let vol_m3 = acc.vol * 1e-9;
        let has_off = acc.off_n > 0;
        MinuteRow {
            minute,
            vol_m3,
            live_s: acc.live,
            mass_t: density_kgm3.map(|d| vol_m3 * d / 1000.0),
            speed_mms: if acc.live > 0.0 {
                acc.spd / acc.live
            } else {
                0.0
            },
            centre_mm: has_off.then(|| acc.off_sum / f64::from(acc.off_n)),
            wander_mm: has_off.then_some(acc.off_max - acc.off_min),
        }
    }
}

/// `wall` with the seconds and fractions dropped.
fn floor_minute(wall: NaiveDateTime) -> NaiveDateTime {
    wall.date()
        .and_hms_opt(wall.hour(), wall.minute(), 0)
        .expect("hour and minute of a valid time")
}

/// The latest daily reset at `hhmm` (hour, minute; local wall time) that is at or before
/// `now` and after `since`, the start of the total; None when there is none or `hhmm` is
/// not a time of day.
pub fn daily_reset_due(
    hhmm: (u8, u8),
    since: NaiveDateTime,
    now: NaiveDateTime,
) -> Option<NaiveDateTime> {
    let time = NaiveTime::from_hms_opt(hhmm.0.into(), hhmm.1.into(), 0)?;
    let day = if time <= now.time() {
        now.date()
    } else {
        now.date().pred_opt()?
    };
    Some(day.and_time(time)).filter(|&due| due > since)
}

/// Material is being counted: not paused, a belt speed, and live sensor data.
pub fn running(paused: bool, speed_used: f64, fresh: bool) -> bool {
    !paused && speed_used > 0.0 && fresh
}

/// `h:mm:ss` of the whole seconds in `seconds`, hours not padded.
pub fn fmt_hms(seconds: f64) -> String {
    let s = seconds as i64;
    format!(
        "{}:{:02}:{:02}",
        s.div_euclid(3600),
        s.div_euclid(60).rem_euclid(60),
        s.rem_euclid(60)
    )
}
