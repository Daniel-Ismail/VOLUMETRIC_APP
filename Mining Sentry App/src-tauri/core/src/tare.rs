//! Tare: the distance from each sensor to the empty belt, zone by zone.
//!
//! Without a tare every zone measures its height from the belt height. A tare
//! test averages the distances of a running empty belt for a while; from then on
//! a zone's height is its tare distance minus the distance it reads. Single zones
//! can also be typed in or set back to "not set", and every change can be undone.
//!
//! The tare is kept per resolution (8x8 and 4x4 frames have their own matrices,
//! nothing is converted between them). [`Tare`] shows the matrices of one
//! resolution, the active one, and carries the others and the undo history along.
//!
//! All frames handed to this module are in view order (see
//! [`crate::filter::orient`]); distances are in mm.

use std::collections::BTreeMap;
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::{Map, Value};

/// Smallest distance a zone's tare can be set to (mm).
pub const ZONE_MIN_MM: f32 = 10.0;
/// Largest distance a zone's tare can be set to (mm).
pub const ZONE_MAX_MM: f32 = 10000.0;
/// A sensor needs at least this many frames in a tare test to get a tare.
pub const MIN_FRAMES: usize = 3;
/// Readings this far from a zone's median (mm) are always kept in a tare test,
/// however steady the zone is.
const TRIM_FLOOR_MM: f64 = 10.0;
/// Scales the median absolute deviation to a standard deviation.
const MAD_TO_SIGMA: f64 = 1.4826;

/// Matrices of one resolution: per sensor `res * res` distances (NaN = zone not
/// set), or `None` for a sensor without a matrix.
type Matrices = Vec<Option<Vec<f32>>>;

/// Everything an undo brings back: the matrices of every resolution and their notes.
#[derive(Debug, Clone)]
struct Snapshot {
    tare: BTreeMap<usize, Matrices>,
    meta: BTreeMap<usize, Map<String, Value>>,
}

/// The tare of all sensors, seen at one resolution.
///
/// `zones` are the matrices of resolution `res`. A resolution counts as tared
/// when at least one sensor has a matrix; the tare off switch is the caller's:
/// hand [`Tare::heights`] a tare without matrices when it is off.
///
/// Equality compares the matrices of every resolution (NaN equal to NaN) and
/// their notes, not the undo history.
#[derive(Debug, Clone)]
pub struct Tare {
    /// The active resolution: frames of `res` x `res` zones use `zones`. Switch
    /// resolutions with [`Tare::for_resolution`] rather than writing this field:
    /// writing it relabels the matrices, and [`Tare::to_json`] would then drop them.
    pub res: usize,
    /// Per sensor (from 0, sensor 0 is S1), the active resolution's matrix,
    /// row-major, in mm.
    pub zones: Vec<Option<Vec<f32>>>,
    /// The matrices of the other resolutions.
    others: BTreeMap<usize, Matrices>,
    /// Per resolution: when and how the tare was taken (saved with it, never used).
    meta: BTreeMap<usize, Map<String, Value>>,
    undo: Vec<Snapshot>,
}

impl PartialEq for Tare {
    fn eq(&self, other: &Tare) -> bool {
        fn same(a: &Matrices, b: &Matrices) -> bool {
            a.len() == b.len()
                && a.iter().zip(b).all(|(x, y)| match (x, y) {
                    (None, None) => true,
                    (Some(x), Some(y)) => {
                        x.len() == y.len()
                            && x.iter()
                                .zip(y)
                                .all(|(p, q)| p == q || (p.is_nan() && q.is_nan()))
                    }
                    _ => false,
                })
        }
        let (a, b) = (self.all(), other.all());
        self.res == other.res
            && same(&self.zones, &other.zones)
            && a.len() == b.len()
            && a.iter()
                .zip(&b)
                .all(|((ra, ma), (rb, mb))| ra == rb && same(ma, mb))
            && self.meta == other.meta
    }
}

impl Tare {
    /// No tare for `n` sensors; `res` is the active resolution.
    pub fn new(n: usize, res: usize) -> Tare {
        Tare {
            res,
            zones: vec![None; n],
            others: BTreeMap::new(),
            meta: BTreeMap::new(),
            undo: Vec::new(),
        }
    }

