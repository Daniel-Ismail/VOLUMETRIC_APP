//! The simulated belt (viewer `DemoSource`): one board cycle of [`DemoScene`] every 1/15 s,
//! fed through the parser like the board's text.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use crossbeam_channel::Sender;
use mining_sentry_core::demo::{DEMO_FPS, DEMO_SEED, DemoScene, link_text};
use mining_sentry_core::parser::FrameParser;

use super::{Clock, ReaderMsg, Source, SourceKind, link, raw_line, send, wait};

/// A geometry of the simulated belt: sensors, resolution, belt height and spacing in mm.
type Shape = (usize, usize, f64, f64);

/// Hands a new geometry to a running simulated belt, which takes it from its next cycle on
/// (the viewer reads its geometry every cycle).
#[derive(Clone, Default)]
pub struct DemoGeometry {
    pending: Arc<Mutex<Option<Shape>>>,
}

impl DemoGeometry {
    /// Asks for `n` sensors of `res`×`res` zones at belt height `h_mm`, `spacing_mm` apart;
    /// false (and nothing changes) for a geometry the scene cannot take.
    pub fn set(&self, n: usize, res: usize, h_mm: f64, spacing_mm: f64) -> bool {
        if !valid((n, res, h_mm, spacing_mm)) {
            return false;
        }
        *self.pending.lock().unwrap_or_else(|e| e.into_inner()) = Some((n, res, h_mm, spacing_mm));
        true
    }

    fn take(&self) -> Option<Shape> {
        self.pending
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .take()
    }
}

/// The conditions of the core's geometry, which panics outside them.
fn valid((n, res, h_mm, spacing_mm): Shape) -> bool {
    n >= 1
        && res >= 2
        && h_mm.is_finite()
        && h_mm > 0.0
        && spacing_mm.is_finite()
        && spacing_mm >= 0.0
}

/// The simulated belt.
pub struct DemoSource {
    shape: Shape,
    geometry: DemoGeometry,
}

impl DemoSource {
    /// A simulated belt of `n` sensors of `res`×`res` zones at belt height `h_mm`,
    /// `spacing_mm` apart. An invalid geometry falls back to the viewer's defaults
    /// (3 sensors, 8×8, 800 mm, 300 mm).
    pub fn new(n: usize, res: usize, h_mm: f64, spacing_mm: f64) -> DemoSource {
        let shape = (n, res, h_mm, spacing_mm);
        DemoSource {
            shape: if valid(shape) {
                shape
            } else {
                (3, 8, 800.0, 300.0)
            },
            geometry: DemoGeometry::default(),
        }
    }

    /// The handle that changes the geometry while the belt runs.
    pub fn geometry(&self) -> DemoGeometry {
        self.geometry.clone()
    }
}

impl Source for DemoSource {
    fn kind(&self) -> SourceKind {
        SourceKind::Demo
    }

    fn run(self: Box<Self>, tx: Sender<ReaderMsg>, stop: Arc<AtomicBool>, empty: Arc<AtomicBool>) {
        if !send(&tx, link(link_text().to_string(), true, true, false)) {
            return;
        }
        let (n, res, h_mm, spacing_mm) = self.shape;
        let mut scene = DemoScene::new(n, res, h_mm, spacing_mm, DEMO_SEED);
        let mut parser = FrameParser::new();
        let mut bad_sent = 0u32;
        let t0 = Clock::now();
        while !stop.load(Ordering::Relaxed) {
            let t = Clock::now() - t0;
            if let Some((n, res, h_mm, spacing_mm)) = self.geometry.take() {
                scene.set_geometry(n, res, h_mm, spacing_mm);
            }
            scene.empty = empty.load(Ordering::Relaxed);
            let lines = scene.step(t);
            let now = Clock::now();
            for line in &lines {
                if let Some(msg) = raw_line(line)
                    && !send(&tx, msg)
                {
                    return;
                }
                if let Some(event) = parser.feed_line(line)
                    && !send(&tx, ReaderMsg::Event(event, now))
                {
                    return;
                }
            }
            if parser.bad_frames != bad_sent {
                bad_sent = parser.bad_frames;
                if !send(&tx, ReaderMsg::BadFrames(bad_sent)) {
                    return;
                }
            }
            // The viewer waits a fixed 1/15 s after each cycle.
            if wait(&stop, 1.0 / DEMO_FPS) {
                return;
            }
        }
    }
}
