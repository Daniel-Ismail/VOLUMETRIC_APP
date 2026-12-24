//! Outlier filter of the zone heights, the fill of removed zones and the
//! blocked-zone (dirty window) warning.
//!
//! Every frame of every sensor goes through [`ZoneFilter::apply`] once. Two kinds
//! of zone are outliers:
//!
//! * TOO HIGH: taller than MAX HEIGHT, which is not possible on this belt (dust or
//!   dirt on the window, cover-glass crosstalk, a ghost return);
//! * LONE: a piece of aggregate covers more than one zone, so a zone sticking up
//!   more than SPIKE mm above all 8 of its neighbours is a lone spike (airborne
//!   dust, a bad zone, multipath). It is removed until it has been seen CONFIRM
//!   frames in a row; after that it counts as a real object.
//!
//! Outliers are always counted in [`SpikeStats`], also while the filter is off.
//! With the filter on, a removed zone is filled as [`FillMode`] says. A zone that
//! has been removed for [`BLOCKED_S`] or longer without a break is reported as
//! blocked, and a quarter of one sensor's zones blocked means a dirty window.
//! Only sensors that are still sending count: a sensor without a frame for
//! [`STALE_S`] shows nothing blocked.
//!
//! Sensors are numbered from 0 here (sensor 0 is named S1), unlike
//! [`crate::parser::Frame::sensor`], which is the board's number from 1.

use std::collections::VecDeque;

/// Heights at or below this (mm) are empty belt; they are never lone spikes.
pub const DEADBAND_MM: f64 = 15.0;
/// A sensor without a frame for this long (s) is not sending: its blocked zones
/// are no longer reported.
pub const STALE_S: f64 = 1.5;
/// HOLD keeps a removed zone's last good reading at most this long (s).
pub const HOLD_S: f64 = 1.0;
/// A zone removed this long without a break (s) is blocked.
pub const BLOCKED_S: f64 = 10.0;
/// This share of one sensor's zones blocked means its window is dirty.
pub const DIRTY_FRAC: f64 = 0.25;
/// Largest fill square: this many zones each side.
pub const FILL_AROUND_MAX: u32 = 7;

/// Sets the zone heights below `deadband_mm` to 0 (empty belt); NaN stays NaN.
///
/// The last step of a frame's heights: after [`ZoneFilter::apply`], before
/// [`crate::geometry::Geometry::fuse`].
pub fn apply_deadband(heights: &mut [f32], deadband_mm: f32) {
    for h in heights.iter_mut().filter(|h| **h < deadband_mm) {
        *h = 0.0;
    }
}

/// The zone matrix as the board sends it (row-major, `res` x `res`) in the order
/// the view uses: rows and columns swapped first, then the columns mirrored
/// (`flip_x`), then the rows (`flip_y`). Values that are not `res` x `res` are
/// returned unchanged.
pub fn orient(values: &[f32], res: usize, swap: bool, flip_x: bool, flip_y: bool) -> Vec<f32> {
    if values.len() != res * res {
        return values.to_vec();
    }
    let mut out = Vec::with_capacity(values.len());
    for i in 0..res {
        for j in 0..res {
            let a = if flip_y { res - 1 - i } else { i };
            let b = if flip_x { res - 1 - j } else { j };
            out.push(if swap {
                values[b * res + a]
            } else {
                values[a * res + b]
            });
        }
    }
    out
}

/// The inverse of [`orient`]: view order back to the order the board sends.
pub fn unorient(values: &[f32], res: usize, swap: bool, flip_x: bool, flip_y: bool) -> Vec<f32> {
    if values.len() != res * res {
        return values.to_vec();
    }
    let mut out = Vec::with_capacity(values.len());
    for i in 0..res {
        for j in 0..res {
            let (a, b) = if swap { (j, i) } else { (i, j) };
            let a = if flip_y { res - 1 - a } else { a };
            let b = if flip_x { res - 1 - b } else { b };
            out.push(values[a * res + b]);
        }
    }
    out
}