    /// Number of sensors.
    fn n(&self) -> usize {
        self.zones.len()
    }

    /// The matrices of every tared resolution, the active one included.
    fn all(&self) -> BTreeMap<usize, Matrices> {
        let mut all = self.others.clone();
        if self.zones.iter().any(Option::is_some) {
            all.insert(self.res, self.zones.clone());
        }
        all
    }

    /// Replaces the matrices of every resolution.
    fn set_all(&mut self, mut all: BTreeMap<usize, Matrices>) {
        let n = self.n();
        self.zones = all.remove(&self.res).unwrap_or_else(|| vec![None; n]);
        self.others = all;
    }

    fn snapshot(&mut self) {
        let snap = Snapshot {
            tare: self.all(),
            meta: self.meta.clone(),
        };
        self.undo.push(snap);
    }

    /// Zone heights (mm) of one frame of `sensor` (from 0; see
    /// [`crate::parser::Frame::index`]), before the outlier filter:
    /// the empty-belt distance minus the distance read, 0 where the reading is not
    /// above 0, and kept within 0 and the belt height.
    ///
    /// The empty-belt distance is the zone's tare where it is set (finite), else
    /// the belt height. Frames that are not of the active resolution and sensors
    /// without a matrix use the belt height everywhere. NaN and infinite distances
    /// give 0. A belt height that is not a positive number gives all zeros. The
    /// result has the frame's length.
    pub fn heights(&self, sensor: usize, frame: &[f32], belt_height_mm: f64) -> Vec<f32> {
        let belt = belt_height_mm;
        if belt.is_nan() || belt <= 0.0 {
            return vec![0.0; frame.len()];
        }
        let tare = match self.zones.get(sensor) {
            Some(Some(m)) if frame.len() == self.res * self.res && m.len() == frame.len() => {
                Some(m)
            }
            _ => None,
        };
        frame
            .iter()
            .enumerate()
            .map(|(z, &d)| {
                let d = d as f64;
                if d.is_nan() || d <= 0.0 {
                    return 0.0;
                }
                let base = match tare.map(|m| m[z] as f64) {
                    Some(t) if t.is_finite() => t,
                    _ => belt,
                };
                let h = base - d;
                // Written out so that NaN (inf - inf) ends up as 0, not as NaN.
                if h > belt {
                    belt as f32
                } else if h > 0.0 {
                    h as f32
                } else {
                    0.0
                }
            })
            .collect()
    }

    /// Sets one zone (`zone` = row * res + column) of the active resolution to
    /// `mm`, or back to "not set" with `None` (the zone then uses the belt height).
    ///
    /// A distance outside [`ZONE_MIN_MM`]..[`ZONE_MAX_MM`] (or NaN), a sensor or
    /// zone out of range, and an edit that changes nothing are ignored. Otherwise
    /// the change can be undone; the matrices are created (all zones not set)
    /// when the resolution has none.
    pub fn edit(&mut self, sensor: usize, zone: usize, mm: Option<f32>) {
        let rr = self.res * self.res;
        if sensor >= self.n() || zone >= rr {
            return;
        }
        let cur = match &self.zones[sensor] {
            Some(m) => m.get(zone).copied().unwrap_or(f32::NAN),
            None => f32::NAN,
        };
        let v = match mm {
            None if !cur.is_finite() => return,
            None => f32::NAN,
            Some(v) if !(ZONE_MIN_MM..=ZONE_MAX_MM).contains(&v) => return,
            Some(v) if v == cur => return,
            Some(v) => v,
        };
        self.snapshot();
        let when = Value::String(now_text());
        if self.zones.iter().all(Option::is_none) {
            self.zones = vec![Some(vec![f32::NAN; rr]); self.n()];
            let mut m = Map::new();
            m.insert("when".into(), when.clone());
            m.insert("source".into(), "typed".into());
            self.meta.insert(self.res, m);
        }
        let m = self.zones[sensor].get_or_insert_with(Vec::new);
        m.resize(rr, f32::NAN);
        m[zone] = v;
        self.meta
            .entry(self.res)
            .or_default()
            .insert("edited".into(), when);
    }

