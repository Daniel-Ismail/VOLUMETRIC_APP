mod common;

use mining_sentry_core::geometry::{Geometry, sensor_combos};
use mining_sentry_core::kpis;
use serde_json::Value;

use common::{load, num};

const DEADBAND_MM: f64 = 15.0;

fn floats(v: &Value) -> Vec<f64> {
    v.as_array().unwrap().iter().map(num).collect()
}

/// `got` within 0.1 % of `want`.
fn close(got: f64, want: f64) -> bool {
    (got - want).abs() <= 1e-3 * want.abs()
}

/// A height in mm within 0.1 % or 0.05 mm of the reference, whichever is larger;
/// NaN only where the reference is NaN.
fn close_mm(got: f64, want: f64) -> bool {
    if want.is_nan() || got.is_nan() {
        return want.is_nan() && got.is_nan();
    }
    (got - want).abs() <= (1e-3 * want.abs()).max(0.05)
}

/// Area under the reference profile, summed over its runs of covered columns.
fn profile_area(prof: &[f64], xs: &[f64]) -> f64 {
    let mut area = 0.0;
    let mut j = 0;
    while j < prof.len() {
        if prof[j].is_nan() {
            j += 1;
            continue;
        }
        let mut k = j;
        while k < prof.len() && !prof[k].is_nan() {
            k += 1;
        }
        for i in j + 1..k {
            area += 0.5 * (prof[i] + prof[i - 1]) * (xs[i] - xs[i - 1]);
        }
        j = k;
    }
    area
}

#[test]
fn fusion_matches_the_viewer() {
    let vectors = load("fusion");
    let cases = vectors["cases"].as_array().unwrap();
    assert!(!cases.is_empty());
    for case in cases {
        let name = case["name"].as_str().unwrap();
        let input = &case["input"];
        let want = &case["expected"];
        let n = input["n"].as_u64().unwrap() as usize;
        let res = input["res"].as_u64().unwrap() as usize;
        let geo = Geometry::new(
            n,
            res,
            num(&input["H"]),
            num(&input["W"]),
            input["mesh"].as_u64().unwrap() as usize,
        );

        let xs = floats(&want["xs"]);
        let ys = floats(&want["ys"]);
        assert_eq!((geo.nx, geo.ny), (xs.len(), ys.len()), "{name}: mesh size");
        for (i, (&g, &w)) in geo.xs.iter().zip(&xs).enumerate() {
            assert!(
                (f64::from(g) - w).abs() < 1e-3,
                "{name}: xs[{i}] {g} != {w}"
            );
        }
        for (i, (&g, &w)) in geo.ys.iter().zip(&ys).enumerate() {
            assert!(
                (f64::from(g) - w).abs() < 1e-3,
                "{name}: ys[{i}] {g} != {w}"
            );
        }
        let cell = num(&want["cell_area"]);
        assert!(
            (geo.cell_area_mm2() - cell).abs() <= 1e-9 * cell,
            "{name}: cell area"
        );

        let heights: Vec<Vec<f32>> = input["heights"]
            .as_array()
            .unwrap()
            .iter()
            .map(|m| {
                m.as_array()
                    .unwrap()
                    .iter()
                    .flat_map(|row| row.as_array().unwrap().iter().map(|x| num(x) as f32))
                    .collect()
            })
            .collect();
        assert_eq!(heights.len(), n, "{name}: sensors");
        let zones: Vec<&[f32]> = heights.iter().map(|h| &h[..]).collect();

        let surface = geo.fuse(&zones);
        assert_eq!(surface.len(), geo.ny * geo.nx, "{name}: surface size");
        let rows = want["fuse"].as_array().unwrap();
        assert_eq!(rows.len(), geo.ny, "{name}: surface rows");
        for (iy, row) in rows.iter().enumerate() {
            let row = floats(row);
            assert_eq!(row.len(), geo.nx, "{name}: surface row {iy}");
            for (ix, &w) in row.iter().enumerate() {
                let g = f64::from(surface[iy * geo.nx + ix]);
                assert!(close_mm(g, w), "{name}: surface[{iy}][{ix}] {g} != {w}");
            }
        }

        let combos = sensor_combos(n);
        let want_combos: Vec<Vec<usize>> = want["combos"]
            .as_array()
            .unwrap()
            .iter()
            .map(|c| {
                c.as_array()
                    .unwrap()
                    .iter()
                    .map(|s| s.as_u64().unwrap() as usize)
                    .collect()
            })
            .collect();
        let got_combos: Vec<Vec<usize>> = combos.iter().map(|(_, c)| c.clone()).collect();
        assert_eq!(got_combos, want_combos, "{name}: combinations");
        if n == 3 {
            let labels: Vec<&str> = combos.iter().map(|(l, _)| l.as_str()).collect();
            assert_eq!(
                labels,
                ["S1", "S2", "S3", "S1+S2", "S2+S3", "S1+S3", "S1+S2+S3"],
                "{name}: combination names"
            );
        }

        let vols = geo.subset_volumes(&zones, &got_combos);
        let want_vols = floats(&want["subset_volumes"]);
        let want_row = floats(&want["volume_row"]);
        assert_eq!(vols.len(), want_vols.len(), "{name}: volumes");
        for (i, (&g, &w)) in vols.iter().zip(&want_vols).enumerate() {
            assert!(close(g, w), "{name}: volume {i} {g} != {w}");
            assert!(
                close(g, want_row[i]),
                "{name}: volume row {i} {g} != {}",
                want_row[i]
            );
        }

        let row: Vec<(String, f64)> = combos
            .iter()
            .map(|(l, _)| l.clone())
            .zip(vols.iter().copied())
            .collect();
        let k = kpis::compute(&surface, &geo, DEADBAND_MM, row.clone());
        assert!(
            close(k.peak_mm, num(&want["peak_mm"])),
            "{name}: peak {}",
            k.peak_mm
        );
        assert!(
            close(k.mean_mm, num(&want["mean_mm"])),
            "{name}: mean {}",
            k.mean_mm
        );
        assert!(
            close(k.occ_pct, num(&want["occ_pct"])),
            "{name}: occupied {}",
            k.occ_pct
        );
        let vol = num(&want["vol_mm3"]);
        assert!(close(k.vol_mm3, vol), "{name}: volume {}", k.vol_mm3);
        let xsec = vol / (ys[ys.len() - 1] - ys[0]);
        assert!(
            close(k.xsec_mm2, xsec),
            "{name}: cross-section {}",
            k.xsec_mm2
        );
        assert_eq!(k.volume_row, row, "{name}: volume row passes through");

        let prof = floats(&want["profile"]);
        assert_eq!(k.profile.len(), prof.len(), "{name}: profile size");
        for (i, (&g, &w)) in k.profile.iter().zip(&prof).enumerate() {
            let g = f64::from(g);
            let ok = if w.is_nan() {
                g.is_nan()
            } else {
                (g - w).abs() <= 0.05
            };
            assert!(ok, "{name}: profile[{i}] {g} != {w}");
        }
        let area = profile_area(&prof, &xs);
        assert!(
            close(k.profile_mm2, area),
            "{name}: profile area {} != {area}",
            k.profile_mm2
        );
    }
}