/// What a removed zone shows instead.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FillMode {
    /// Its own last good reading for up to [`HOLD_S`], then [`FillMode::Avg`].
    Hold,
    /// The mean of the good zones in the square around it.
    Avg,
    /// 0 (empty belt).
    Zero,
}

impl FillMode {
    /// "hold", "avg" or "zero", in any letter case.
    pub fn parse(text: &str) -> Option<FillMode> {
        match text.trim().to_ascii_lowercase().as_str() {
            "hold" => Some(FillMode::Hold),
            "avg" => Some(FillMode::Avg),
            "zero" => Some(FillMode::Zero),
            _ => None,
        }
    }

    /// The label on the FILL button.
    pub fn name(self) -> &'static str {
        match self {
            FillMode::Hold => "HOLD",
            FillMode::Avg => "AVG",
            FillMode::Zero => "ZERO",
        }
    }
}

/// The filter controls of the bottom bar.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct FilterSettings {
    /// Remove and fill outliers; when off they are still found and counted.
    pub on: bool,
    /// Zones taller than this (mm) are impossible (85 % of the belt height by default).
    pub max_height_mm: f64,
    /// A zone this much (mm) above all its neighbours is a lone spike.
    pub spike_mm: f64,
    /// Frames in a row a lone spike must repeat to count as real.
    pub confirm: u32,
    pub fill: FillMode,
    /// Fill square: this many zones each side (1 = 3x3); used clamped to 1..=7.
    pub around: u32,
}

/// The outliers of one frame.
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct FilterStats {
    pub high: u32,
    pub lone: u32,
    /// Zones removed; 0 while the filter is off.
    pub removed: u32,
    /// Lone spikes that reached CONFIRM frames in a row with this frame (counted
    /// only when CONFIRM is above 1).
    pub confirmed: u32,
    /// The largest height (mm) above the highest neighbour over all lone zones of
    /// this frame, confirmed ones included; 0 when there is none. For display
    /// only; no reference covers it.
    pub excess_mm: f32,
}

/// One frame after the filter.
#[derive(Debug, Clone, PartialEq)]
pub struct FilterOutput {
    /// Zone heights (mm), removed zones filled.
    pub heights: Vec<f32>,
    /// Zones removed by the filter (none while it is off).
    pub removed: Vec<bool>,
    /// This sensor's blocked zones after the frame.
    pub blocked: Vec<bool>,
    /// Some sensor has at least [`DIRTY_FRAC`] of its zones blocked.
    pub dirty: bool,
    pub stats: FilterStats,
}

/// A zone removed for [`BLOCKED_S`] or longer without a break.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct BlockedZone {
    /// The sensor, from 0 (sensor 0 is S1).
    pub sensor: usize,
    pub row: usize,
    pub col: usize,
    /// Seconds since the zone was first removed.
    pub age: f64,
}

/// Running statistics of the outliers of all sensors, counted whether the filter
/// is on or off.
#[derive(Debug, Clone, PartialEq)]
pub struct SpikeStats {
    pub n: usize,
    pub res: usize,
    /// Per sensor: frames seen, zones seen, too-high zones, lone zones, lone
    /// spikes confirmed as real, zones removed.
    pub frames: Vec<u64>,
    pub zones: Vec<u64>,
    pub high: Vec<u64>,
    pub lone: Vec<u64>,
    pub confirmed: Vec<u64>,
    pub removed: Vec<u64>,
    /// Per sensor and zone (n x res x res): frames the zone was an outlier.
    pub zone_hits: Vec<u64>,
    /// Height above the highest neighbour of zones sticking up, in bins of [`SpikeStats::BIN_MM`].
    pub hist_excess: Vec<u64>,
    /// Measured heights above the deadband, in bins of [`SpikeStats::BIN_MM`].
    pub hist_height: Vec<u64>,
    /// (whole second, too-high zones, lone zones), oldest first.
    pub per_sec: VecDeque<(i64, u64, u64)>,
    /// Bumped on every frame added.
    pub version: u64,
    /// When the counting started (s, the steady clock of the frames): set by
    /// [`SpikeStats::reset_at`], 0 until then; [`SpikeStats::reset`] keeps it.
    pub since_t: f64,
}

