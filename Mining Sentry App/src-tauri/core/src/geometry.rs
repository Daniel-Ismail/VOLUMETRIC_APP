//! Geometry of the sensor row and the fused height map.
//!
//! Each sensor sees a square patch of the belt as `res` × `res` zones. The zones of all
//! sensors are interpolated (bicubic, Catmull-Rom) onto one fine mesh across the whole
//! row; where the patches of neighbouring sensors overlap their heights are averaged, each
//! sensor weighted by the distance to the edge of its own patch, so that a sensor fades out
//! towards its edge and the map has no step there. The weights depend only on the geometry,
//! so they are worked out once here and every frame is a short weighted sum per mesh point.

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

/// The runs `start..end` of covered columns, at least two columns long.
fn covered_runs(col_covered: &[bool]) -> Vec<(usize, usize)> {
    let nx = col_covered.len();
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
    runs
}

/// The 4 × 4 zones of one sensor that a mesh point is interpolated from. At the edge of
/// the patch some zones repeat; their weights simply add up.
#[derive(Clone)]
struct Patch {
    sensor: usize,
    /// Distance across the belt from the mesh point to the edge of the sensor's patch, mm.
    edge: f32,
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

    /// The interpolated validity of this patch, 0..=1; `valid` holds the zones of
    /// `self.sensor`. Exactly 1 when all its zones are valid.
    fn validity(&self, valid: &[bool]) -> f64 {
        if self.zone.iter().all(|&z| valid[usize::from(z)]) {
            return 1.0;
        }
        self.zone
            .iter()
            .zip(&self.weight)
            .filter(|&(&z, _)| valid[usize::from(z)])
            .map(|(_, &w)| f64::from(w))
            .sum::<f64>()
            .clamp(0.0, 1.0)
    }
}

