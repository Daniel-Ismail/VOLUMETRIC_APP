//! Geometry of the sensor row and the fused height map.
//!
//! Each sensor sees a square patch of the belt as `res` × `res` zones. The zones of all
//! sensors are interpolated (bicubic, Catmull-Rom) onto one fine mesh across the whole
//! row; where the patches of neighbouring sensors overlap their heights are averaged. The
//! interpolation weights depend only on the geometry, so they are worked out once here and
//! every frame is a short weighted sum per mesh point.

/// Full field of view of a sensor, degrees (the VL53L8CX sees a 45° × 45° square).
const FOV_DEG: f64 = 45.0;

/// Catmull-Rom weights of the four neighbouring samples at fraction `t` between the
/// middle two.
fn catmull_rom(t: f64) -> [f64; 4] {
    let (t2, t3) = (t * t, t * t * t);
    [
        (-t3 + 2.0 * t2 - t) / 2.0,
        (3.0 * t3 - 5.0 * t2 + 2.0) / 2.0,
        (-3.0 * t3 + 4.0 * t2 + t) / 2.0,
        (t3 - t2) / 2.0,
    ]
}

/// `num` evenly spaced values from `start` to `stop`, both included (as numpy's linspace).
fn linspace(start: f64, stop: f64, num: usize) -> Vec<f64> {
    let step = (stop - start) / (num - 1) as f64;
    let mut v: Vec<f64> = (0..num).map(|i| start + i as f64 * step).collect();
    v[num - 1] = stop;
    v
}

/// The 4 × 4 zones of one sensor that a mesh point is interpolated from. At the edge of
/// the patch some zones repeat; their weights simply add up.
struct Patch {
    sensor: usize,
    zone: [u16; 16],
    weight: [f32; 16],
}

impl Patch {
    /// The interpolated height of this patch; `h` holds the zones of `self.sensor`.
    fn height(&self, h: &[f32]) -> f64 {
        self.zone
            .iter()
            .zip(&self.weight)
            .map(|(&z, &w)| f64::from(w) * f64::from(h[usize::from(z)]))
            .sum()
    }
}

/// Mesh and interpolation weights for `n` sensors in a row across the belt.
///
/// Distances are in mm: x runs across the belt (0 is the middle of the sensor row), y along
/// it (0 under the sensors). The mesh is `ny` rows of `nx` points, row-major.
pub struct Geometry {
    pub n: usize,
    pub res: usize,
    pub nx: usize,
    pub ny: usize,
    /// Mounting height of the sensors above the belt.
    pub h_mm: f64,
    /// Distance between neighbouring sensors.
    pub spacing_mm: f64,
    /// Half the width of the patch one sensor sees on the belt.
    pub half: f64,
    /// Width of one zone on the belt.
    pub zone: f64,
    /// Centre of each sensor across the belt.
    pub sx: Vec<f64>,
    /// x of each mesh column.
    pub xs: Vec<f32>,
    /// y of each mesh row.
    pub ys: Vec<f32>,
    /// Whether any sensor sees the column (coverage depends on x only).
    pub col_covered: Vec<bool>,
    /// Maximal runs `start..end` of covered columns, at least two columns long.
    pub runs: Vec<(usize, usize)>,
    pub(crate) xs_mm: Vec<f64>,
    pub(crate) ys_mm: Vec<f64>,
    cell_area: f64,
    /// The patches of mesh point `p` are `patches[first[p]..first[p + 1]]`.
    first: Vec<usize>,
    patches: Vec<Patch>,
}