impl SpikeStats {
    pub const BIN_MM: f64 = 20.0;
    /// 0 .. 1200 mm above the highest neighbour.
    pub const EXCESS_BINS: usize = 60;
    /// 0 .. 8000 mm measured height.
    pub const HEIGHT_BINS: usize = 400;
    /// Seconds of per-second history kept (plus a few spare).
    pub const HISTORY_S: usize = 120;
    /// Seconds the "right now" outlier rate is taken over.
    pub const RATE_WINDOW_S: f64 = 5.0;

    pub fn new(n: usize, res: usize) -> SpikeStats {
        let mut s = SpikeStats {
            n,
            res,
            frames: Vec::new(),
            zones: Vec::new(),
            high: Vec::new(),
            lone: Vec::new(),
            confirmed: Vec::new(),
            removed: Vec::new(),
            zone_hits: Vec::new(),
            hist_excess: Vec::new(),
            hist_height: Vec::new(),
            per_sec: VecDeque::new(),
            version: 0,
            since_t: 0.0,
        };
        s.reset(res);
        s
    }

    /// Clears everything; `res` 0 keeps the current resolution.
    pub fn reset(&mut self, res: usize) {
        if res > 0 {
            self.res = res;
        }
        let n = self.n;
        self.frames = vec![0; n];
        self.zones = vec![0; n];
        self.high = vec![0; n];
        self.lone = vec![0; n];
        self.confirmed = vec![0; n];
        self.removed = vec![0; n];
        self.zone_hits = vec![0; n * self.res * self.res];
        self.hist_excess = vec![0; Self::EXCESS_BINS];
        self.hist_height = vec![0; Self::HEIGHT_BINS];
        self.per_sec = VecDeque::with_capacity(Self::HISTORY_S + 5);
        self.version = 0;
    }

    /// Clears everything as [`SpikeStats::reset`] does and counts from `now` on.
    pub fn reset_at(&mut self, res: usize, now: f64) {
        self.reset(res);
        self.since_t = now;
    }

    /// Adds the too-high and lone zones of one frame that arrived at `now` to the
    /// bucket of its whole second (all sensors together). A second other than the
    /// last one starts a new bucket; the oldest is dropped beyond
    /// [`SpikeStats::HISTORY_S`] + 5 buckets.
    pub fn note_second(&mut self, now: f64, high: u32, lone: u32) {
        let sec = now.floor() as i64;
        let (high, lone) = (high as u64, lone as u64);
        match self.per_sec.back_mut() {
            Some(last) if last.0 == sec => {
                last.1 += high;
                last.2 += lone;
            }
            _ => {
                if self.per_sec.len() >= Self::HISTORY_S + 5 {
                    self.per_sec.pop_front();
                }
                self.per_sec.push_back((sec, high, lone));
            }
        }
    }

    /// Outlier zones a second at `now`: too-high and lone zones of every bucket whose
    /// whole second `t` has `now - t <= 5` s, divided by 5 s. The running second and
    /// the four before it count (five when `now` is a whole second).
    pub fn rate(&self, now: f64) -> f64 {
        let total: u64 = self
            .per_sec
            .iter()
            .filter(|&&(t, _, _)| now - t as f64 <= Self::RATE_WINDOW_S)
            .map(|&(_, high, lone)| high + lone)
            .sum();
        total as f64 / Self::RATE_WINDOW_S
    }

    /// Too-high and lone zones per second over the last [`SpikeStats::HISTORY_S`]
    /// seconds at `now`, oldest first: index 119 is the running second, seconds
    /// without a frame are 0.
    pub fn history(&self, now: f64) -> (Vec<f32>, Vec<f32>) {
        let n = Self::HISTORY_S as i64;
        let sec = now.floor() as i64;
        let mut high = vec![0.0f32; Self::HISTORY_S];
        let mut lone = vec![0.0f32; Self::HISTORY_S];
        for &(t, h, l) in &self.per_sec {
            let k = (n - 1).saturating_sub(sec.saturating_sub(t));
            if (0..n).contains(&k) {
                high[k as usize] = h as f32;
                lone[k as usize] = l as f32;
            }
        }
        (high, lone)
    }

