//! The path of every frame from the serial reader to the figures on screen and in the
//! volume log, as one state machine.
//!
//! Frames arrive with [`Pipeline::push_frame`] and wait in a queue. Every tick
//! ([`Pipeline::tick`], 30 ms in the app) takes the whole queue, filters and smooths
//! each frame, takes the belt speed of the selected source and adds the flow to the
//! total. [`Pipeline::render`] (at most [`RENDER_FPS`] a second) fuses the smoothed
//! heights into one surface and computes the key figures and the flow from it, so the
//! flow added by a tick is the one of the render before it. [`Pipeline::slow`] runs
//! once a second for the blocked zones and the trend history.
//!
//! Time enters as arguments: `t` and `now` are seconds of a steady clock, `wall` the
//! local wall time. Sensors are numbered from 0 here, except in [`Frame::sensor`].

use std::collections::VecDeque;

use chrono::NaiveDateTime;

use crate::filter::{
    DEADBAND_MM, FilterSettings, STALE_S, ZoneFilter, apply_deadband, orient, unorient,
};
use crate::flow::{Integrator, MinuteRow, Speed, running};
use crate::geometry::{Geometry, sensor_combos};
use crate::kpis::{self, Kpis};
use crate::motion::BeltMotion;
use crate::parser::{Frame, Mode};
use crate::settings::{Settings, SpeedMode, max_height_default};
use crate::tare::{Tare, TareTest, TestMode};
use crate::track::{BeltTrack, load_centre_mm};

/// Weight of the old value in the smoothing of the zone heights (the new frame has the rest).
pub const SMOOTHING: f64 = 0.35;
/// Most renders a second.
pub const RENDER_FPS: f64 = 15.0;
/// Frames waiting for a tick; beyond this the oldest are dropped.
pub const QUEUE_MAX: usize = 600;
/// Console lines kept for the RAW DATA terminal.
pub const RAW_LINES: usize = 12;
/// Frames kept per sensor for the AVG view of RAW DATA.
pub const AVG_MAX: usize = 1000;

/// A zone this much (mm) above all its neighbours is a lone spike, at start.
const SPIKE_MM: f64 = 120.0;
/// Frames in a row a lone spike must repeat to count as real, at start.
const CONFIRM_FRAMES: u32 = 3;
/// Lowest MAX HEIGHT the filter accepts (mm).
const MAX_HEIGHT_MIN_MM: f64 = 50.0;
/// Belt heights (mm) the geometry is rebuilt for, as the settings allow.
const BELT_HEIGHT_RANGE_MM: (f64, f64) = (50.0, 10000.0);
/// Sensor spacings (mm) the geometry is rebuilt for, as the settings allow.
const SPACING_RANGE_MM: (f64, f64) = (0.0, 10000.0);
/// Frames of another size in a row that switch the resolution.
const RES_VOTES: u32 = 3;
/// Smallest matrix (zones each side) the geometry can be built for.
const MIN_RES: usize = 2;
/// Arrival times kept per sensor for its frame rate.
const STAMPS: usize = 64;
/// The frame rate counts the frames of this many last seconds.
const RATE_WINDOW_S: f64 = 2.0;
/// Shortest span (s) the frame rate divides by.
const RATE_MIN_SPAN_S: f64 = 1e-3;
/// Samples of the trend history (one a second).
const HIST_LEN: usize = 600;
/// The mounting of the sensors: rows and columns swapped, columns mirrored, rows
/// mirrored. All off: the board's order is the view order.
const SWAP_ROWS_COLS: bool = false;
const FLIP_X: bool = false;
const FLIP_Y: bool = false;

/// Tare log line when a tare test collected too few frames.
const TARE_NO_FRAMES: &str = "! no sensor frames came in \u{b7} tare NOT changed";
/// Tare log line when a tare test changed the tare.
const TARE_SAVED: &str = "tare saved \u{2192} settings.json";

