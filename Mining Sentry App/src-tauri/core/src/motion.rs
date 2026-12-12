//! Belt direction and speed, read from how the material pattern shifts between
//! consecutive frames of each sensor.
//!
//! Every frame is reduced to two height profiles: along the belt (the mean of
//! each row) and across it (the mean of each column), each upsampled [`BeltMotion::UP`]
//! times with a Catmull-Rom curve. The profiles of a frame are matched against
//! those of an earlier frame of the same sensor by normalised cross-correlation
//! ([`shift_1d`]), which gives a shift in profile samples per axis. The shifts of
//! all sensors over the last [`BeltMotion::WINDOW_S`] seconds are pooled into one
//! velocity per axis; the faster axis is the belt's direction of travel.
//!
//! The method needs texture on the belt: a bare belt or a perfectly even layer
//! gives no reading ("—"), a textured load that does not move reads STOPPED. The
//! three sensors are not synchronised, so each one is only ever matched against
//! its own earlier frames.

use std::collections::VecDeque;

/// The axis a velocity belongs to: X across the belt, Y along it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Axis {
    X,
    Y,
}

impl Axis {
    /// The axis as the viewer writes it: "x" or "y".
    pub fn name(self) -> &'static str {
        match self {
            Axis::X => "x",
            Axis::Y => "y",
        }
    }
}

/// One matched pair of frames: the time of the newer frame (s), the time between
/// the two frames (s) and the shifts across (`sx`) and along (`sy`) the belt in
/// profile samples. A shift is NaN when that axis did not match.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Sample {
    pub t: f64,
    pub dt: f64,
    pub sx: f64,
    pub sy: f64,
}

/// The profiles of one stored frame: its time, along-belt and across-belt profile.
type Profiles = (f64, Vec<f64>, Vec<f64>);

/// Belt direction and speed from the frame shifts of all sensors.
#[derive(Debug, Clone)]
pub struct BeltMotion {
    /// Zone pitch on the belt (mm).
    pub zone: f64,
    /// Zones per side of a sensor's matrix.
    pub res: usize,
    /// One upsampled profile sample (mm): a zone divided by [`Self::UP`].
    pub cell: f64,
    /// Velocity across the belt over the window (mm/s, signed, NaN = no reading).
    pub vx_mms: f64,
    /// Velocity along the belt over the window (mm/s, signed, NaN = no reading).
    pub vy_mms: f64,
    /// 1 or -1 along [`Self::axis`], 0 when stopped or unknown.
    pub direction: i8,
    /// The axis of travel; kept as it was while there is no reading.
    pub axis: Axis,
    /// Unsigned speed along the axis (mm/s): 0 when stopped, NaN when unknown.
    pub speed_mms: f64,
    /// Samples in the window per nominal window of frames (15 per second); can exceed 1.
    pub quality: f64,
    /// Spread (standard deviation) of the pair velocities behind `speed_mms` (mm/s).
    pub spread_mms: f64,
    /// Matched pairs of all sensors, newest last, at most 150.
    pub samples: VecDeque<Sample>,
    /// Recent profiles per sensor, newest last, at most `MAX_LAG + 1`.
    hist: Vec<VecDeque<Profiles>>,
    /// The last finite speed (mm/s) and the time it was produced; shared by all sensors.
    known: (f64, f64),
}