#[test]
fn flat_layer_at_resolution_4() {
    let geo = Geometry::new(3, 4, 800.0, 300.0, 4);
    let layer = vec![100.0f32; 16];
    let zones: Vec<&[f32]> = vec![&layer; 3];
    let surface = geo.fuse(&zones);
    assert_eq!(surface.len(), geo.nx * geo.ny);
    // The three patches overlap, so every column is seen.
    assert!(geo.col_covered.iter().all(|&c| c));
    for (p, &h) in surface.iter().enumerate() {
        assert!(!h.is_nan(), "surface[{p}] is NaN");
        assert!((f64::from(h) - 100.0).abs() <= 0.05, "surface[{p}] {h}");
    }

    let combos = sensor_combos(3);
    let sets: Vec<Vec<usize>> = combos.iter().map(|(_, c)| c.clone()).collect();
    let vols = geo.subset_volumes(&zones, &sets);
    assert_eq!(vols.len(), 7);
    assert!(vols.iter().all(|v| v.is_finite() && *v > 0.0), "{vols:?}");

    let k = kpis::compute(&surface, &geo, DEADBAND_MM, Vec::new());
    let cells = (geo.nx * geo.ny) as f64;
    let want = 100.0 * cells * geo.cell_area_mm2();
    assert!(close(k.vol_mm3, want), "volume {} != {want}", k.vol_mm3);
    assert!(close(vols[6], want), "all sensors {} != {want}", vols[6]);
}

#[test]
fn a_bad_height_or_spacing_is_named_in_the_panic() {
    for (h, w) in [
        (f64::NAN, 300.0),
        (f64::INFINITY, 300.0),
        (0.0, 300.0),
        (-800.0, 300.0),
        (800.0, f64::NAN),
        (800.0, -1.0),
    ] {
        let err = std::panic::catch_unwind(|| Geometry::new(3, 8, h, w, 4))
            .err()
            .unwrap_or_else(|| panic!("h={h} w={w}: no panic"));
        let text = err
            .downcast_ref::<String>()
            .cloned()
            .or_else(|| err.downcast_ref::<&str>().map(|s| s.to_string()))
            .unwrap_or_default();
        assert!(text.starts_with("invalid geometry"), "h={h} w={w}: {text}");
    }
}

#[test]
#[should_panic(expected = "invalid geometry")]
fn a_subnormal_height_fails_the_geometry_check() {
    // A height so small that the zones have no size: refused by the check, not by an index
    // out of bounds further on.
    Geometry::new(3, 8, 1e-310, 300.0, 4);
}