/// Everything between the received frames and the figures.
pub struct Pipeline {
    /// Number of sensors.
    pub n: usize,
    /// Zones each side of the frames in use (8 or 4).
    pub res: usize,
    pub geo: Geometry,
    pub filter: ZoneFilter,
    pub filter_settings: FilterSettings,
    /// The tare, seen at the resolution in use.
    pub tare: Tare,
    /// Heights are measured from the tare; off, every zone uses the belt height.
    pub tare_on: bool,
    /// The tare test running, if any.
    pub tare_test: Option<TareTest>,
    pub motion: BeltMotion,
    pub track: BeltTrack,
    pub speed: Speed,
    pub integrator: Integrator,
    /// Material density (kg/m³); `None` gives no mass figures.
    pub density_kgm3: Option<f64>,
    /// The picture and the total are frozen; frames are still filtered and counted.
    pub paused: bool,
    /// Some sensor sent a frame less than [`STALE_S`] before the last tick.
    pub fresh: bool,
    /// Console mode of the board.
    pub mode: Mode,
    /// Smoothed zone heights (mm), sensor after sensor, `res` x `res` each.
    pub zone_h: Vec<f32>,
    /// The fused surface of the last render (`geo.ny` x `geo.nx`), empty before the first.
    pub surface: Vec<f32>,
    /// Key figures of the last render.
    pub kpis: Kpis,
    /// Mean cross-section of the load (mm²) at the last render.
    pub xsec_mm2: f64,
    /// Flow (mm³/s): the cross-section times the belt speed in force.
    pub flow_mm3s: f64,
    /// Frames received since start.
    pub frames_total: u64,
    /// Frames the parser found cut short.
    pub bad_frames: u32,
    /// Per sensor: when its last frame arrived.
    pub last_rx: Vec<Option<f64>>,
    /// Per sensor: its last frame as the board sent it (mm).
    pub raw: Vec<Option<Vec<f32>>>,
    /// Per sensor: its last [`AVG_MAX`] frames as the board sent them.
    pub history: Vec<VecDeque<Vec<f32>>>,
    /// Once a second: (time, flow counted (mm³/s), load-centre offset (mm), signed belt speed (mm/s)).
    pub hist: VecDeque<(f64, f64, f64, f64)>,
    /// The last [`RAW_LINES`] console lines.
    pub raw_lines: VecDeque<String>,
    /// Frames averaged in the AVG view, 1..=[`AVG_MAX`].
    pub avg_samples: usize,
    mesh: usize,
    combos: Vec<(String, Vec<usize>)>,
    queue: VecDeque<(Frame, f64)>,
    stamps: Vec<VecDeque<f64>>,
    /// Per sensor: the last frame that reached the picture, for filtering it again while paused.
    last_frame: Vec<Option<Vec<f32>>>,
    res_votes: u32,
    view_new: bool,
    /// The latest time seen, for renders that are not given one.
    clock: f64,
}

impl Pipeline {
    /// A pipeline for `n` sensors of 8 x 8 zones with the geometry, tare, filter, speed
    /// and tracking of `settings`; the mesh has `mesh` steps per zone and the total
    /// starts at `wall`.
    pub fn new(settings: &Settings, n: usize, mesh: usize, wall: NaiveDateTime) -> Pipeline {
        let res = 8;
        let h = settings.belt_height_mm;
        let geo = Geometry::new(n, res, h, settings.spacing_mm, mesh);
        let motion = BeltMotion::new(geo.zone, res);
        let kpis = kpis::compute(&[], &geo, DEADBAND_MM, Vec::new());
        let mut track = BeltTrack::default();
        track.max_mm = settings.track_max_mm;
        track.wobble_mm = settings.track_wobble_mm;
        track.ref_mm = settings.track_ref_mm;
        Pipeline {
            n,
            res,
            geo,
            filter: ZoneFilter::new(n, res),
            filter_settings: FilterSettings {
                on: true,
                max_height_mm: max_height_default(h),
                spike_mm: SPIKE_MM,
                confirm: CONFIRM_FRAMES,
                fill: settings.fill_mode,
                around: settings.fill_around,
            },
            tare: Tare::from_json(&settings.tare, n, res),
            tare_on: settings.tare_on,
            tare_test: None,
            motion,
            track,
            speed: Speed::new(settings.speed_mode, settings.speed_mms),
            integrator: Integrator::new(wall),
            density_kgm3: settings.density_kgm3,
            paused: false,
            fresh: false,
            mode: Mode::Waiting,
            zone_h: vec![0.0; n * res * res],
            surface: Vec::new(),
            kpis,
            xsec_mm2: 0.0,
            flow_mm3s: 0.0,
            frames_total: 0,
            bad_frames: 0,
            last_rx: vec![None; n],
            raw: vec![None; n],
            history: vec![VecDeque::new(); n],
            hist: VecDeque::with_capacity(HIST_LEN),
            raw_lines: VecDeque::with_capacity(RAW_LINES),
            avg_samples: (settings.avg_samples as usize).clamp(1, AVG_MAX),
            mesh,
            combos: sensor_combos(n),
            queue: VecDeque::with_capacity(QUEUE_MAX),
            stamps: vec![VecDeque::with_capacity(STAMPS); n],
            last_frame: vec![None; n],
            res_votes: 0,
            view_new: false,
            clock: 0.0,
        }
    }