impl Geometry {
    /// The geometry of `n` sensors with `res` × `res` zones, mounted `h_mm` above the belt
    /// and `spacing_mm` apart; the mesh has `mesh` steps per zone.
    ///
    /// # Panics
    ///
    /// If `n` or `mesh` is 0, `res` is less than 2, `h_mm` is not a positive number (or so
    /// small that the mesh has no step, as a subnormal number) or `spacing_mm` is not a
    /// number of 0 or more (NaN and infinity included). A belt height kept within
    /// 50..=10000 mm and a spacing within 0..=10000 mm, the limits of the settings, never
    /// panic.
    pub fn new(n: usize, res: usize, h_mm: f64, spacing_mm: f64, mesh: usize) -> Geometry {
        let half = h_mm * (FOV_DEG / 2.0).to_radians().tan();
        let zone = 2.0 * half / res as f64;
        let sx: Vec<f64> = (0..n)
            .map(|s| (s as f64 - (n - 1) as f64 / 2.0) * spacing_mm)
            .collect();
        let step = zone / mesh as f64;
        let x0 = sx.iter().copied().fold(f64::INFINITY, f64::min) - half;
        let x1 = sx.iter().copied().fold(f64::NEG_INFINITY, f64::max) + half;
        // Mesh steps across the belt; a height so small that the steps have no size (a
        // subnormal number) makes it infinite.
        let steps = (x1 - x0) / step;
        assert!(
            n >= 1
                && res >= 2
                && mesh >= 1
                && h_mm.is_finite()
                && h_mm > 0.0
                && half > 0.0
                && steps.is_finite()
                && spacing_mm.is_finite()
                && spacing_mm >= 0.0,
            "invalid geometry: n={n} res={res} mesh={mesh} height={h_mm} mm spacing={spacing_mm} mm"
        );
        // At most 500 columns; capped before the conversion so a huge count cannot overflow.
        let nx = steps.ceil().min(499.0) as usize + 1;
        let ny = res * mesh + 1;
        let xs_mm = linspace(x0, x1, nx);
        let ys_mm = linspace(-half, half, ny);

        let last = res as i64 - 1;
        // Index of the second of the four samples and the weights, for a position in zones.
        let lattice = |t: f64| {
            let t = t.clamp(0.0, last as f64);
            let i1 = (t.floor() as i64).min(last - 1);
            (i1, catmull_rom(t - i1 as f64))
        };
        let mut first = Vec::with_capacity(nx * ny + 1);
        let mut patches = Vec::new();
        first.push(0);
        for &py in &ys_mm {
            let (r1, wy) = lattice((py + half) / zone - 0.5);
            for &px in &xs_mm {
                for (s, &cx) in sx.iter().enumerate() {
                    if (px - cx).abs() > half + 1e-6 {
                        continue;
                    }
                    let (c1, wx) = lattice((px - (cx - half)) / zone - 0.5);
                    let mut patch = Patch {
                        sensor: s,
                        zone: [0; 16],
                        weight: [0.0; 16],
                    };
                    for (a, &ya) in wy.iter().enumerate() {
                        let row = (r1 + a as i64 - 1).clamp(0, last);
                        for (b, &xb) in wx.iter().enumerate() {
                            let col = (c1 + b as i64 - 1).clamp(0, last);
                            patch.zone[a * 4 + b] = (row * res as i64 + col) as u16;
                            patch.weight[a * 4 + b] = (ya * xb) as f32;
                        }
                    }
                    patches.push(patch);
                }
                first.push(patches.len());
            }
        }
        let col_covered: Vec<bool> = (0..nx).map(|ix| first[ix + 1] > first[ix]).collect();

        let mut runs = Vec::new();
        let mut j = 0;
        while j < nx {
            if col_covered[j] {
                let mut k = j;
                while k < nx && col_covered[k] {
                    k += 1;
                }
                if k - j >= 2 {
                    runs.push((j, k));
                }
                j = k;
            } else {
                j += 1;
            }
        }

        Geometry {
            n,
            res,
            nx,
            ny,
            h_mm,
            spacing_mm,
            half,
            zone,
            sx,
            xs: xs_mm.iter().map(|&x| x as f32).collect(),
            ys: ys_mm.iter().map(|&y| y as f32).collect(),
            col_covered,
            runs,
            cell_area: (xs_mm[1] - xs_mm[0]) * (ys_mm[1] - ys_mm[0]),
            xs_mm,
            ys_mm,
            first,
            patches,
        }
    }