    /// Brings back the tare (every resolution) as it was before the last change.
    /// False when there is nothing to undo.
    pub fn undo(&mut self) -> bool {
        match self.undo.pop() {
            Some(snap) => {
                self.set_all(snap.tare);
                self.meta = snap.meta;
                true
            }
            None => false,
        }
    }

    /// Removes the active resolution's tare (undo brings it back). Nothing
    /// happens when it has none.
    pub fn clear(&mut self) {
        if self.zones.iter().all(Option::is_none) {
            return;
        }
        self.snapshot();
        self.zones = vec![None; self.n()];
        self.meta.remove(&self.res);
    }

    /// Takes over every resolution that `value`, the `"tare"` entry of a settings file, holds
    /// for this number of sensors (read as [`Tare::from_json`] reads it) and returns these
    /// resolutions; the others keep their matrices. The change can be undone.
    pub fn take(&mut self, value: &Value) -> Vec<usize> {
        let mut read = Tare::from_json(value, self.n(), self.res);
        let found = read.all();
        let taken: Vec<usize> = found.keys().copied().collect();
        let mut next = self.clone();
        let mut all = next.all();
        all.extend(found);
        next.set_all(all);
        next.meta.append(&mut read.meta);
        if next != *self {
            next.undo.push(Snapshot {
                tare: self.all(),
                meta: self.meta.clone(),
            });
            *self = next;
        }
        taken
    }

    /// The same tare with `res` as the active resolution. The values are not
    /// converted: a resolution that was never tared has no matrices.
    pub fn for_resolution(&self, res: usize) -> Tare {
        let mut t = self.clone();
        let all = t.all();
        t.res = res;
        t.set_all(all);
        t
    }

    /// The `"tare"` entry of the settings file: per resolution (key "8", "4") its
    /// notes and `"dist"`, a list of `res` x `res` matrices per sensor in mm with
    /// two decimals, `null` for a zone that is not set.
    pub fn to_json(&self) -> Value {
        let mut out = Map::new();
        for (res, mats) in self.all() {
            let mut entry = self.meta.get(&res).cloned().unwrap_or_default();
            let dist: Vec<Value> = mats
                .iter()
                .map(|m| {
                    let m = m.as_ref().filter(|m| m.len() == res * res);
                    let rows: Vec<Value> = (0..res)
                        .map(|r| {
                            let row: Vec<Value> = (0..res)
                                .map(|c| match m.map(|m| m[r * res + c]) {
                                    Some(v) if v.is_finite() => round2(v as f64).into(),
                                    _ => Value::Null,
                                })
                                .collect();
                            Value::Array(row)
                        })
                        .collect();
                    Value::Array(rows)
                })
                .collect();
            entry.insert("dist".into(), Value::Array(dist));
            out.insert(res.to_string(), Value::Object(entry));
        }
        Value::Object(out)
    }

    /// Reads the `"tare"` entry of the settings file for `n` sensors, with `res`
    /// active. An entry is kept when its key is a whole number and its `"dist"`
    /// holds exactly `n` matrices of `res` x `res` numbers or `null`s (not set);
    /// its other keys are kept as its notes. Anything else, and a value that is
    /// not an object, is skipped.
    pub fn from_json(value: &Value, n: usize, res: usize) -> Tare {
        let mut t = Tare::new(n, res);
        let Some(map) = value.as_object() else {
            return t;
        };
        let mut all = BTreeMap::new();
        for (key, entry) in map {
            let Ok(r) = key.trim().parse::<usize>() else {
                continue;
            };
            let Some(entry) = entry.as_object() else {
                continue;
            };
            let Some(mats) = entry.get("dist").and_then(|d| read_dist(d, n, r)) else {
                continue;
            };
            let meta: Map<String, Value> = entry
                .iter()
                .filter(|(k, _)| k.as_str() != "dist")
                .map(|(k, v)| (k.clone(), v.clone()))
                .collect();
            all.insert(r, mats);
            t.meta.insert(r, meta);
        }
        t.set_all(all);
        t
    }
}