/// Mesh and interpolation weights for `n` sensors in a row across the belt.
///
/// Distances are in mm: x runs across the belt (0 is the middle of the sensor row), y along
/// it (0 under the sensors). The mesh is `ny` rows of `nx` points, row-major.
#[derive(Clone)]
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
                        edge: (half - (px - cx).abs()).max(0.0) as f32,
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
            runs: covered_runs(&col_covered),
            col_covered,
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

    /// This geometry without the sensors marked in `aside`: the same mesh, but the ground
    /// only they see is no longer covered. A list that is not `n` long sets nothing aside.
    pub fn excluding(&self, aside: &[bool]) -> Geometry {
        let mut geo = self.clone();
        if aside.len() != self.n {
            return geo;
        }
        geo.first.clear();
        geo.patches.clear();
        geo.first.push(0);
        for p in 0..self.nx * self.ny {
            let kept = self.patches_of(p).iter().filter(|pt| !aside[pt.sensor]);
            geo.patches.extend(kept.cloned());
            geo.first.push(geo.patches.len());
        }
        geo.col_covered = (0..self.nx)
            .map(|ix| geo.first[ix + 1] > geo.first[ix])
            .collect();
        geo.runs = covered_runs(&geo.col_covered);
        geo
    }

    /// Whether `zones` holds the `res` × `res` zones of each sensor.
    fn fits<T>(&self, zones: &[&[T]]) -> bool {
        zones.len() == self.n && zones.iter().all(|z| z.len() == self.res * self.res)
    }

    /// Calls `each` with every patch that counts at mesh point `p` and its weight; the
    /// weights sum to 1. Gives false, without a call, where no patch counts.
    ///
    /// A patch weighs its distance to the edge times its validity (`valid`, by sensor and
    /// zone; without it every zone is valid). Where that leaves nothing the distances alone
    /// count, and where these are all 0 the patches share equally. With `members` only the
    /// patches of these sensors count.
    fn for_each_weight(
        &self,
        p: usize,
        valid: Option<&[&[bool]]>,
        members: Option<&[usize]>,
        mut each: impl FnMut(&Patch, f64),
    ) -> bool {
        let patches = || {
            self.patches_of(p)
                .iter()
                .filter(|pt| members.is_none_or(|m| m.contains(&pt.sensor)))
        };
        if patches().next().is_none() {
            return false;
        }
        let on_edge = patches().all(|pt| pt.edge == 0.0);
        let edge = |pt: &Patch| if on_edge { 1.0 } else { f64::from(pt.edge) };
        let used = |pt: &Patch| edge(pt) * valid.map_or(1.0, |v| pt.validity(v[pt.sensor]));
        let sum: f64 = patches().map(used).sum();
        if sum > 0.0 {
            patches().for_each(|pt| each(pt, used(pt) / sum));
        } else {
            let sum: f64 = patches().map(edge).sum();
            patches().for_each(|pt| each(pt, edge(pt) / sum));
        }
        true
    }

    /// The combined height at mesh point `p`, 0..=`h_mm`, with the weights of
    /// [`for_each_weight`](Self::for_each_weight); `None` where no patch counts. A patch
    /// without weight has no say, whatever its zones hold.
    fn combine(
        &self,
        p: usize,
        heights: &[&[f32]],
        valid: Option<&[&[bool]]>,
        members: Option<&[usize]>,
    ) -> Option<f64> {
        let mut sum = 0.0;
        let seen = self.for_each_weight(p, valid, members, |pt, w| {
            if w > 0.0 {
                sum += w * pt.height(heights[pt.sensor]);
            }
        });
        seen.then(|| sum.clamp(0.0, self.h_mm))
    }

    /// The sensors that see mesh point `p` (row-major, `iy * nx + ix`), in order.
    pub fn point_sensors(&self, p: usize) -> Vec<usize> {
        self.patches_of(p).iter().map(|pt| pt.sensor).collect()
    }

    /// The sensors that see mesh point `p`, each with its weight in the fused map when every
    /// zone is valid: its distance to the edge of its patch as a share of the sum of these
    /// distances. Equal shares where they are all 0; empty where no sensor looks.
    pub fn point_weights(&self, p: usize) -> Vec<(usize, f64)> {
        let mut weights = Vec::new();
        self.for_each_weight(p, None, None, |pt, w| weights.push((pt.sensor, w)));
        weights
    }

    /// The height map of one sensor alone, mm: `ny` × `nx` row-major, clipped to
    /// 0..=`h_mm`, NaN where it does not look. `heights` holds its `res` × `res` zones;
    /// anything else gives a map of NaN.
    pub fn sensor_surface(&self, sensor: usize, heights: &[f32]) -> Vec<f32> {
        let mut out = vec![f32::NAN; self.nx * self.ny];
        if heights.len() != self.res * self.res {
            return out;
        }
        for (p, h) in out.iter_mut().enumerate() {
            if let Some(pt) = self.patches_of(p).iter().find(|pt| pt.sensor == sensor) {
                *h = pt.height(heights).clamp(0.0, self.h_mm) as f32;
            }
        }
        out
    }

    /// The fused height map, mm: `ny` × `nx` row-major, clipped to 0..=`h_mm`, NaN in the
    /// columns no sensor sees. Where sensors overlap they are weighted as in
    /// [`point_weights`](Self::point_weights).
    ///
    /// `heights` holds the zones of each sensor, row-major. Anything else (a wrong number of
    /// sensors or zones) is a programming error and gives a map of NaN.
    ///
    /// A NaN zone height stays local: it makes NaN only the mesh points whose weights use
    /// that zone (the original's dense product would spread it further; zone heights from
    /// [`crate::tare::Tare::heights`] are never NaN, so in practice this does not happen).
    pub fn fuse(&self, heights: &[&[f32]]) -> Vec<f32> {
        self.fuse_with(heights, None)
    }

    /// The fused height map as [`fuse`](Self::fuse), with a sensor counting less where its
    /// zones are not valid, so that its neighbour takes over. Where nothing valid is left
    /// the given heights are used with the plain weights.
    ///
    /// `valid` holds the zones of each sensor like `heights`; any other shape counts as all
    /// valid.
    pub fn fuse_valid(&self, heights: &[&[f32]], valid: &[&[bool]]) -> Vec<f32> {
        self.fuse_with(heights, Some(valid))
    }

    /// The height map to draw: [`fuse_valid`](Self::fuse_valid), each point kept between the
    /// lowest and the highest of the valid zones around it, so that the interpolation does
    /// not rise above the top of a box or dip below its foot. For drawing only; every figure
    /// comes from the fused map itself.
    ///
    /// The zones around a point are, for each sensor that sees it, those whose centres
    /// bracket it: two by two, fewer at the edge of the patch. Without a valid one the point
    /// keeps its fused height. Arguments of another shape count as for `fuse_valid`.
    pub fn fuse_display(&self, heights: &[&[f32]], valid: &[&[bool]]) -> Vec<f32> {
        let mut out = self.fuse_valid(heights, valid);
        if !self.fits(heights) {
            return out;
        }
        let valid = Some(valid).filter(|v| self.fits(v));
        for (p, h) in out.iter_mut().enumerate().filter(|(_, h)| h.is_finite()) {
            let (x, y) = (self.xs_mm[p % self.nx], self.ys_mm[p / self.nx]);
            let (mut lo, mut hi) = (f32::INFINITY, f32::NEG_INFINITY);
            for s in self.patches_of(p).iter().map(|pt| pt.sensor) {
                let (c0, c1, r0, r1) = self.zone_bounds(s, x, y);
                for row in r0..=r1 {
                    for col in c0..=c1 {
                        let z = row * self.res + col;
                        if valid.is_none_or(|v| v[s][z]) {
                            lo = lo.min(heights[s][z]);
                            hi = hi.max(heights[s][z]);
                        }
                    }
                }
            }
            if lo <= hi {
                // The fused map lies within 0..=h_mm, and so do its bounds.
                let top = self.h_mm as f32;
                *h = h.clamp(lo.clamp(0.0, top), hi.clamp(0.0, top));
            }
        }
        out
    }

    /// The zones of sensor `s` whose centres bracket the point (`x`, `y`), mm: the first and
    /// the last column, then the first and the last row.
    fn zone_bounds(&self, s: usize, x: f64, y: f64) -> (usize, usize, usize, usize) {
        let last = (self.res - 1) as f64;
        let around = |from_edge: f64| {
            let u = from_edge / self.zone - 0.5;
            let index = |v: f64| v.clamp(0.0, last) as usize;
            (index(u.floor()), index(u.ceil()))
        };
        let (c0, c1) = around(x - (self.sx[s] - self.half));
        let (r0, r1) = around(y + self.half);
        (c0, c1, r0, r1)
    }

    fn fuse_with(&self, heights: &[&[f32]], valid: Option<&[&[bool]]>) -> Vec<f32> {
        let mut out = vec![f32::NAN; self.nx * self.ny];
        if !self.fits(heights) {
            return out;
        }
        let valid = valid.filter(|v| self.fits(v));
        for (p, h) in out.iter_mut().enumerate() {
            if let Some(height) = self.combine(p, heights, valid, None) {
                *h = height as f32;
            }
        }
        out
    }

    /// Volume, mm³, seen by each combination of sensors (e.g. `[0]`, `[0, 1]`, `[0, 1, 2]`).
    ///
    /// Where sensors of a combination overlap they are weighted as in the fused map, so
    /// overlapping ground is counted once; the combination of all sensors is the volume of
    /// the whole map. Sensors outside `0..n` are ignored. `heights` as for
    /// [`fuse`](Self::fuse); anything else gives zero volumes.
    pub fn subset_volumes(&self, heights: &[&[f32]], combos: &[Vec<usize>]) -> Vec<f64> {
        self.volumes_with(heights, None, combos)
    }

    /// The volumes as [`subset_volumes`](Self::subset_volumes), weighted by validity as in
    /// [`fuse_valid`](Self::fuse_valid).
    pub fn subset_volumes_valid(
        &self,
        heights: &[&[f32]],
        valid: &[&[bool]],
        combos: &[Vec<usize>],
    ) -> Vec<f64> {
        self.volumes_with(heights, Some(valid), combos)
    }

    fn volumes_with(
        &self,
        heights: &[&[f32]],
        valid: Option<&[&[bool]]>,
        combos: &[Vec<usize>],
    ) -> Vec<f64> {
        if !self.fits(heights) {
            return vec![0.0; combos.len()];
        }
        let valid = valid.filter(|v| self.fits(v));
        combos
            .iter()
            .map(|combo| {
                let total = (0..self.nx * self.ny)
                    .filter_map(|p| self.combine(p, heights, valid, Some(combo)))
                    .fold(0.0, |total, h| total + h);
                total * self.cell_area
            })
            .collect()
    }

    /// The share of each sensor in the fused map of [`fuse_valid`](Self::fuse_valid), %: its
    /// mean weight over the covered mesh points. The shares sum to 100; all are 0 when no
    /// point is covered.
    pub fn weight_shares(&self, valid: &[&[bool]]) -> Vec<f64> {
        let valid = Some(valid).filter(|v| self.fits(v));
        let mut shares = vec![0.0; self.n];
        let mut covered = 0usize;
        for p in 0..self.nx * self.ny {
            if self.for_each_weight(p, valid, None, |pt, w| shares[pt.sensor] += w) {
                covered += 1;
            }
        }
        if covered > 0 {
            for share in &mut shares {
                *share *= 100.0 / covered as f64;
            }
        }
        shares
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