impl BeltMotion {
    /// Profile samples per zone (quarter-zone shift resolution).
    pub const UP: usize = 4;
    /// Weaker matches are ignored.
    pub const MIN_CORR: f64 = 0.5;
    /// The best match must stand this far above the median one.
    pub const MIN_PROM: f64 = 0.3;
    /// The best match must stand this far above the match one zone away; a ramp or
    /// a smooth hump matches itself at any shift and tells nothing.
    pub const MIN_PEAK: f64 = 0.1;
    /// Profiles with a smaller standard deviation (mm) carry no pattern to follow.
    pub const MIN_STD_MM: f64 = 5.0;
    /// Profile samples that must overlap for a shift to count.
    pub const MIN_OVERLAP: usize = 8;
    /// Velocity samples in the window before a direction is called.
    pub const MIN_SAMPLES: usize = 5;
    /// Slower than this (mm/s) is standing still.
    pub const MIN_V_MMS: f64 = 30.0;
    /// Time window of the pooled samples (s).
    pub const WINDOW_S: f64 = 2.0;
    /// Fastest belt searched for (mm/s); sets the shift range.
    pub const MAX_V_MMS: f64 = 5000.0;
    /// Longest frame lag: a slow belt is matched against an older frame.
    pub const MAX_LAG: usize = 12;
    /// Shift (profile samples) the lag is chosen to reach, about a zone.
    pub const TARGET_SHIFT: f64 = 4.0;
    /// Samples around the whole-profile peak searched on the overlap curve.
    pub const NEIGH: usize = 4;
    /// Lags tried, longest first, while no speed is known.
    pub const BOOT_LAGS: [usize; 4] = [12, 6, 3, 1];
    /// How long the last speed (s) keeps choosing the lag through gaps in the load.
    pub const SPEED_MEMORY_S: f64 = 30.0;

    /// No reading yet, for zones `zone_mm` wide and `res` x `res` matrices.
    pub fn new(zone_mm: f64, res: usize) -> BeltMotion {
        BeltMotion {
            zone: zone_mm,
            res,
            cell: zone_mm / Self::UP as f64,
            vx_mms: f64::NAN,
            vy_mms: f64::NAN,
            direction: 0,
            axis: Axis::Y,
            speed_mms: f64::NAN,
            quality: 0.0,
            spread_mms: 0.0,
            samples: VecDeque::with_capacity(150),
            hist: Vec::new(),
            known: (f64::NAN, f64::NEG_INFINITY),
        }
    }

    /// Takes one filtered frame of `sensor` at time `t` (s): `zones` holds the
    /// res x res heights (mm) row-major, rows along the belt (Y), columns across (X).
    pub fn update(&mut self, sensor: usize, zones: &[f64], t: f64) {
        let (along, across) = profiles(zones, self.res);
        if self.hist.len() <= sensor {
            self.hist.resize_with(sensor + 1, VecDeque::new);
        }
        let hist = &mut self.hist[sensor];
        if hist.len() == Self::MAX_LAG + 1 {
            hist.pop_front();
        }
        hist.push_back((t, along, across));
        let hist = &self.hist[sensor];
        let newest = hist.len() - 1;
        for lag in self.lags(hist, t) {
            if lag > newest {
                continue;
            }
            let (t0, p_along, p_across) = &hist[newest - lag];
            let dt = t - t0;
            // A missed frame or a stall gives no usable pair.
            if !(0.02..=1.0).contains(&dt) {
                continue;
            }
            let max_shift = (Self::MAX_V_MMS * dt / self.cell).ceil() as i64;
            let (sy, _) = shift_1d(p_along, &hist[newest].1, max_shift, Self::MIN_STD_MM);
            let (sx, _) = shift_1d(p_across, &hist[newest].2, max_shift, Self::MIN_STD_MM);
            if sx.is_finite() || sy.is_finite() {
                if self.samples.len() == 150 {
                    self.samples.pop_front();
                }
                self.samples.push_back(Sample { t, dt, sx, sy });
                // The longest lag that matched is the sample.
                break;
            }
        }
        self.summarise(t);
        if self.speed_mms.is_finite() {
            self.known = (self.speed_mms, t);
        }
    }

    /// True while a sample has been taken within the window before `now`.
    pub fn fresh(&self, now: f64) -> bool {
        self.samples
            .back()
            .is_some_and(|s| now - s.t <= Self::WINDOW_S)
    }