    /// Belt area of one mesh cell, mm².
    pub fn cell_area_mm2(&self) -> f64 {
        self.cell_area
    }

    fn patches_of(&self, p: usize) -> &[Patch] {
        &self.patches[self.first[p]..self.first[p + 1]]
    }

    /// Whether `heights` holds the `res` × `res` zones of each sensor.
    fn fits(&self, heights: &[&[f32]]) -> bool {
        heights.len() == self.n && heights.iter().all(|h| h.len() == self.res * self.res)
    }

    /// The fused height map, mm: `ny` × `nx` row-major, clipped to 0..=`h_mm`, NaN in the
    /// columns no sensor sees.
    ///
    /// `heights` holds the zones of each sensor, row-major. Anything else (a wrong number of
    /// sensors or zones) is a programming error and gives a map of NaN.
    ///
    /// A NaN zone height stays local: it makes NaN only the mesh points whose weights use
    /// that zone (the original's dense product would spread it further; zone heights from
    /// [`crate::tare::Tare::heights`] are never NaN, so in practice this does not happen).
    pub fn fuse(&self, heights: &[&[f32]]) -> Vec<f32> {
        let mut out = vec![f32::NAN; self.nx * self.ny];
        if !self.fits(heights) {
            return out;
        }
        for iy in 0..self.ny {
            for ix in (0..self.nx).filter(|&ix| self.col_covered[ix]) {
                let p = iy * self.nx + ix;
                let patches = self.patches_of(p);
                let sum: f64 = patches.iter().map(|pt| pt.height(heights[pt.sensor])).sum();
                out[p] = (sum / patches.len() as f64).clamp(0.0, self.h_mm) as f32;
            }
        }
        out
    }

    /// Volume, mm³, seen by each combination of sensors (e.g. `[0]`, `[0, 1]`, `[0, 1, 2]`).
    ///
    /// Where sensors of a combination overlap their heights are averaged, as in the fused
    /// map, so overlapping ground is counted once; the combination of all sensors is the
    /// volume of the whole map. Sensors outside `0..n` are ignored. `heights` as for
    /// [`fuse`](Self::fuse); anything else gives zero volumes.
    pub fn subset_volumes(&self, heights: &[&[f32]], combos: &[Vec<usize>]) -> Vec<f64> {
        if !self.fits(heights) {
            return vec![0.0; combos.len()];
        }
        combos
            .iter()
            .map(|combo| {
                let mut total = 0.0;
                for p in 0..self.nx * self.ny {
                    let (mut sum, mut den) = (0.0, 0usize);
                    for pt in self
                        .patches_of(p)
                        .iter()
                        .filter(|pt| combo.contains(&pt.sensor))
                    {
                        sum += pt.height(heights[pt.sensor]);
                        den += 1;
                    }
                    if den > 0 {
                        total += (sum / den as f64).clamp(0.0, self.h_mm);
                    }
                }
                total * self.cell_area
            })
            .collect()
    }
}

/// The combinations of sensors with a volume of their own, each with its name: the single
/// sensors, the neighbouring pairs, the other pairs (only up to 3 sensors, else there are
/// too many), then all sensors together. For 3 sensors: S1, S2, S3, S1+S2, S2+S3, S1+S3,
/// S1+S2+S3.
pub fn sensor_combos(n: usize) -> Vec<(String, Vec<usize>)> {
    let mut combos: Vec<Vec<usize>> = (0..n).map(|s| vec![s]).collect();
    combos.extend((1..n).map(|s| vec![s - 1, s]));
    if n <= 3 {
        for a in 0..n {
            combos.extend((a + 2..n).map(|b| vec![a, b]));
        }
    }
    if n > 2 {
        combos.push((0..n).collect());
    }
    combos
        .into_iter()
        .map(|c| {
            let name: Vec<String> = c.iter().map(|s| format!("S{}", s + 1)).collect();
            (name.join("+"), c)
        })
        .collect()
}