    /// Zones examined since the last reset, all sensors.
    pub fn zones_checked(&self) -> u64 {
        self.zones.iter().sum()
    }

    /// Too-high and lone zones as a percentage of the zones checked; 0 before any
    /// zone was checked.
    pub fn share_pct(&self) -> f64 {
        let zones = self.zones_checked();
        if zones == 0 {
            return 0.0;
        }
        let outliers: u64 = self.high.iter().sum::<u64>() + self.lone.iter().sum::<u64>();
        100.0 * outliers as f64 / zones as f64
    }

    fn bin(value: f64, bins: usize) -> usize {
        // `as` saturates (and turns NaN into 0), so any value lands in a bin.
        ((value / Self::BIN_MM) as usize).min(bins - 1)
    }

    /// One frame of sensor `s` that arrived at `now`; `high` and `lone` hold one flag
    /// per zone. A frame of the wrong size or sensor is not counted anywhere, neither
    /// in the totals nor in the per-second buckets.
    #[allow(clippy::too_many_arguments)]
    fn add(
        &mut self,
        s: usize,
        high: &[bool],
        lone: &[bool],
        removed: u64,
        confirmed: u64,
        excess: &[f64],
        heights: &[f64],
        now: f64,
    ) {
        let rr = self.res * self.res;
        if s >= self.n || high.len() != rr || lone.len() != rr {
            return;
        }
        let nh = high.iter().filter(|&&b| b).count() as u64;
        let nl = lone.iter().filter(|&&b| b).count() as u64;
        self.frames[s] += 1;
        self.zones[s] += rr as u64;
        self.high[s] += nh;
        self.lone[s] += nl;
        self.confirmed[s] += confirmed;
        self.removed[s] += removed;
        if nh + nl > 0 {
            let hits = &mut self.zone_hits[s * rr..(s + 1) * rr];
            for (z, hit) in hits.iter_mut().enumerate() {
                if high[z] || lone[z] {
                    *hit += 1;
                }
            }
        }
        for &e in excess {
            self.hist_excess[Self::bin(e, Self::EXCESS_BINS)] += 1;
        }
        for &h in heights {
            self.hist_height[Self::bin(h, Self::HEIGHT_BINS)] += 1;
        }
        self.note_second(now, nh as u32, nl as u32);
        self.version += 1;
    }
}

/// The per-zone filter state of all sensors.
///
/// Bad input never panics:
/// * a `sensor` index at or above `n`, or `heights` that are not `res` x
///   `res`, are passed through unchanged with nothing flagged and nothing counted
///   (call [`ZoneFilter::reset`] when the resolution changes);
/// * NaN heights follow the float rules of the original: a NaN zone is never an
///   outlier, is no neighbour of any other zone, and stays NaN; +inf is too high
///   and is removed; -inf is never an outlier;
/// * a `now` earlier than before gives negative ages: no zone becomes blocked and
///   HOLD keeps holding until the clock has caught up.
#[derive(Debug, Clone)]
pub struct ZoneFilter {
    n: usize,
    res: usize,
    /// Per zone: frames in a row it has been a lone spike.
    spike_run: Vec<u32>,
    /// Per zone: when it started being removed, NaN while it is good.
    bad_since: Vec<f64>,
    /// Per zone: the last reading that was not removed.
    last_good: Vec<f32>,
    /// Per sensor: when its last frame arrived, NaN before the first one since
    /// the last reset.
    last_rx: Vec<f64>,
    /// Per sensor: its blocked zones, row-major.
    blocked: Vec<Vec<BlockedZone>>,
    stats: SpikeStats,
}

