//! The simulated belt (viewer `DemoSource`): boxes and material piles moving
//! along a troughed conveyor, written out as the board's console text so the
//! demo goes through the same parser as a real board.

use crate::geometry::Geometry;

/// Speed of the items along the belt (+Y), mm/s.
pub const DEMO_SPEED_MMS: f64 = 260.0;
/// The belt edges lie up to this much higher than its middle, mm.
pub const DEMO_TROUGH_MM: f64 = 45.0;
/// Board cycles per second the caller paces [`DemoScene::step`] at.
pub const DEMO_FPS: f64 = 15.0;
/// Seed of the viewer's generator.
pub const DEMO_SEED: u64 = 7;

/// Board cycles between two state lines.
const STATE_EVERY: u64 = 150;
const STATE_LINE: &str = "[ToF] state: S1 RUNNING S2 RUNNING S3 RUNNING";
const BANNER: &str = " SENSOR MATRIX ";
/// Standard deviation of the distance noise, mm.
const NOISE_MM: f64 = 3.0;
/// Share of zones reported as 0 (invalid).
const INVALID_P: f64 = 0.004;
/// Share of zones replaced by a lone ghost or dust spike.
const GHOST_P: f64 = 0.006;

/// The link text while the demo runs.
pub fn link_text() -> &'static str {
    "DEMO \u{b7} simulated belt"
}

/// xorshift64* generator.
struct Rng {
    state: u64,
    spare: Option<f64>,
}

impl Rng {
    fn new(seed: u64) -> Rng {
        // Spread the seed (splitmix64) so that small seeds differ at once; the
        // state must never be 0.
        let mut z = seed.wrapping_add(0x9E37_79B9_7F4A_7C15);
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^= z >> 31;
        Rng {
            state: if z == 0 { 1 } else { z },
            spare: None,
        }
    }

    fn next_u64(&mut self) -> u64 {
        let mut x = self.state;
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        self.state = x;
        x.wrapping_mul(0x2545_F491_4F6C_DD1D)
    }

    /// Uniform in [0, 1).
    fn random(&mut self) -> f64 {
        (self.next_u64() >> 11) as f64 / (1u64 << 53) as f64
    }

    fn uniform(&mut self, lo: f64, hi: f64) -> f64 {
        lo + (hi - lo) * self.random()
    }