    /// The direction as shown on screen.
    pub fn label(&self) -> &'static str {
        if self.direction == 0 {
            return if self.speed_mms == 0.0 {
                "■ STOPPED"
            } else {
                "—"
            };
        }
        match (self.axis, self.direction > 0) {
            (Axis::Y, true) => "▲ FORWARD",
            (Axis::Y, false) => "▼ REVERSE",
            (Axis::X, true) => "► RIGHT",
            (Axis::X, false) => "◄ LEFT",
        }
    }

    /// The signed velocity along the axis of travel (mm/s).
    pub fn signed_speed(&self) -> f64 {
        match self.axis {
            Axis::Y => self.vy_mms,
            Axis::X => self.vx_mms,
        }
    }

    /// Frame lags to match against, longest first: enough for the expected shift to
    /// reach [`Self::TARGET_SHIFT`] samples (a stopped belt is matched against the
    /// oldest frame), the start-up ladder while no recent speed is known.
    fn lags(&self, hist: &VecDeque<Profiles>, t: f64) -> Vec<usize> {
        if hist.len() < 2 {
            return vec![1];
        }
        let (v, seen) = self.known;
        if !v.is_finite() || t - seen > Self::SPEED_MEMORY_S {
            return Self::BOOT_LAGS.to_vec();
        }
        let frame_dt = (hist[hist.len() - 1].0 - hist[0].0) / (hist.len() - 1) as f64;
        let per_frame = v * frame_dt / self.cell;
        let lag = if per_frame <= 1e-6 {
            Self::MAX_LAG
        } else {
            (Self::TARGET_SHIFT / per_frame)
                .ceil()
                .clamp(1.0, Self::MAX_LAG as f64) as usize
        };
        if lag == 1 { vec![1] } else { vec![lag, 1] }
    }

    /// Velocity over the window from (dt, shift) pairs and the spread of the pairs
    /// kept. The median finds the dominant velocity and throws out spurious
    /// matches; the pairs that agree with it are summed (shift over time), which
    /// averages out the frame-timing jitter.
    fn velocity(&self, pairs: &[(f64, f64)]) -> (f64, f64) {
        if pairs.len() < Self::MIN_SAMPLES {
            return (f64::NAN, 0.0);
        }
        let vs: Vec<f64> = pairs.iter().map(|&(dt, sh)| sh * self.cell / dt).collect();
        let med = median(&vs);
        let mut kept_v = Vec::with_capacity(vs.len());
        let (mut sum_sh, mut sum_dt) = (0.0, 0.0);
        for (&(dt, sh), &v) in pairs.iter().zip(&vs) {
            // Within half the speed plus two cells per pair.
            let tol = 0.5 * med.abs() + 2.0 * self.cell / dt;
            if (v - med).abs() <= tol {
                kept_v.push(v);
                sum_sh += sh;
                sum_dt += dt;
            }
        }
        if kept_v.len() < Self::MIN_SAMPLES {
            return (f64::NAN, 0.0);
        }
        (sum_sh * self.cell / sum_dt, std(&kept_v))
    }

    /// Velocities, axis, direction and speed from the samples of the window ending at `t`.
    fn summarise(&mut self, t: f64) {
        let recent: Vec<Sample> = self
            .samples
            .iter()
            .filter(|s| t - s.t <= Self::WINDOW_S)
            .copied()
            .collect();
        let xs: Vec<(f64, f64)> = recent
            .iter()
            .filter(|s| s.sx.is_finite())
            .map(|s| (s.dt, s.sx))
            .collect();
        let ys: Vec<(f64, f64)> = recent
            .iter()
            .filter(|s| s.sy.is_finite())
            .map(|s| (s.dt, s.sy))
            .collect();
        let (mx, spx) = self.velocity(&xs);
        let (my, spy) = self.velocity(&ys);
        self.vx_mms = mx;
        self.vy_mms = my;
        self.quality = recent.len() as f64 / (Self::WINDOW_S * 15.0).max(1.0);
        if mx.is_nan() && my.is_nan() {
            self.direction = 0;
            self.speed_mms = f64::NAN;
            self.spread_mms = 0.0;
            return;
        }
        let val = if mx.is_nan() || (my.is_finite() && my.abs() >= mx.abs()) {
            self.axis = Axis::Y;
            self.spread_mms = spy;
            my
        } else {
            self.axis = Axis::X;
            self.spread_mms = spx;
            mx
        };
        if val.abs() < Self::MIN_V_MMS {
            self.direction = 0;
            self.speed_mms = 0.0;
        } else {
            self.direction = if val > 0.0 { 1 } else { -1 };
            self.speed_mms = val.abs();
        }
    }
}