impl ZoneFilter {
    /// A filter for `n` sensors of `res` x `res` zones.
    pub fn new(n: usize, res: usize) -> ZoneFilter {
        let mut f = ZoneFilter {
            n,
            res,
            spike_run: Vec::new(),
            bad_since: Vec::new(),
            last_good: Vec::new(),
            last_rx: Vec::new(),
            blocked: Vec::new(),
            stats: SpikeStats::new(n, res),
        };
        f.reset(res);
        f
    }

    /// Forgets all zone state and the running statistics; `res` is the new resolution.
    /// The statistics keep their start time; [`ZoneFilter::reset_at`] sets it.
    pub fn reset(&mut self, res: usize) {
        self.reset_zones(res);
        self.stats.reset(res);
    }

    /// As [`ZoneFilter::reset`], with the statistics counting from `now` (the clock
    /// of the frames).
    pub fn reset_at(&mut self, res: usize, now: f64) {
        self.reset_zones(res);
        self.stats.reset_at(res, now);
    }

    /// Clears only the running statistics, counting from `now`; the zone state
    /// (spike runs, removal times, last good readings, blocked zones) is kept.
    pub fn reset_stats_at(&mut self, now: f64) {
        self.stats.reset_at(0, now);
    }

    /// Forgets the zone state (spike runs, removal times, last good readings, frame
    /// arrivals and blocked zones) but keeps the running statistics; `res` is the
    /// resolution of the new state.
    pub fn reset_zones(&mut self, res: usize) {
        self.res = res;
        let total = self.n * res * res;
        self.spike_run = vec![0; total];
        self.bad_since = vec![f64::NAN; total];
        self.last_good = vec![f32::NAN; total];
        self.last_rx = vec![f64::NAN; self.n];
        self.blocked = vec![Vec::new(); self.n];
    }

    /// The running statistics.
    pub fn stats(&self) -> &SpikeStats {
        &self.stats
    }

    /// Filters one frame of zone heights (mm, row-major in view order) of `sensor`
    /// (from 0) that arrived at `now` (seconds, any steady clock), then updates the
    /// blocked zones of every sensor as [`ZoneFilter::update_blocked`] does.
    pub fn apply(
        &mut self,
        sensor: usize,
        heights: &[f32],
        now: f64,
        s: &FilterSettings,
    ) -> FilterOutput {
        let r = self.res;
        let rr = r * r;
        if let Some(t) = self.last_rx.get_mut(sensor) {
            // Any frame shows the sensor is still sending, also one of the wrong size.
            *t = now;
        }
        if sensor >= self.n || heights.len() != rr || rr == 0 {
            return FilterOutput {
                heights: heights.to_vec(),
                removed: vec![false; heights.len()],
                blocked: vec![false; heights.len()],
                dirty: self.dirty(),
                stats: FilterStats::default(),
            };
        }
        let zs = sensor * rr..(sensor + 1) * rr;
        let mut hm: Vec<f64> = heights.iter().map(|&h| h as f64).collect();
        let Outliers {
            high,
            work,
            excess,
            lone,
        } = outliers(&hm, r, s);

        let run = &mut self.spike_run[zs.clone()];
        for (n, &l) in run.iter_mut().zip(&lone) {
            *n = if l { n.saturating_add(1) } else { 0 };
        }
        let bad: Vec<bool> = (0..rr)
            .map(|z| high[z] || (lone[z] && run[z] < s.confirm))
            .collect();
        let n_bad = bad.iter().filter(|&&b| b).count() as u32;
        let confirmed = if s.confirm > 1 {
            (0..rr).filter(|&z| lone[z] && run[z] == s.confirm).count() as u32
        } else {
            0
        };
        let removed_count = if s.on { n_bad } else { 0 };

        let stick: Vec<f64> = (0..rr)
            .filter(|&z| excess[z].is_finite() && excess[z] > 0.0 && work[z] > DEADBAND_MM)
            .map(|z| excess[z])
            .collect();
        let above: Vec<f64> = hm.iter().copied().filter(|&h| h > DEADBAND_MM).collect();
        self.stats.add(
            sensor,
            &high,
            &lone,
            removed_count as u64,
            confirmed as u64,
            &stick,
            &above,
            now,
        );
        let excess_mm = (0..rr)
            .filter(|&z| lone[z] && excess[z].is_finite())
            .map(|z| excess[z])
            .fold(0.0f64, f64::max) as f32;

        let since = &mut self.bad_since[zs.clone()];
        for (t, &b) in since.iter_mut().zip(&bad) {
            *t = if !b {
                f64::NAN
            } else if t.is_nan() {
                now
            } else {
                *t
            };
        }
        if s.on && n_bad > 0 {
            hm = fill(&hm, r, &bad, since, &self.last_good[zs.clone()], now, s);
        }
        for ((g, &h), &b) in self.last_good[zs].iter_mut().zip(&hm).zip(&bad) {
            if !b {
                *g = h as f32;
            }
        }

        self.update_blocked(now);

        let mut blocked = vec![false; rr];
        for z in &self.blocked[sensor] {
            blocked[z.row * r + z.col] = true;
        }
        FilterOutput {
            heights: hm.iter().map(|&h| h as f32).collect(),
            removed: if s.on { bad } else { vec![false; rr] },
            blocked,
            dirty: self.dirty(),
            stats: FilterStats {
                high: high.iter().filter(|&&b| b).count() as u32,
                lone: lone.iter().filter(|&&b| b).count() as u32,
                removed: removed_count,
                confirmed,
                excess_mm,
            },
        }
    }