    /// Normal with mean 0 and standard deviation `sigma` (Box-Muller).
    fn normal(&mut self, sigma: f64) -> f64 {
        if let Some(z) = self.spare.take() {
            return z * sigma;
        }
        let u1 = 1.0 - self.random(); // (0, 1]
        let u2 = self.random();
        let r = (-2.0 * u1.ln()).sqrt();
        let a = std::f64::consts::TAU * u2;
        self.spare = Some(r * a.sin());
        r * a.cos() * sigma
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum Kind {
    Box,
    Pile,
    Cyl,
}

#[derive(Debug, Clone, Copy)]
struct Item {
    kind: Kind,
    cx: f64,
    y0: f64,
    t0: f64,
    a: f64,
    b: f64,
    h: f64,
}

impl Item {
    fn cy(&self, t: f64) -> f64 {
        self.y0 + (t - self.t0) * DEMO_SPEED_MMS
    }

    fn height(&self, px: f64, py: f64, t: f64) -> f64 {
        let (dx, dy) = (px - self.cx, py - self.cy(t));
        match self.kind {
            Kind::Box if dx.abs() <= self.a && dy.abs() <= self.b => self.h,
            Kind::Cyl if dx * dx + dy * dy <= self.a * self.a => self.h * 0.8,
            Kind::Pile => self.h * (-((dx / self.a).powi(2) + (dy / self.b).powi(2)) * 1.4).exp(),
            _ => 0.0,
        }
    }
}

/// The simulated belt. One [`DemoScene::step`] is one board cycle.
pub struct DemoScene {
    /// No material on the belt (set while a tare test runs): only the trough
    /// is seen and no item spawns. Items already spawned keep moving unseen.
    pub empty: bool,
    n: usize,
    res: usize,
    h_mm: f64,
    half: f64,
    zone: f64,
    sx: Vec<f64>,
    rng: Rng,
    items: Vec<Item>,
    next_spawn: f64,
    cycles: u64,
}

impl DemoScene {
    /// A scene for `n` sensors of `res`×`res` zones at belt height `h_mm`,
    /// `spacing_mm` apart; the viewer's seed is [`DEMO_SEED`].
    ///
    /// # Panics
    ///
    /// On a geometry [`Geometry::new`] refuses.
    pub fn new(n: usize, res: usize, h_mm: f64, spacing_mm: f64, seed: u64) -> DemoScene {
        let mut scene = DemoScene {
            empty: false,
            n: 0,
            res: 0,
            h_mm: 0.0,
            half: 0.0,
            zone: 0.0,
            sx: Vec::new(),
            rng: Rng::new(seed),
            items: Vec::new(),
            next_spawn: 0.0,
            cycles: 0,
        };
        scene.set_geometry(n, res, h_mm, spacing_mm);
        scene
    }

    /// Takes a new geometry from the next cycle on, as the viewer reads its
    /// geometry every cycle. It builds a whole [`Geometry`], so call it only
    /// when the geometry changes, not before every step.
    ///
    /// # Panics
    ///
    /// On a geometry [`Geometry::new`] refuses.
    pub fn set_geometry(&mut self, n: usize, res: usize, h_mm: f64, spacing_mm: f64) {
        // Only the footprint and the sensor positions are used: one mesh
        // sample per zone keeps the construction cheap.
        let g = Geometry::new(n, res, h_mm, spacing_mm, 1);
        self.n = g.n;
        self.res = g.res;
        self.h_mm = g.h_mm;
        self.half = g.half;
        self.zone = g.zone;
        self.sx = g.sx;
    }

    fn sx_max(&self) -> f64 {
        self.sx.iter().copied().fold(f64::NEG_INFINITY, f64::max)
    }

    fn spawn(&mut self, t: f64, xspan: f64, yspan: f64) {
        let r = &mut self.rng;
        let kind = [Kind::Box, Kind::Pile, Kind::Box, Kind::Cyl][(r.random() * 4.0) as usize % 4];
        let cx = r.uniform(-xspan * 0.8, xspan * 0.8);
        let a = r.uniform(70.0, 200.0);
        let b = r.uniform(70.0, 180.0);
        let h = r.uniform(0.15, 0.6) * self.h_mm;
        self.items.push(Item {
            kind,
            cx,
            y0: -yspan - 250.0,
            t0: t,
            a,
            b,
            h,
        });
    }

    /// Height of the troughed belt across X.
    fn belt(px: f64, edge: f64) -> f64 {
        let u = ((px.abs() - 0.45 * edge) / (0.55 * edge)).clamp(0.0, 1.0);
        DEMO_TROUGH_MM * u * u
    }

    fn scene(&self, px: f64, py: f64, t: f64, edge: f64) -> f64 {
        let base = Self::belt(px, edge);
        if self.empty {
            return base;
        }
        let h = self
            .items
            .iter()
            .map(|it| it.height(px, py, t))
            .fold(0.0, f64::max);
        base + h
    }

    /// The board's text lines of one cycle at `t` seconds (monotonic, from
    /// the start of the demo): per sensor the ` SENSOR MATRIX ` banner, the
    /// `Sensor <n> results:` header, `res` rows of `{:5} ` values and an empty
    /// line; every 150th cycle the state line.
    pub fn step(&mut self, t: f64) -> Vec<String> {
        let (h_mm, half, zone, res) = (self.h_mm, self.half, self.zone, self.res);
        let yspan = half * 1.4;
        if t >= self.next_spawn && !self.empty {
            self.spawn(t, self.sx_max() + half * 0.6, yspan);
            self.next_spawn = t + self.rng.uniform(0.9, 2.2);
        }
        self.items.retain(|it| it.cy(t) < yspan + 300.0);

        let c: Vec<f64> = (0..res).map(|i| -half + (i as f64 + 0.5) * zone).collect();
        let edge = self.sx_max() + half;
        let mut lines = Vec::with_capacity(self.n * (res + 3) + 1);
        let mut d = vec![0.0; res * res];
        for s in 0..self.n {
            // Rows run along the belt (Y), columns across it (X).
            for (r, &py) in c.iter().enumerate() {
                for (col, &cx) in c.iter().enumerate() {
                    let hz = self.scene(self.sx[s] + cx, py, t, edge);
                    d[r * res + col] = h_mm - hz;
                }
            }
            for v in d.iter_mut() {
                *v += self.rng.normal(NOISE_MM);
            }
            for v in d.iter_mut() {
                if self.rng.random() < INVALID_P {
                    *v = 0.0;
                }
            }
            let ghosts: Vec<bool> = (0..d.len()).map(|_| self.rng.random() < GHOST_P).collect();
            for (v, _) in d.iter_mut().zip(&ghosts).filter(|(_, g)| **g) {
                *v = self.rng.uniform(30.0, 0.6 * h_mm);
            }
            lines.push(BANNER.to_string());
            lines.push(format!("Sensor {} results:", s + 1));
            for row in d.chunks(res) {
                // Truncation toward zero, as the viewer's `astype(int)`.
                lines.push(row.iter().map(|&v| format!("{:5} ", v as i64)).collect());
            }
            lines.push(String::new());
        }
        self.cycles += 1;
        if self.cycles.is_multiple_of(STATE_EVERY) {
            lines.push(STATE_LINE.to_string());
        }
        lines
    }
}