    // ---- Arrival: what the reader hands over ----

    /// A frame received at `t`. It waits for the next tick; when [`QUEUE_MAX`] frames
    /// are waiting the oldest is dropped. The board is in sensor output from now on.
    pub fn push_frame(&mut self, frame: Frame, t: f64) {
        if let Some(s) = frame.index(self.n) {
            self.last_rx[s] = Some(t);
            let stamps = &mut self.stamps[s];
            if stamps.len() == STAMPS {
                stamps.pop_front();
            }
            stamps.push_back(t);
            self.raw[s] = Some(frame.values.clone());
            let history = &mut self.history[s];
            if history.len() == AVG_MAX {
                history.pop_front();
            }
            history.push_back(frame.values.clone());
        }
        self.frames_total += 1;
        self.mode = Mode::SensorOutput;
        if self.queue.len() == QUEUE_MAX {
            self.queue.pop_front();
        }
        self.queue.push_back((frame, t));
    }

    /// The board's BELT SPEED line `mm_s` (spread `spread`) received at `t`.
    pub fn push_speed(&mut self, mm_s: f64, spread: Option<f64>, t: f64) {
        self.speed.push_board(mm_s, spread, t);
    }

    /// The board announced its console mode.
    pub fn push_mode(&mut self, mode: Mode) {
        self.mode = mode;
    }

    /// A console line as received; the last [`RAW_LINES`] are kept.
    pub fn push_raw_line(&mut self, line: String) {
        if self.raw_lines.len() == RAW_LINES {
            self.raw_lines.pop_front();
        }
        self.raw_lines.push_back(line);
    }

    /// The parser's count of frames cut short.
    pub fn note_bad_frames(&mut self, bad: u32) {
        self.bad_frames = bad;
    }

    // ---- Stage 1: one tick ----

    /// One tick at `now` (wall time `wall`): takes every waiting frame through the
    /// filter and the smoothing, takes the belt speed, and adds the flow of the last
    /// render to the total. Returns the minute that ended, if one did.
    pub fn tick(&mut self, now: f64, wall: NaiveDateTime) -> Vec<MinuteRow> {
        self.clock = now;
        let batch: Vec<(Frame, f64)> = self.queue.drain(..).collect();
        self.fresh = self.last_rx.iter().flatten().any(|&t| now - t < STALE_S);
        for (frame, t) in batch {
            self.process(frame, t, now);
        }
        self.update_live_speed(now);
        self.integrate(now, wall)
    }

    // ---- Stage 2: one frame ----