    /// Filters a frame of `sensor` again without counting it, as a frozen picture is
    /// shown again after a filter or tare change: nothing is added to the statistics,
    /// no zone state changes, and the runs of lone spikes do not advance (a lone zone
    /// not seen before counts as seen once). There is no time, so HOLD fills as AVG
    /// does. Heights that are not `res` x `res`, and a sensor out of range, come back
    /// unchanged.
    pub fn apply_frozen(&mut self, sensor: usize, heights: &[f32], s: &FilterSettings) -> Vec<f32> {
        let r = self.res;
        let rr = r * r;
        if sensor >= self.n || heights.len() != rr || rr == 0 {
            return heights.to_vec();
        }
        let zs = sensor * rr..(sensor + 1) * rr;
        let hm: Vec<f64> = heights.iter().map(|&h| h as f64).collect();
        let Outliers { high, lone, .. } = outliers(&hm, r, s);
        let run = &self.spike_run[zs.clone()];
        let bad: Vec<bool> = (0..rr)
            .map(|z| high[z] || (lone[z] && run[z].max(1) < s.confirm))
            .collect();
        if !s.on || !bad.contains(&true) {
            return heights.to_vec();
        }
        let mut avg = *s;
        if avg.fill == FillMode::Hold {
            avg.fill = FillMode::Avg;
        }
        let out = fill(
            &hm,
            r,
            &bad,
            &self.bad_since[zs.clone()],
            &self.last_good[zs],
            f64::NAN,
            &avg,
        );
        out.iter().map(|&h| h as f32).collect()
    }

    /// Forgets how many frames in a row each zone has been a lone spike (after a change
    /// of the filter or the tare); the rest of the state and the statistics stay.
    pub fn clear_runs(&mut self) {
        self.spike_run.fill(0);
    }

    /// Re-evaluates the blocked zones of every sensor at `now`; call it about once
    /// a second, so that the blocked zones of a sensor that stopped sending drop
    /// out even when no other frame arrives. A sensor without a frame for
    /// [`STALE_S`] or longer, or none since the last reset, shows nothing blocked.
    pub fn update_blocked(&mut self, now: f64) {
        let r = self.res;
        let rr = r * r;
        for s in 0..self.n {
            let mut zones = Vec::new();
            // A sensor never seen (NaN) and a NaN clock are not fresh.
            let fresh = now - self.last_rx[s] < STALE_S;
            if fresh {
                for (z, &t) in self.bad_since[s * rr..(s + 1) * rr].iter().enumerate() {
                    let age = now - t;
                    if age >= BLOCKED_S {
                        zones.push(BlockedZone {
                            sensor: s,
                            row: z / r,
                            col: z % r,
                            age,
                        });
                    }
                }
            }
            self.blocked[s] = zones;
        }
    }