/// A test time that is not a positive number: the test is over at once.
fn no_time(target: f64) -> bool {
    target.is_nan() || target <= 0.0
}

/// `n` matrices of `res` x `res` numbers or nulls, or `None` when the shape or a
/// value is wrong.
fn read_dist(dist: &Value, n: usize, res: usize) -> Option<Matrices> {
    let mats = dist.as_array()?;
    if res == 0 || mats.len() != n {
        return None;
    }
    let mut out = Vec::with_capacity(n);
    for m in mats {
        let rows = m.as_array()?;
        if rows.len() != res {
            return None;
        }
        let mut zones = Vec::with_capacity(res * res);
        for row in rows {
            let row = row.as_array()?;
            if row.len() != res {
                return None;
            }
            for v in row {
                zones.push(match v {
                    Value::Null => f32::NAN,
                    v => v.as_f64()? as f32,
                });
            }
        }
        out.push(Some(zones));
    }
    Some(out)
}

/// What a tare test collected from one sensor at one resolution, for the tare log.
#[derive(Debug, Clone, PartialEq)]
pub struct SensorSummary {
    /// Zones each side of the frames.
    pub res: usize,
    /// The sensor, from 0.
    pub sensor: usize,
    /// Frames collected; fewer than [`MIN_FRAMES`] give no tare.
    pub frames: usize,
    /// Valid readings left out as further than 3 sigma from their zone's median.
    pub dropped: usize,
    /// Mean of the zones' tare distances (mm); None when no zone has one.
    pub mean_mm: Option<f64>,
    /// Mean of the zones' standard deviations (mm); None when no zone has one.
    pub sigma_mm: Option<f64>,
    /// Zones without a valid reading, which stay unset.
    pub unset: usize,
}

/// How long a tare test runs.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum TestMode {
    /// This many seconds.
    Seconds(f64),
    /// Until every sensor that sends frames has sent this many.
    Frames(u32),
}

/// A running tare test: collects the frames of an empty belt.
#[derive(Debug, Clone)]
pub struct TareTest {
    t0: f64,
    mode: TestMode,
    n: usize,
    /// Per resolution, per sensor: the frames collected.
    samples: BTreeMap<usize, Vec<Vec<Vec<f64>>>>,
    /// Resolution of the most recent frame.
    last_res: Option<usize>,
}

impl TareTest {
    /// Starts a tare test for `n` sensors at time `now` (s).
    pub fn start(mode: TestMode, n: usize, now: f64) -> TareTest {
        TareTest {
            t0: now,
            mode,
            n,
            samples: BTreeMap::new(),
            last_res: None,
        }
    }

    /// Adds one frame of `sensor` (from 0). Frames of any square size are kept per
    /// resolution; an empty frame, one that is not square and a sensor out of
    /// range are skipped. Readings not above 0, NaN and infinite ones are invalid.
    /// `now` is not needed: every frame fed belongs to the test.
    pub fn feed(&mut self, sensor: usize, frame: &[f32], _now: f64) {
        let res = frame.len().isqrt();
        if sensor >= self.n || res == 0 || res * res != frame.len() {
            return;
        }
        let n = self.n;
        let lists = self
            .samples
            .entry(res)
            .or_insert_with(|| vec![Vec::new(); n]);
        lists[sensor].push(frame.iter().map(|&v| v as f64).collect());
        self.last_res = Some(res);
    }

    /// Frames of the slowest sensor that sends frames of the most recent
    /// resolution (0 before the first frame).
    fn slowest(&self) -> usize {
        self.last_res
            .and_then(|r| self.samples.get(&r))
            .and_then(|lists| lists.iter().map(Vec::len).filter(|&k| k > 0).min())
            .unwrap_or(0)
    }

    /// Frames of the slowest sensor that sends frames of the most recent resolution.
    pub fn frames_done(&self) -> usize {
        self.slowest()
    }