    /// One frame that arrived at `t`, processed at `now`: tare test, resolution vote,
    /// heights through the filter (also while paused, for the statistics), then motion
    /// and smoothing.
    fn process(&mut self, frame: Frame, t: f64, now: f64) {
        let res = usize::from(frame.res);
        if res < MIN_RES || frame.values.len() != res * res {
            return;
        }
        let index = frame.index(self.n);
        let view = orient(&frame.values, res, SWAP_ROWS_COLS, FLIP_X, FLIP_Y);
        if let (Some(test), Some(s)) = (self.tare_test.as_mut(), index) {
            test.feed(s, &view, t);
        }
        if res != self.res {
            self.res_votes += 1;
            if self.res_votes < RES_VOTES || self.paused {
                return;
            }
            self.res_votes = 0;
            self.res = res;
            self.zone_h = vec![0.0; self.n * res * res];
            self.last_frame = vec![None; self.n];
            self.tare = self.tare.for_resolution(res);
            self.filter.reset_at(res, now);
            self.rebuild(now);
        } else {
            self.res_votes = 0;
        }
        let Some(s) = index else {
            return;
        };
        let h = self.heights(s, &view, Some(now));
        if self.paused {
            return;
        }
        self.last_frame[s] = Some(frame.values);
        let zones: Vec<f64> = h.iter().map(|&v| f64::from(v)).collect();
        self.motion.update(s, &zones, t);
        let a = 1.0 - SMOOTHING;
        let rr = res * res;
        for (z, &v) in self.zone_h[s * rr..(s + 1) * rr].iter_mut().zip(&zones) {
            *z = (a * v + (1.0 - a) * f64::from(*z)) as f32;
        }
        self.view_new = true;
    }

    /// Zone heights of one frame of sensor `s` in view order: from the tare (when on)
    /// or the belt height, through the outlier filter, then the deadband. With `now`
    /// the frame is counted; without, it is filtered again without counting.
    fn heights(&mut self, s: usize, view: &[f32], now: Option<f64>) -> Vec<f32> {
        let h_mm = self.geo.h_mm;
        let raw = if self.tare_on {
            self.tare.heights(s, view, h_mm)
        } else {
            Tare::new(self.n, self.res).heights(s, view, h_mm)
        };
        let mut h = match now {
            Some(now) => {
                self.filter
                    .apply(s, &raw, now, &self.filter_settings)
                    .heights
            }
            None => self.filter.apply_frozen(s, &raw, &self.filter_settings),
        };
        apply_deadband(&mut h, DEADBAND_MM as f32);
        h
    }

    /// New geometry and motion for the resolution, belt height and spacing in use; the
    /// zone state of the filter starts again (its statistics stay), MAX HEIGHT stays
    /// within the belt height, and an existing picture is rendered again.
    fn rebuild(&mut self, now: f64) {
        let (h, w) = (self.geo.h_mm, self.geo.spacing_mm);
        self.geo = Geometry::new(self.n, self.res, h, w, self.mesh);
        self.motion = BeltMotion::new(self.geo.zone, self.res);
        let size = self.n * self.res * self.res;
        if self.zone_h.len() != size {
            self.zone_h = vec![0.0; size];
        }
        self.filter.reset_zones(self.res);
        let fs = &mut self.filter_settings;
        fs.max_height_mm = fs.max_height_mm.max(MAX_HEIGHT_MIN_MM).min(h);
        if !self.surface.is_empty() {
            self.render(now);
        }
    }

    // ---- Stage 3: belt speed ----

    /// The reading of the selected source at `now`; outside MANUAL the flow follows it
    /// with the cross-section of the last render.
    fn update_live_speed(&mut self, now: f64) {
        self.speed.update(now, Some(&self.motion));
        if self.speed.mode != SpeedMode::Manual {
            self.flow_mm3s = self.xsec_mm2 * self.speed.used();
        }
    }

    // ---- Stage 4: integration ----

    fn integrate(&mut self, now: f64, wall: NaiveDateTime) -> Vec<MinuteRow> {
        let running = self.running();
        self.integrator
            .step(
                now,
                wall,
                running,
                self.flow_mm3s,
                self.speed.used(),
                self.density_kgm3,
            )
            .into_iter()
            .collect()
    }

    // ---- Stage 5: render ----

    /// New frames have changed the heights since the last render, and the picture is
    /// not paused.
    pub fn view_pending(&self) -> bool {
        self.view_new && !self.paused
    }