    /// Per sensor and zone (n x res x res): the zone was an outlier in its sensor's last
    /// frame (removed when the filter is on).
    pub fn outlier_zones(&self) -> Vec<bool> {
        self.bad_since.iter().map(|t| !t.is_nan()).collect()
    }

    /// Every blocked zone, by sensor, then row by row.
    pub fn blocked_zones(&self) -> Vec<BlockedZone> {
        self.blocked.iter().flatten().copied().collect()
    }

    /// How long (s) the longest-blocked zone of `sensor` has been removed at `now`, 0 when it
    /// has none.
    pub fn blocked_age(&self, sensor: usize, now: f64) -> f64 {
        let rr = self.res * self.res;
        self.blocked
            .get(sensor)
            .into_iter()
            .flatten()
            .map(|z| now - self.bad_since[sensor * rr + z.row * self.res + z.col])
            .fold(0.0, f64::max)
    }

    /// Some sensor has at least [`DIRTY_FRAC`] of its zones blocked (as
    /// [`FilterOutput::dirty`], also after [`ZoneFilter::update_blocked`]).
    pub fn dirty(&self) -> bool {
        self.dirty_for(&[])
    }

    /// As [`ZoneFilter::dirty`], without the sensors marked in `skip`. A list that does
    /// not hold one flag per sensor leaves none out.
    pub fn dirty_for(&self, skip: &[bool]) -> bool {
        let rr = (self.res * self.res) as f64;
        self.blocked_sensors(skip)
            .iter()
            .any(|z| z.len() as f64 >= DIRTY_FRAC * rr)
    }

    /// The blocked zones of each sensor that has some and is not marked in `skip` (a list
    /// that does not hold one flag per sensor marks none).
    fn blocked_sensors(&self, skip: &[bool]) -> Vec<&Vec<BlockedZone>> {
        let skipped = |s: usize| skip.len() == self.n && skip[s];
        self.blocked
            .iter()
            .enumerate()
            .filter(|&(s, z)| !z.is_empty() && !skipped(s))
            .map(|(_, z)| z)
            .collect()
    }

    /// The footer warning for the blocked zones, None when nothing is blocked.
    /// `n_names` are the sensor names ("S1", ...); a sensor without one is called
    /// S and its number.
    pub fn blocked_text(&self, n_names: &[&str]) -> Option<String> {
        self.blocked_text_for(n_names, &[])
    }

    /// As [`ZoneFilter::blocked_text`], without the sensors marked in `skip`. A list that
    /// does not hold one flag per sensor leaves none out.
    pub fn blocked_text_for(&self, n_names: &[&str], skip: &[bool]) -> Option<String> {
        let name = |s: usize| {
            n_names
                .get(s)
                .map(|n| n.to_string())
                .unwrap_or_else(|| format!("S{}", s + 1))
        };
        let rr = (self.res * self.res) as f64;
        match self.blocked_sensors(skip).as_slice() {
            [] => None,
            [zz] => {
                let s = zz[0].sensor;
                let longest = zz.iter().map(|z| z.age).fold(f64::NEG_INFINITY, f64::max);
                let dur = if longest >= 90.0 {
                    format!("{:.0} min", longest / 60.0)
                } else {
                    format!("{longest:.0} s")
                };
                if zz.len() as f64 >= DIRTY_FRAC * rr {
                    Some(format!(
                        "{} WINDOW DIRTY  ·  {} zones blocked {dur}",
                        name(s),
                        zz.len()
                    ))
                } else if zz.len() == 1 {
                    let z = zz[0];
                    Some(format!(
                        "{} R{} C{} blocked {dur}  ·  clean the window",
                        name(s),
                        z.row + 1,
                        z.col + 1
                    ))
                } else {
                    Some(format!(
                        "{} {} zones blocked {dur}  ·  clean the window",
                        name(s),
                        zz.len()
                    ))
                }
            }
            many => {
                let dirty: Vec<String> = many
                    .iter()
                    .filter(|zz| zz.len() as f64 >= DIRTY_FRAC * rr)
                    .map(|zz| name(zz[0].sensor))
                    .collect();
                let each: Vec<String> = many
                    .iter()
                    .map(|zz| format!("{} {}", name(zz[0].sensor), zz.len()))
                    .collect();
                let each = each.join("  ");
                Some(if dirty.is_empty() {
                    format!("blocked zones {each}  ·  clean the windows")
                } else {
                    format!("WINDOW DIRTY {}  ·  blocked zones {each}", dirty.join(" "))
                })
            }
        }
    }
}