    /// Per sensor and zone (n x res x res), the mean of the valid readings collected so
    /// far at `res`, NaN where there is none; None before a frame of that size.
    pub fn running_means(&self, res: usize) -> Option<Vec<f32>> {
        let lists = self.samples.get(&res)?;
        let rr = res * res;
        let mut out = vec![f32::NAN; self.n * rr];
        for (s, frames) in lists.iter().enumerate() {
            for z in 0..rr {
                let (sum, count) = frames
                    .iter()
                    .map(|f| f[z])
                    .filter(|v| *v > 0.0 && v.is_finite())
                    .fold((0.0, 0usize), |(a, k), v| (a + v, k + 1));
                if count > 0 {
                    out[s * rr + z] = (sum / count as f64) as f32;
                }
            }
        }
        Some(out)
    }

    /// Per resolution that [`TareTest::finish`] would use (ascending) and per sensor: the
    /// frames collected and, for a sensor with enough of them, what its tare would be.
    pub fn summary(&self) -> Vec<SensorSummary> {
        let mut out = Vec::new();
        for (&res, lists) in &self.samples {
            if !lists.iter().any(|x| x.len() >= MIN_FRAMES) {
                continue;
            }
            for (s, frames) in lists.iter().enumerate() {
                let mut row = SensorSummary {
                    res,
                    sensor: s,
                    frames: frames.len(),
                    dropped: 0,
                    mean_mm: None,
                    sigma_mm: None,
                    unset: 0,
                };
                if frames.len() >= MIN_FRAMES {
                    let t = trimmed_mean(frames, res * res);
                    let set: Vec<f64> = t.mean.iter().copied().filter(|v| v.is_finite()).collect();
                    row.dropped = t.dropped;
                    row.unset = t.mean.len() - set.len();
                    row.mean_mm =
                        (!set.is_empty()).then(|| set.iter().sum::<f64>() / set.len() as f64);
                    row.sigma_mm = t.sd;
                }
                out.push(row);
            }
        }
        out
    }

    /// How far the test is, 0 to 1. A time or frame count that is not a positive
    /// number counts as reached; a clock that is NaN or earlier than the start
    /// gives 0.
    pub fn progress(&self, now: f64) -> f32 {
        let p = match self.mode {
            TestMode::Seconds(target) if no_time(target) => 1.0,
            TestMode::Seconds(target) => (now - self.t0) / target,
            TestMode::Frames(target) => self.slowest() as f64 / target.max(1) as f64,
        };
        if p >= 1.0 {
            1.0
        } else if p > 0.0 {
            p as f32
        } else {
            0.0
        }
    }

    /// The test has run its time, or every sensor sending frames has sent its frames.
    pub fn done(&self, now: f64) -> bool {
        match self.mode {
            TestMode::Seconds(target) => no_time(target) || now - self.t0 >= target,
            TestMode::Frames(target) => {
                let k = self.slowest();
                k > 0 && k >= target.max(1) as usize
            }
        }
    }

    /// The tare after this test, starting from `current`.
    ///
    /// Every zone of every sensor with at least [`MIN_FRAMES`] frames, in every
    /// resolution seen, gets the mean of its valid readings; readings further
    /// than 3 sigma (at least 10 mm) from the zone's median are left out first,
    /// so a dust spike or a ghost does not move the tare. A zone without valid
    /// readings is not set. A sensor with too few frames keeps its old matrix,
    /// and when no sensor has enough frames nothing changes at all. The change
    /// can be undone; the notes record the time, the frames per sensor and each
    /// sensor's mean sigma (mm, two decimals, `null` when unknown).
    pub fn finish(self, current: &Tare) -> Tare {
        let mut out = current.clone();
        let enough = |lists: &Vec<Vec<Vec<f64>>>| lists.iter().any(|x| x.len() >= MIN_FRAMES);
        if !self.samples.values().any(enough) {
            return out;
        }
        out.snapshot();
        let when = Value::String(now_text());
        let mut all = out.all();
        let n_out = out.n();
        for (&res, lists) in &self.samples {
            if !enough(lists) {
                continue;
            }
            let rr = res * res;
            let mut new: Matrices = match all.remove(&res) {
                Some(old) => old,
                None => vec![None; n_out],
            };
            let mut sigma = vec![Value::Null; self.n];
            for (s, frames) in lists.iter().enumerate() {
                if frames.len() < MIN_FRAMES || s >= n_out {
                    continue;
                }
                let t = trimmed_mean(frames, rr);
                if let Some(sd) = t.sd {
                    sigma[s] = round2(sd).into();
                }
                new[s] = Some(t.mean.iter().map(|&v| v as f32).collect());
            }
            for m in new.iter_mut() {
                if m.is_none() {
                    *m = Some(vec![f32::NAN; rr]);
                }
            }
            all.insert(res, new);
            let mut meta = Map::new();
            meta.insert("when".into(), when.clone());
            meta.insert("source".into(), "tare test".into());
            let frames: Vec<Value> = lists.iter().map(|x| x.len().into()).collect();
            meta.insert("frames".into(), Value::Array(frames));
            meta.insert("sigma".into(), Value::Array(sigma));
            out.meta.insert(res, meta);
        }
        out.set_all(all);
        out
    }