    /// Fuses the smoothed heights at `now`: surface, key figures, volumes per sensor
    /// combination, cross-section and flow, then the load centre for the tracking and
    /// its offset for the running minute.
    pub fn render(&mut self, now: f64) {
        self.clock = now;
        self.view_new = false;
        let rr = self.res * self.res;
        if rr == 0 || self.zone_h.len() != self.n * rr {
            return;
        }
        let parts: Vec<&[f32]> = self.zone_h.chunks(rr).collect();
        let surface = self.geo.fuse(&parts);
        let sets: Vec<Vec<usize>> = self.combos.iter().map(|(_, c)| c.clone()).collect();
        let vols = self.geo.subset_volumes(&parts, &sets);
        let row = self
            .combos
            .iter()
            .map(|(name, _)| name.clone())
            .zip(vols)
            .collect();
        self.kpis = kpis::compute(&surface, &self.geo, DEADBAND_MM, row);
        self.xsec_mm2 = self.kpis.xsec_mm2;
        self.flow_mm3s = self.xsec_mm2 * self.speed.used();
        let centre = load_centre_mm(&surface, &self.geo, DEADBAND_MM);
        self.surface = surface;
        self.track.update(centre, now);
        self.integrator.note_offset(self.track.offset_mm());
    }

    // ---- Stage 6: once a second ----

    /// Once a second at `now`: the blocked zones, and a sample of the trend history.
    pub fn slow(&mut self, now: f64) {
        self.clock = now;
        self.filter.update_blocked(now);
        let m = &self.motion;
        let vsig = if m.fresh(now) && m.speed_mms.is_finite() {
            m.signed_speed()
        } else {
            f64::NAN
        };
        let flow = if self.running() { self.flow_mm3s } else { 0.0 };
        if self.hist.len() == HIST_LEN {
            self.hist.pop_front();
        }
        self.hist
            .push_back((now, flow, self.track.offset_mm(), vsig));
    }

    // ---- Sensor health ----

    /// Frames a second of `sensor` over the last two seconds, 0 once it is stale.
    pub fn rate_hz(&self, sensor: usize, now: f64) -> f64 {
        let Some(stamps) = self.stamps.get(sensor) else {
            return 0.0;
        };
        let Some(&last) = stamps.back() else {
            return 0.0;
        };
        if now - last > STALE_S {
            return 0.0;
        }
        let recent: Vec<f64> = stamps
            .iter()
            .copied()
            .filter(|&t| now - t <= RATE_WINDOW_S)
            .collect();
        match recent.as_slice() {
            [first, .., last] => (recent.len() - 1) as f64 / (last - first).max(RATE_MIN_SPAN_S),
            _ => 0.0,
        }
    }

    /// Seconds since the last frame of `sensor`, `None` before its first.
    pub fn age_s(&self, sensor: usize, now: f64) -> Option<f64> {
        self.last_rx.get(sensor).copied().flatten().map(|t| now - t)
    }

    /// Material is being counted: not paused, a belt speed, and live sensor data.
    pub fn running(&self) -> bool {
        running(self.paused, self.speed.used(), self.fresh)
    }

    // ---- Controls ----

    /// Freezes the picture and the total, or lets them run again.
    pub fn set_paused(&mut self, on: bool) {
        self.paused = on;
        if !on {
            self.view_new = true;
        }
    }

    /// The typed belt speed (mm/s); the flow follows at once.
    pub fn set_speed(&mut self, mm_s: f64) {
        self.speed.manual_mms = mm_s;
        self.flow_mm3s = self.xsec_mm2 * self.speed.used();
    }

