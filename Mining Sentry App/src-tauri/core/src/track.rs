//! Where the load sits across the belt, and whether the belt wanders or wobbles.
//!
//! The load rides on the belt, so a sideways drift of its centre is a mistracking
//! belt (wander: further than `max_mm` from the set centre) and a swinging centre is
//! a wobbling one (wobble: more than `wobble_mm` peak to peak within `window_s`).

use std::collections::VecDeque;

use crate::geometry::Geometry;

/// Offsets below this many millimetres are shown as "centred".
const CENTRED_MM: f64 = 1.0;

/// How the load centre behaves.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TrackState {
    /// No load on the belt.
    None,
    /// The centre is within the limits.
    Ok,
    /// The centre is further than the limit from the set centre.
    Wander,
    /// The centre swings more than the limit within the window.
    Wobble,
}

impl TrackState {
    /// The lower-case name used in exports and tests.
    pub fn name(self) -> &'static str {
        match self {
            TrackState::None => "none",
            TrackState::Ok => "ok",
            TrackState::Wander => "wander",
            TrackState::Wobble => "wobble",
        }
    }
}

/// Follows the load centre and checks it against the wander and wobble limits.
#[derive(Clone, Debug)]
pub struct BeltTrack {
    /// Largest accepted distance of the centre from the set centre, mm.
    pub max_mm: f64,
    /// Largest accepted peak-to-peak swing of the raw centre within the window, mm.
    pub wobble_mm: f64,
    /// Length of the window for the swing and for the gap that clears the centre, s.
    pub window_s: f64,
    /// Time constant of the smoothing of the centre, s.
    pub tau_s: f64,
    /// Where "centred" is, mm.
    pub ref_mm: f64,
    /// Smoothed centre, NaN when there is no load.
    pub centre_mm: f64,
    /// Peak to peak of the raw centre in the window, NaN when there is none.
    pub pp_mm: f64,
    /// Current verdict.
    pub state: TrackState,
    filt: f64,
    last_t: Option<f64>,
    hist: VecDeque<(f64, f64)>,
}

impl Default for BeltTrack {
    fn default() -> Self {
        BeltTrack::new(50.0, 30.0, 10.0, 2.0)
    }
}

impl BeltTrack {
    pub fn new(max_mm: f64, wobble_mm: f64, window_s: f64, tau_s: f64) -> BeltTrack {
        BeltTrack {
            max_mm,
            wobble_mm,
            window_s,
            tau_s,
            ref_mm: 0.0,
            centre_mm: f64::NAN,
            pp_mm: f64::NAN,
            state: TrackState::None,
            filt: f64::NAN,
            last_t: None,
            hist: VecDeque::new(),
        }
    }

    /// Distance of the smoothed centre from the set centre, mm (NaN with no load).
    pub fn offset_mm(&self) -> f64 {
        self.centre_mm - self.ref_mm
    }

    /// Takes the raw load centre (mm across the belt, NaN = nothing on the belt) at time `t`.
    pub fn update(&mut self, centre_mm: f64, t: f64) {
        while let Some(&(t0, _)) = self.hist.front() {
            if t - t0 > self.window_s {
                self.hist.pop_front();
            } else {
                break;
            }
        }
        if centre_mm.is_finite() {
            self.hist.push_back((t, centre_mm));
            match self.last_t {
                Some(last) if self.filt.is_finite() => {
                    let a = 1.0 - (-(t - last).max(0.0) / self.tau_s).exp();
                    self.filt += a * (centre_mm - self.filt);
                }
                _ => self.filt = centre_mm,
            }
            self.last_t = Some(t);
        } else if let Some(last) = self.last_t
            && t - last > self.window_s
        {
            // Nothing on the belt for a while.
            self.filt = f64::NAN;
            self.last_t = None;
        }
        self.centre_mm = self.filt;
        let mut lo = f64::INFINITY;
        let mut hi = f64::NEG_INFINITY;
        for &(_, c) in &self.hist {
            lo = lo.min(c);
            hi = hi.max(c);
        }
        self.pp_mm = match self.hist.len() {
            0 => f64::NAN,
            1 => 0.0,
            _ => hi - lo,
        };
        self.classify();
    }

    /// Sets the state from the offset and the swing.
    pub fn classify(&mut self) {
        let off = self.offset_mm();
        self.state = if !off.is_finite() {
            TrackState::None
        } else if off.abs() > self.max_mm {
            TrackState::Wander
        } else if self.pp_mm > self.wobble_mm {
            TrackState::Wobble
        } else {
            TrackState::Ok
        };
    }

    /// Calls the present centre "centred". Returns false when there is no centre.
    pub fn set_centre(&mut self) -> bool {
        if !self.centre_mm.is_finite() {
            return false;
        }
        self.ref_mm = self.centre_mm;
        self.classify();
        true
    }

    /// One line for the panels; `fmt` turns millimetres into the display unit.
    pub fn text(&self, fmt: &dyn Fn(f64) -> String) -> String {
        if self.state == TrackState::None {
            return "no load".to_string();
        }
        let off = self.offset_mm();
        let side = if off > 0.0 { "right" } else { "left" };
        match self.state {
            TrackState::Wander => format!("BELT WANDER {} {side}", fmt(off.abs())),
            TrackState::Wobble => format!("WOBBLE \u{b1}{}", fmt(self.pp_mm / 2.0)),
            _ if off.abs() < CENTRED_MM => "centred".to_string(),
            _ => {
                let sign = if off > 0.0 { '+' } else { '\u{2212}' };
                format!("{sign}{} {side}", fmt(off.abs()))
            }
        }
    }
}

/// Height-weighted centre of the load across the belt, mm, 0 being the middle of the
/// sensor row. `surface` is the fused surface, `geo.ny` rows of `geo.nx` columns, NaN
/// where no sensor looks. Only covered columns count, cells at or below `deadband_mm`
/// count as zero. NaN when (almost) nothing is on the belt.
pub fn load_centre_mm(surface: &[f32], geo: &Geometry, deadband_mm: f64) -> f64 {
    let mut total = 0.0;
    let mut weighted = 0.0;
    let mut nonzero = 0usize;
    let mut cells = 0usize;
    for c in (0..geo.nx).filter(|&c| geo.col_covered[c]) {
        let mut col = 0.0;
        for r in 0..geo.ny {
            let v = f64::from(surface[r * geo.nx + c]);
            cells += 1;
            if v > deadband_mm {
                col += v;
                nonzero += 1;
            }
        }
        total += col;
        weighted += col * f64::from(geo.xs[c]);
    }
    if total <= 0.0 || (nonzero as f64) < 0.02 * cells as f64 {
        return f64::NAN;
    }
    weighted / total
}