/// Catmull-Rom curve through the values `z`, `up` samples per interval, the end
/// values repeated beyond the ends: `(n - 1) * up + 1` samples, every `up`-th one
/// equal to a value of `z`. A zone sees the mean over its field, and a smooth curve
/// keeps its shape when the load moves by a fraction of a zone. Fewer than two
/// values are returned unchanged.
pub fn upsample(z: &[f64], up: usize) -> Vec<f64> {
    let n = z.len();
    if n < 2 {
        return z.to_vec();
    }
    let count = (n - 1) * up + 1;
    let step = (n - 1) as f64 / (count - 1) as f64;
    let at = |k: isize| z[k.clamp(0, n as isize - 1) as usize];
    (0..count)
        .map(|j| {
            let fine = if j == count - 1 {
                (n - 1) as f64
            } else {
                j as f64 * step
            };
            let i = (fine as usize).min(n - 2);
            let t = fine - i as f64;
            let i = i as isize;
            let (p0, p1, p2, p3) = (at(i - 1), at(i), at(i + 1), at(i + 2));
            0.5 * (2.0 * p1
                + (p2 - p0) * t
                + (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * t * t
                + (3.0 * p1 - p0 - 3.0 * p2 + p3) * (t * t * t))
        })
        .collect()
}

/// The profiles of a res x res frame (row-major, NaN read as 0): along the belt
/// (the mean of each row) and across it (the mean of each column), each upsampled
/// [`BeltMotion::UP`] times.
pub fn profiles(zones: &[f64], res: usize) -> (Vec<f64>, Vec<f64>) {
    let z = |r: usize, c: usize| nan_to_num(zones[r * res + c]);
    let along: Vec<f64> = (0..res)
        .map(|r| (0..res).map(|c| z(r, c)).sum::<f64>() / res as f64)
        .collect();
    let across: Vec<f64> = (0..res)
        .map(|c| (0..res).map(|r| z(r, c)).sum::<f64>() / res as f64)
        .collect();
    (
        upsample(&along, BeltMotion::UP),
        upsample(&across, BeltMotion::UP),
    )
}

/// The shift in samples (positive = the pattern moved to higher indices) that best
/// maps `p0` onto `p1`, and its normalised correlation clipped to 0..1. The shift is
/// NaN when nothing reliable matches: a profile flatter than `min_std`, a weak or
/// ambiguous peak, or a profile that matches itself at every shift (a ramp).
///
/// The correlation of the complete mean-removed profiles (zero padded) finds the
/// peak, so a match on a small overlapping piece cannot score like a full one; the
/// exact shift is then read near that peak from the correlation over the overlap
/// alone, with a parabola through the three best points.
pub fn shift_1d(p0: &[f64], p1: &[f64], max_shift: i64, min_std: f64) -> (f64, f64) {
    let n = p0.len();
    let max_shift = max_shift.min(n as i64 - BeltMotion::MIN_OVERLAP as i64);
    let (m0, m1) = (mean(p0), mean(p1));
    let (sd0, sd1) = (std(p0), std(p1));
    let floor = min_std.max(1e-9);
    if max_shift < 0 || sd0 <= floor || sd1 <= floor {
        return (f64::NAN, 0.0);
    }
    let prefix = |p: &[f64], f: fn(f64) -> f64| {
        let mut acc = vec![0.0; n + 1];
        for (i, &v) in p.iter().enumerate() {
            acc[i + 1] = acc[i] + f(v);
        }
        acc
    };
    let (c0, q0) = (prefix(p0, |v| v), prefix(p0, |v| v * v));
    let (c1, q1) = (prefix(p1, |v| v), prefix(p1, |v| v * v));
    let size = (2 * max_shift + 1) as usize;
    let mut shifts = Vec::with_capacity(size);
    let mut whole = Vec::with_capacity(size);
    let mut part = Vec::with_capacity(size);
    let mut ok = Vec::with_capacity(size);
    for s in -max_shift..=max_shift {
        let m = n - s.unsigned_abs() as usize;
        let a0 = (-s).max(0) as usize;
        let b0 = s.max(0) as usize;
        let dot: f64 = (0..m).map(|i| p1[b0 + i] * p0[a0 + i]).sum();
        let sa = c0[a0 + m] - c0[a0];
        let qa = q0[a0 + m] - q0[a0];
        let sb = c1[b0 + m] - c1[b0];
        let qb = q1[b0 + m] - q1[b0];
        let mf = m as f64;
        whole.push((dot - m1 * sa - m0 * sb + mf * m0 * m1) / (n as f64 * sd0 * sd1));
        let sda = (qa / mf - (sa / mf).powi(2)).max(0.0).sqrt();
        let sdb = (qb / mf - (sb / mf).powi(2)).max(0.0).sqrt();
        let valid = sda > 1e-9 && sdb > 1e-9;
        ok.push(valid);
        part.push(if valid {
            (dot - sa * sb / mf) / (mf * sda * sdb)
        } else {
            -2.0
        });
        shifts.push(s);
    }
    let up = BeltMotion::UP;
    let k = argmax(&whole);
    let best = whole[k];
    let below = if k >= up { whole[k - up] } else { -1.0 };
    let above = if k + up < size { whole[k + up] } else { -1.0 };
    let far = below.max(above);
    if best < BeltMotion::MIN_CORR
        || best - median(&whole) < BeltMotion::MIN_PROM
        || best - far < BeltMotion::MIN_PEAK
    {
        return (f64::NAN, best.clamp(0.0, 1.0));
    }
    let valid: Vec<f64> = part
        .iter()
        .zip(&ok)
        .filter(|(_, v)| **v)
        .map(|(p, _)| *p)
        .collect();
    if !ok[k] || part[k] - median(&valid) < BeltMotion::MIN_PROM {
        return (f64::NAN, best.min(1.0));
    }
    let lo = k.saturating_sub(BeltMotion::NEIGH);
    let hi = (k + BeltMotion::NEIGH).min(size - 1);
    let k = lo + argmax(&part[lo..=hi]);
    let mut shift = shifts[k] as f64;
    if 0 < k && k < size - 1 && part[k - 1] > -2.0 && part[k + 1] > -2.0 {
        let d = part[k - 1] - 2.0 * part[k] + part[k + 1];
        if d < 0.0 {
            shift += (0.5 * (part[k - 1] - part[k + 1]) / d).clamp(-0.5, 0.5);
        }
    }
    (shift, best.min(1.0))
}

/// NaN as 0, infinities as the largest finite values.
fn nan_to_num(v: f64) -> f64 {
    if v.is_nan() {
        0.0
    } else if v.is_infinite() {
        if v > 0.0 { f64::MAX } else { f64::MIN }
    } else {
        v
    }
}

fn mean(v: &[f64]) -> f64 {
    v.iter().sum::<f64>() / v.len() as f64
}

/// Population standard deviation.
fn std(v: &[f64]) -> f64 {
    let m = mean(v);
    (v.iter().map(|x| (x - m) * (x - m)).sum::<f64>() / v.len() as f64).sqrt()
}

/// The middle value; the mean of the two middle values for an even count.
fn median(v: &[f64]) -> f64 {
    let mut s = v.to_vec();
    s.sort_by(f64::total_cmp);
    let h = s.len() / 2;
    if s.len() % 2 == 1 {
        s[h]
    } else {
        (s[h - 1] + s[h]) / 2.0
    }
}

/// Index of the first largest value.
fn argmax(v: &[f64]) -> usize {
    let mut k = 0;
    for (i, &x) in v.iter().enumerate() {
        if x > v[k] {
            k = i;
        }
    }
    k
}