    /// Switches the speed source at `now`, takes its reading and the flow at once, and
    /// returns the footer message for it.
    pub fn set_speed_mode(&mut self, mode: SpeedMode, now: f64) -> &'static str {
        let text = self.speed.set_mode(mode);
        self.speed.update(now, Some(&self.motion));
        self.flow_mm3s = self.xsec_mm2 * self.speed.used();
        text
    }

    pub fn set_density(&mut self, kgm3: Option<f64>) {
        self.density_kgm3 = kgm3;
    }

    /// New belt height and sensor spacing (mm). Values outside the limits of the
    /// settings, and values that change nothing, are ignored. The smoothed heights
    /// and the outlier statistics are kept; the motion and the filter's zone state
    /// start again.
    pub fn set_geometry(&mut self, h_mm: f64, spacing_mm: f64) {
        let ok = (BELT_HEIGHT_RANGE_MM.0..=BELT_HEIGHT_RANGE_MM.1).contains(&h_mm)
            && (SPACING_RANGE_MM.0..=SPACING_RANGE_MM.1).contains(&spacing_mm);
        if !ok || (h_mm == self.geo.h_mm && spacing_mm == self.geo.spacing_mm) {
            return;
        }
        self.geo.h_mm = h_mm;
        self.geo.spacing_mm = spacing_mm;
        self.rebuild(self.clock);
    }

    /// New filter controls; a frozen picture is filtered again with them.
    pub fn set_filter(&mut self, s: FilterSettings) {
        self.filter_settings = s;
        self.filter.clear_runs();
        self.refilter_frozen();
    }

    /// Measures from the tare, or from the belt height everywhere.
    pub fn set_tare_on(&mut self, on: bool) {
        self.tare_on = on;
        self.tare_changed();
    }

    /// Sets one zone's tare (mm), or back to the belt height with `None`.
    pub fn tare_edit(&mut self, sensor: usize, zone: usize, mm: Option<f32>) {
        let before = self.tare.clone();
        self.tare.edit(sensor, zone, mm);
        if self.tare != before {
            self.tare_changed();
        }
    }

    /// Brings the tare before the last change back; false when there is nothing to undo.
    pub fn tare_undo(&mut self) -> bool {
        let undone = self.tare.undo();
        if undone {
            self.tare_changed();
        }
        undone
    }

    /// Removes the tare of the resolution in use; false when it has none.
    pub fn tare_clear(&mut self) -> bool {
        if self.tare.zones.iter().all(Option::is_none) {
            return false;
        }
        self.tare.clear();
        self.tare_changed();
        true
    }

    /// Starts a tare test at `now`. Frames still waiting arrived before it and are
    /// processed first, outside the test.
    pub fn tare_start(&mut self, mode: TestMode, now: f64) {
        self.clock = now;
        self.tare_test = None;
        let batch: Vec<(Frame, f64)> = self.queue.drain(..).collect();
        for (frame, t) in batch {
            self.process(frame, t, now);
        }
        self.tare_test = Some(TareTest::start(mode, self.n, now));
    }

    /// Ends the tare test without changing the tare.
    pub fn tare_cancel(&mut self) {
        if let Some(test) = self.tare_test.take() {
            test.cancel();
        }
    }

    /// Finishes the tare test when it is due at `now` and returns the line for the tare
    /// log; `None` while no test is due.
    pub fn tare_check(&mut self, now: f64) -> Option<String> {
        self.clock = now;
        if !self.tare_test.as_ref().is_some_and(|test| test.done(now)) {
            return None;
        }
        let test = self.tare_test.take()?;
        let tare = test.finish(&self.tare);
        if tare == self.tare {
            return Some(TARE_NO_FRAMES.to_string());
        }
        self.tare = tare;
        self.tare_changed();
        Some(TARE_SAVED.to_string())
    }

    /// The tare changed: spike runs start again and a frozen picture follows.
    fn tare_changed(&mut self) {
        self.filter.clear_runs();
        self.refilter_frozen();
    }

    /// While paused: every sensor's last frame through the filter again (not counted),
    /// written to the zone heights without smoothing, then rendered.
    pub fn refilter_frozen(&mut self) {
        if !self.paused || self.last_frame.iter().all(Option::is_none) {
            return;
        }
        let rr = self.res * self.res;
        for s in 0..self.n {
            let Some(frame) = self.last_frame[s].take() else {
                continue;
            };
            if frame.len() == rr {
                let view = orient(&frame, self.res, SWAP_ROWS_COLS, FLIP_X, FLIP_Y);
                let h = self.heights(s, &view, None);
                self.zone_h[s * rr..(s + 1) * rr].copy_from_slice(&h);
            }
            self.last_frame[s] = Some(frame);
        }
        self.render(self.clock);
    }

    /// Zeroes the total and starts it again at `wall`.
    pub fn reset_total(&mut self, wall: NaiveDateTime) {
        self.integrator.reset_total(wall);
    }

    /// Calls the present load centre "centred"; false when there is no load.
    pub fn set_centre(&mut self) -> bool {
        self.track.set_centre()
    }

    /// A new source is connected: everything received so far is forgotten, the
    /// heights start from zero, a running tare test is cancelled and the outlier
    /// statistics count from `now`. The total, the running minute, the motion, the
    /// tracking and the trend history are kept.
    pub fn connect_reset(&mut self, now: f64) {
        self.tare_cancel();
        self.queue.clear();
        self.raw = vec![None; self.n];
        self.history = vec![VecDeque::new(); self.n];
        self.last_rx = vec![None; self.n];
        self.stamps = vec![VecDeque::with_capacity(STAMPS); self.n];
        self.raw_lines.clear();
        self.speed.clear_board();
        self.mode = Mode::Waiting;
        self.zone_h.fill(0.0);
        self.filter.reset_at(self.res, now);
        self.last_frame = vec![None; self.n];
        self.view_new = true;
    }

    // ---- RAW DATA ----

    /// The AVG view of `sensor`: per zone the mean distance (mm, as the board sends
    /// them) of its last frames of the same size as the newest one, at most
    /// `avg_samples` of them. Readings not above 0, and readings whose height would
    /// be above MAX HEIGHT, are left out; NaN where none is left. Empty before the
    /// sensor's first frame.
    pub fn avg_matrix(&self, sensor: usize) -> Vec<f32> {
        let Some(Some(latest)) = self.raw.get(sensor) else {
            return Vec::new();
        };
        let len = latest.len();
        let r = len.isqrt();
        let h_mm = self.geo.h_mm;
        let base: Vec<f64> = match self.tare.zones.get(sensor) {
            Some(Some(m)) if self.tare_on && r == self.res && m.len() == len => {
                unorient(m, r, SWAP_ROWS_COLS, FLIP_X, FLIP_Y)
                    .iter()
                    .map(|&v| if v.is_finite() { f64::from(v) } else { h_mm })
                    .collect()
            }
            _ => vec![h_mm; len],
        };
        let max_h = self.filter_settings.max_height_mm;
        let mut sum = vec![0.0; len];
        let mut count = vec![0usize; len];
        for frame in self.avg_frames(sensor) {
            for (z, &v) in frame.iter().enumerate() {
                let v = f64::from(v);
                if v > 0.0 && base[z] - v <= max_h {
                    sum[z] += v;
                    count[z] += 1;
                }
            }
        }
        sum.iter()
            .zip(&count)
            .map(|(&s, &c)| {
                if c > 0 {
                    (s / c as f64) as f32
                } else {
                    f32::NAN
                }
            })
            .collect()
    }

    /// Frames the AVG view of `sensor` averages.
    pub fn avg_used(&self, sensor: usize) -> usize {
        self.avg_frames(sensor).count()
    }

    /// Frames averaged in the AVG view, kept within 1..=[`AVG_MAX`].
    pub fn set_avg_samples(&mut self, n: usize) {
        self.avg_samples = n.clamp(1, AVG_MAX);
    }

    /// The last `avg_samples` frames of `sensor` that have the newest frame's size.
    fn avg_frames(&self, sensor: usize) -> impl Iterator<Item = &Vec<f32>> {
        let len = self
            .raw
            .get(sensor)
            .and_then(Option::as_ref)
            .map_or(0, Vec::len);
        let history = self.history.get(sensor);
        let skip = history.map_or(0, |h| h.len().saturating_sub(self.avg_samples));
        history
            .into_iter()
            .flatten()
            .skip(skip)
            .filter(move |f| len > 0 && f.len() == len)
    }
}
