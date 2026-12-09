//! The key figures of one fused height map.

use crate::geometry::Geometry;

/// Key figures of a fused height map; heights in mm.
#[derive(Debug, Clone, PartialEq)]
pub struct Kpis {
    /// Highest point of the load.
    pub peak_mm: f64,
    /// Mean height where the belt is loaded (above the deadband).
    pub mean_mm: f64,
    /// Share of the seen belt that is loaded, %.
    pub occ_pct: f64,
    /// Volume on the seen belt, mm³.
    pub vol_mm3: f64,
    /// Mean cross-section of the load over the length of the map, mm².
    pub xsec_mm2: f64,
    /// Highest point of each mesh column (NaN where no sensor looks).
    pub profile: Vec<f32>,
    /// Area under the profile, mm².
    pub profile_mm2: f64,
    /// Volume per sensor combination, mm³, as given.
    pub volume_row: Vec<(String, f64)>,
}

/// The key figures of `surface` (a map from [`Geometry::fuse`]). Heights up to
/// `deadband_mm` count as empty belt. `volume_row` (from [`Geometry::subset_volumes`]) is
/// passed through unchanged.
///
/// A surface of the wrong size is a programming error and is treated as one nobody sees.
pub fn compute(
    surface: &[f32],
    geo: &Geometry,
    deadband_mm: f64,
    volume_row: Vec<(String, f64)>,
) -> Kpis {
    let (nx, ny) = (geo.nx, geo.ny);
    let seen = surface.len() == nx * ny;
    let mut profile = vec![f32::NAN; nx];
    let (mut peak, mut any) = (f64::NEG_INFINITY, false);
    let (mut count, mut loaded, mut loaded_sum, mut total) = (0usize, 0usize, 0.0, 0.0);
    for ix in (0..nx).filter(|&ix| seen && geo.col_covered[ix]) {
        let mut top = f32::NAN;
        for iy in 0..ny {
            let h = surface[iy * nx + ix];
            count += 1;
            if h.is_nan() {
                continue;
            }
            top = if top.is_nan() { h } else { top.max(h) };
            let h = f64::from(h);
            any = true;
            peak = peak.max(h);
            total += h;
            if h > deadband_mm {
                loaded += 1;
                loaded_sum += h;
            }
        }
        profile[ix] = top;
    }

    let peak_mm = match (count, any) {
        (0, _) => 0.0,
        (_, false) => f64::NAN,
        _ => peak,
    };
    let mean_mm = if loaded > 0 {
        loaded_sum / loaded as f64
    } else {
        0.0
    };
    let occ_pct = if count > 0 {
        100.0 * loaded as f64 / count as f64
    } else {
        0.0
    };
    let vol_mm3 = total * geo.cell_area_mm2();
    let xsec_mm2 = vol_mm3 / (geo.ys_mm[ny - 1] - geo.ys_mm[0]);

    let mut profile_mm2 = 0.0;
    for &(a, b) in &geo.runs {
        for i in a + 1..b {
            let y0 = f64::from(profile[i - 1]);
            let y1 = f64::from(profile[i]);
            let (y0, y1) = (
                if y0.is_nan() { 0.0 } else { y0 },
                if y1.is_nan() { 0.0 } else { y1 },
            );
            profile_mm2 += (geo.xs_mm[i] - geo.xs_mm[i - 1]) * (y1 + y0) / 2.0;
        }
    }

    Kpis {
        peak_mm,
        mean_mm,
        occ_pct,
        vol_mm3,
        xsec_mm2,
        profile,
        profile_mm2,
        volume_row,
    }
}