/// The outliers of one sensor's heights `hm` (`r` x `r`).
struct Outliers {
    /// Taller than MAX HEIGHT.
    high: Vec<bool>,
    /// The heights with the too-high zones as NaN.
    work: Vec<f64>,
    /// Height above the highest valid neighbour, NaN without one.
    excess: Vec<f64>,
    /// More than SPIKE above every valid neighbour (and above the deadband).
    lone: Vec<bool>,
}

fn outliers(hm: &[f64], r: usize, s: &FilterSettings) -> Outliers {
    let rr = r * r;
    // Too high, then the height above the highest valid neighbour.
    let high: Vec<bool> = hm.iter().map(|&h| h > s.max_height_mm).collect();
    let work: Vec<f64> = hm
        .iter()
        .zip(&high)
        .map(|(&h, &hi)| if hi { f64::NAN } else { h })
        .collect();
    let mut excess = vec![f64::NAN; rr];
    let mut lone = vec![false; rr];
    for i in 0..r {
        for j in 0..r {
            let mut top = f64::NAN;
            for a in i.saturating_sub(1)..(i + 2).min(r) {
                for b in j.saturating_sub(1)..(j + 2).min(r) {
                    if (a, b) != (i, j) {
                        // NaN neighbours are skipped; NaN only when none is valid.
                        top = fmax(top, work[a * r + b]);
                    }
                }
            }
            let z = i * r + j;
            excess[z] = work[z] - top;
            // Not at or below SPIKE, as in the original: a NaN excess (no valid
            // neighbour) counts as lone, and so does every zone above the
            // deadband when SPIKE itself is NaN.
            lone[z] = work[z] > DEADBAND_MM
                && (excess[z] > s.spike_mm || excess[z].is_nan() || s.spike_mm.is_nan());
        }
    }
    Outliers {
        high,
        work,
        excess,
        lone,
    }
}

/// The larger of two values, ignoring a NaN one (NaN only when both are).
fn fmax(a: f64, b: f64) -> f64 {
    if a.is_nan() {
        b
    } else if b.is_nan() || a >= b {
        a
    } else {
        b
    }
}

/// The removed zones of one sensor's heights `hm` (`r` x `r`) filled as `s.fill` says.
fn fill(
    hm: &[f64],
    r: usize,
    bad: &[bool],
    since: &[f64],
    good: &[f32],
    now: f64,
    s: &FilterSettings,
) -> Vec<f64> {
    if s.fill == FillMode::Zero {
        return hm
            .iter()
            .zip(bad)
            .map(|(&h, &b)| if b { 0.0 } else { h })
            .collect();
    }
    let k = s.around.clamp(1, FILL_AROUND_MAX) as usize;
    let mut out = hm.to_vec();
    for z in (0..r * r).filter(|&z| bad[z]) {
        if s.fill == FillMode::Hold && !good[z].is_nan() && now - since[z] < HOLD_S {
            out[z] = good[z] as f64;
            continue;
        }
        let (i, j) = (z / r, z % r);
        let (mut sum, mut count) = (0.0, 0usize);
        for a in i.saturating_sub(k)..(i + k + 1).min(r) {
            for b in j.saturating_sub(k)..(j + k + 1).min(r) {
                let v = hm[a * r + b];
                // Removed zones never feed a fill.
                if !bad[a * r + b] && !v.is_nan() {
                    sum += v;
                    count += 1;
                }
            }
        }
        out[z] = if count > 0 { sum / count as f64 } else { 0.0 };
    }
    out
}