    /// Ends the test without changing the tare.
    pub fn cancel(self) {}
}

/// One sensor's frames after the 3 sigma trim.
struct Trimmed {
    /// Per zone, the mean of the kept readings (NaN without any).
    mean: Vec<f64>,
    /// The mean over the zones of each zone's standard deviation of the kept readings,
    /// `None` when no zone has any.
    sd: Option<f64>,
    /// Valid readings left out.
    dropped: usize,
}

/// The mean of one sensor's frames per zone after the 3 sigma trim.
fn trimmed_mean(frames: &[Vec<f64>], rr: usize) -> Trimmed {
    let mut mean = vec![f64::NAN; rr];
    let (mut sd_sum, mut sd_count) = (0.0, 0usize);
    let mut dropped = 0;
    let mut column = Vec::with_capacity(frames.len());
    let mut dev = Vec::with_capacity(frames.len());
    for (z, out) in mean.iter_mut().enumerate() {
        column.clear();
        column.extend(
            frames
                .iter()
                .map(|f| f[z])
                .filter(|v| *v > 0.0 && v.is_finite()),
        );
        let Some(med) = median(&mut column.clone()) else {
            continue;
        };
        dev.clear();
        dev.extend(column.iter().map(|v| (v - med).abs()));
        let mad = median(&mut dev.clone()).unwrap_or(f64::NAN) * MAD_TO_SIGMA;
        let limit = (3.0 * mad).max(TRIM_FLOOR_MM);
        let kept: Vec<f64> = column
            .iter()
            .zip(&dev)
            .filter(|(_, d)| **d <= limit)
            .map(|(v, _)| *v)
            .collect();
        dropped += column.len() - kept.len();
        if kept.is_empty() {
            continue;
        }
        let m = kept.iter().sum::<f64>() / kept.len() as f64;
        let var = kept.iter().map(|v| (v - m) * (v - m)).sum::<f64>() / kept.len() as f64;
        *out = m;
        sd_sum += var.sqrt();
        sd_count += 1;
    }
    let sd = (sd_count > 0).then_some(sd_sum / sd_count as f64);
    Trimmed { mean, sd, dropped }
}

/// Median of finite values, the mean of the two middle ones for an even count.
fn median(values: &mut [f64]) -> Option<f64> {
    if values.is_empty() {
        return None;
    }
    values.sort_by(f64::total_cmp);
    let k = values.len() / 2;
    Some(if values.len() % 2 == 1 {
        values[k]
    } else {
        (values[k - 1] + values[k]) / 2.0
    })
}

/// `x` rounded to two decimals, a tie going to the even digit as the decimal
/// expansion of the binary value decides (the same as Python's `round(x, 2)`).
fn round2(x: f64) -> f64 {
    format!("{x:.2}").parse().unwrap_or(x)
}

/// The current time as "YYYY-MM-DD HH:MM:SS" (UTC).
fn now_text() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let (days, rest) = ((secs / 86_400) as i64, secs % 86_400);
    // Days since 1970-01-01 to a civil date (proleptic Gregorian calendar).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!(
        "{year:04}-{month:02}-{day:02} {:02}:{:02}:{:02}",
        rest / 3600,
        rest % 3600 / 60,
        rest % 60
    )
}
