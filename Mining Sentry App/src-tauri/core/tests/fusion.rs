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

/// The zone heights of one reference case, a row-major list per sensor.
fn case_heights(case: &Value) -> Vec<Vec<f32>> {
    case["input"]["heights"]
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
        .collect()
}

fn case_geometry(case: &Value) -> Geometry {
    let input = &case["input"];
    Geometry::new(
        input["n"].as_u64().unwrap() as usize,
        input["res"].as_u64().unwrap() as usize,
        num(&input["H"]),
        num(&input["W"]),
        input["mesh"].as_u64().unwrap() as usize,
    )
}

/// The reference surface of a case, row-major.
fn case_surface(case: &Value) -> Vec<f64> {
    let rows = case["expected"]["fuse"].as_array().unwrap();
    rows.iter().flat_map(floats).collect()
}

fn views<T>(v: &[Vec<T>]) -> Vec<&[T]> {
    v.iter().map(|x| &x[..]).collect()
}

/// The reference case called `name`.
fn named_case<'a>(vectors: &'a Value, name: &str) -> &'a Value {
    let cases = vectors["cases"].as_array().unwrap();
    cases
        .iter()
        .find(|c| c["name"] == name)
        .unwrap_or_else(|| panic!("no case {name:?}"))
}

/// The smallest and the largest finite value.
fn finite_range(values: &[f32]) -> (f32, f32) {
    values
        .iter()
        .filter(|v| v.is_finite())
        .fold((f32::INFINITY, f32::NEG_INFINITY), |(lo, hi), &v| {
            (lo.min(v), hi.max(v))
        })
}

/// Repeatable pseudo-random zone heights in 0..800 mm (a linear congruential generator).
fn random_heights(n: usize, zones: usize) -> Vec<Vec<f32>> {
    let mut state = 12345u32;
    let mut next = || {
        state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        (f64::from(state) / 4_294_967_296.0 * 800.0) as f32
    };
    (0..n)
        .map(|_| (0..zones).map(|_| next()).collect())
        .collect()
}

/// Equal bit for bit, NaN included.
fn assert_identical(a: &[f32], b: &[f32]) {
    assert_eq!(a.len(), b.len());
    for (p, (x, y)) in a.iter().zip(b).enumerate() {
        assert_eq!(x.to_bits(), y.to_bits(), "point {p}: {x} != {y}");
    }
}

/// The smallest and the largest value of the surfaces `of` at point `p`.
fn span(surfaces: &[Vec<f32>], of: &[usize], p: usize) -> (f32, f32) {
    of.iter()
        .map(|&s| surfaces[s][p])
        .fold((f32::INFINITY, f32::NEG_INFINITY), |(lo, hi), v| {
            assert!(!v.is_nan(), "point {p}: a covering sensor without a height");
            (lo.min(v), hi.max(v))
        })
}

#[test]
fn fusion_matches_the_viewer_outside_the_overlaps() {
    let vectors = load("fusion");
    let cases = vectors["cases"].as_array().unwrap();
    assert!(!cases.is_empty());
    let mut flat_cases = 0;
    for case in cases {
        let name = case["name"].as_str().unwrap();
        let want = &case["expected"];
        let geo = case_geometry(case);
        let flat = name == "flat 100 mm layer";
        flat_cases += usize::from(flat);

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

        let heights = case_heights(case);
        assert_eq!(heights.len(), geo.n, "{name}: sensors");
        let zones = views(&heights);
        let surface = geo.fuse(&zones);
        let want_surface = case_surface(case);
        assert_eq!(surface.len(), geo.ny * geo.nx, "{name}: surface size");
        assert_eq!(surface.len(), want_surface.len(), "{name}: surface size");
        let mut alone = 0;
        for (p, (&g, &w)) in surface.iter().zip(&want_surface).enumerate() {
            assert_eq!(g.is_nan(), w.is_nan(), "{name}: coverage of point {p}");
            let single = geo.point_sensors(p).len() == 1;
            alone += usize::from(single);
            if single || flat {
                assert!(close_mm(f64::from(g), w), "{name}: surface[{p}] {g} != {w}");
            }
        }
        assert!(alone > 0, "{name}: no point outside the overlaps");

        let combos = sensor_combos(geo.n);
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
        let labels: Vec<&str> = combos.iter().map(|(l, _)| l.as_str()).collect();
        assert_eq!(
            labels,
            ["S1", "S2", "S3", "S1+S2", "S2+S3", "S1+S3", "S1+S2+S3"],
            "{name}: combination names"
        );

        let vols = geo.subset_volumes(&zones, &got_combos);
        let want_vols = floats(&want["subset_volumes"]);
        assert_eq!(vols.len(), want_vols.len(), "{name}: volumes");
        // A sensor on its own has no overlap; in the flat layer all sensors agree.
        let checked = if flat { vols.len() } else { geo.n };
        for (i, (&g, &w)) in vols.iter().zip(&want_vols).enumerate().take(checked) {
            assert!(close(g, w), "{name}: volume {i} {g} != {w}");
        }

        let k = kpis::compute(&surface, &geo, DEADBAND_MM, Vec::new());
        let prof = floats(&want["profile"]);
        assert_eq!(k.profile.len(), prof.len(), "{name}: profile size");
        for (ix, (&g, &w)) in k.profile.iter().zip(&prof).enumerate() {
            if geo.point_sensors(ix).len() == 1 || flat {
                assert!(
                    close_mm(f64::from(g), w),
                    "{name}: profile[{ix}] {g} != {w}"
                );
            }
        }
    }
    assert_eq!(flat_cases, 1, "the flat layer case");
}

#[test]
fn key_figures_match_the_viewer_for_its_surface() {
    let vectors = load("fusion");
    let cases = vectors["cases"].as_array().unwrap();
    assert!(!cases.is_empty());
    for case in cases {
        let name = case["name"].as_str().unwrap();
        let want = &case["expected"];
        let geo = case_geometry(case);
        let surface: Vec<f32> = case_surface(case).iter().map(|&h| h as f32).collect();
        let row: Vec<(String, f64)> = sensor_combos(geo.n)
            .into_iter()
            .map(|(l, _)| l)
            .zip(floats(&want["volume_row"]))
            .collect();
        assert_eq!(row.len(), 7, "{name}: volume row");

        let k = kpis::compute(&surface, &geo, DEADBAND_MM, row.clone());
        let vol = num(&want["vol_mm3"]);
        let ys = floats(&want["ys"]);
        let xsec = vol / (ys[ys.len() - 1] - ys[0]);
        for (what, got, want) in [
            ("peak", k.peak_mm, num(&want["peak_mm"])),
            ("mean", k.mean_mm, num(&want["mean_mm"])),
            ("occupied", k.occ_pct, num(&want["occ_pct"])),
            ("volume", k.vol_mm3, vol),
            ("cross-section", k.xsec_mm2, xsec),
        ] {
            assert!(close(got, want), "{name}: {what} {got} != {want}");
        }
        assert_eq!(k.volume_row, row, "{name}: volume row passes through");

        let prof = floats(&want["profile"]);
        assert_eq!(k.profile.len(), prof.len(), "{name}: profile size");
        for (i, (&g, &w)) in k.profile.iter().zip(&prof).enumerate() {
            assert!(close_mm(f64::from(g), w), "{name}: profile[{i}] {g} != {w}");
        }
        let area = profile_area(&prof, &floats(&want["xs"]));
        assert!(
            close(k.profile_mm2, area),
            "{name}: profile area {} != {area}",
            k.profile_mm2
        );
    }
}

#[test]
fn weights_sum_to_one_and_follow_the_tent() {
    let g = Geometry::new(3, 8, 800.0, 300.0, 4);
    for p in 0..g.nx * g.ny {
        let w = g.point_weights(p);
        let sensors: Vec<usize> = w.iter().map(|&(s, _)| s).collect();
        assert_eq!(sensors, g.point_sensors(p));
        if w.is_empty() {
            assert!(!g.col_covered[p % g.nx]);
            continue;
        }
        let sum: f64 = w.iter().map(|(_, v)| v).sum();
        assert!((sum - 1.0).abs() < 1e-9);
        assert!(w.iter().all(|(_, v)| (0.0..=1.0).contains(v)));
        let x = f64::from(g.xs[p % g.nx]);
        let d: Vec<f64> = w
            .iter()
            .map(|(s, _)| (g.half - (x - g.sx[*s]).abs()).max(0.0))
            .collect();
        let ds: f64 = d.iter().sum();
        for (k, (_, v)) in w.iter().enumerate() {
            let want = if ds > 0.0 {
                d[k] / ds
            } else {
                1.0 / w.len() as f64
            };
            assert!((v - want).abs() < 1e-6, "point {p}: {v} != {want}");
        }
        if w.len() == 1 {
            assert!((w[0].1 - 1.0).abs() < 1e-12);
        }
    }

    let middle = (0..g.nx)
        .min_by(|&a, &b| g.xs[a].abs().total_cmp(&g.xs[b].abs()))
        .unwrap();
    let w = g.point_weights(middle);
    assert_eq!(w.len(), 3);
    for ((s, v), want) in w.into_iter().zip([0.08, 0.84, 0.08]) {
        assert!((v - want).abs() <= 0.03, "S{} {v} != {want}", s + 1);
    }
}

#[test]
fn sensors_that_only_touch_share_equally() {
    let half = Geometry::new(1, 8, 800.0, 0.0, 4).half;
    let g = Geometry::new(2, 8, 800.0, 2.0 * half, 4);
    let shared: Vec<usize> = (0..g.nx)
        .filter(|&ix| g.point_sensors(ix).len() == 2)
        .collect();
    assert_eq!(shared, [g.nx / 2], "only the column between the two");
    assert_eq!(g.point_weights(shared[0]), [(0, 0.5), (1, 0.5)]);
}

#[test]
fn the_fused_height_is_a_convex_combination() {
    let g = Geometry::new(3, 8, 800.0, 300.0, 4);
    let heights = random_heights(3, 64);
    let surfaces: Vec<Vec<f32>> = (0..3).map(|s| g.sensor_surface(s, &heights[s])).collect();
    for (p, &h) in g.fuse(&views(&heights)).iter().enumerate() {
        let sensors = g.point_sensors(p);
        for (s, surface) in surfaces.iter().enumerate() {
            assert_eq!(surface[p].is_nan(), !sensors.contains(&s), "point {p}");
        }
        if sensors.is_empty() {
            assert!(h.is_nan());
            continue;
        }
        let (lo, hi) = span(&surfaces, &sensors, p);
        assert!(
            lo - 1e-3 <= h && h <= hi + 1e-3,
            "point {p}: {h} not in {lo}..={hi}"
        );
    }
}

#[test]
fn the_fused_surface_is_continuous_across_coverage_edges() {
    let g = Geometry::new(3, 8, 800.0, 300.0, 4);
    let heights = [vec![100.0f32; 64], vec![300.0; 64], vec![300.0; 64]];
    let surfaces: Vec<Vec<f32>> = (0..3).map(|s| g.sensor_surface(s, &heights[s])).collect();
    let mean: Vec<f32> = (0..g.nx * g.ny)
        .map(|p| {
            let sensors = g.point_sensors(p);
            sensors.iter().map(|&s| surfaces[s][p]).sum::<f32>() / sensors.len() as f32
        })
        .collect();
    // The largest step between two adjacent covered columns of a row.
    let largest_step = |surface: &[f32]| {
        surface
            .chunks(g.nx)
            .flat_map(|row| row.windows(2))
            .map(|w| (w[1] - w[0]).abs())
            .filter(|d| !d.is_nan())
            .fold(0.0, f32::max)
    };
    let step = largest_step(&g.fuse(&views(&heights)));
    assert!(step > 0.0 && step <= 15.0, "step of {step} mm");
    let step = largest_step(&mean);
    assert!(step >= 30.0, "the plain mean steps by {step} mm only");
}

#[test]
fn invalid_zones_hand_over_to_the_neighbour() {
    let vectors = load("fusion");
    let case = vectors["cases"]
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["name"] == "box on sensor 2")
        .unwrap();
    let g = case_geometry(case);
    let heights = case_heights(case);
    let zones = views(&heights);
    let surfaces: Vec<Vec<f32>> = (0..3).map(|s| g.sensor_surface(s, &heights[s])).collect();

    let mut valid = vec![vec![true; 64]; 3];
    assert_identical(&g.fuse_valid(&zones, &views(&valid)), &g.fuse(&zones));

    valid[1].fill(false);
    let fused = g.fuse_valid(&zones, &views(&valid));
    let (mut pairs, mut triples) = (0, 0);
    for (p, &h) in fused.iter().enumerate() {
        match g.point_sensors(p)[..] {
            [0, 1] | [1, 2] => {
                let other = if g.point_sensors(p)[0] == 0 { 0 } else { 2 };
                let want = surfaces[other][p];
                assert!((h - want).abs() <= 1e-3, "point {p}: {h} != {want}");
                pairs += 1;
            }
            [0, 1, 2] => {
                let (lo, hi) = span(&surfaces, &[0, 2], p);
                assert!(
                    lo - 1e-3 <= h && h <= hi + 1e-3,
                    "point {p}: {h} not in {lo}..={hi}"
                );
                triples += 1;
            }
            [1] => panic!("point {p}: S2 has no ground of its own at this geometry"),
            _ => {}
        }
    }
    assert!(pairs > 0 && triples > 0);

    // With no valid zone at all the plain weights and the given heights are used.
    let none = vec![vec![false; 64]; 3];
    assert_identical(&g.fuse_valid(&zones, &views(&none)), &g.fuse(&zones));
}

#[test]
fn a_partly_valid_patch_counts_by_its_interpolated_validity() {
    let g = Geometry::new(3, 8, 800.0, 300.0, 4);
    let heights = [vec![100.0f32; 64], vec![300.0; 64], vec![300.0; 64]];
    let mut valid = vec![vec![true; 64]; 3];
    for (z, v) in valid[1].iter_mut().enumerate() {
        *v = z / 8 >= 4;
    }
    let fused = g.fuse_valid(&views(&heights), &views(&valid));
    // On the middle row, between the invalid and the valid half, S2 is half valid.
    let row = g.ny / 2;
    let mut checked = 0;
    for ix in 0..g.nx {
        let p = row * g.nx + ix;
        if let [(0, w1), (1, w2)] = g.point_weights(p)[..] {
            let want = (w1 * 100.0 + 0.5 * w2 * 300.0) / (w1 + 0.5 * w2);
            let got = f64::from(fused[p]);
            assert!((got - want).abs() <= 1e-3, "column {ix}: {got} != {want}");
            checked += 1;
        }
    }
    assert!(checked > 0);
}

#[test]
fn a_sensor_set_aside_leaves_no_coverage_of_its_own() {
    let g = Geometry::new(3, 8, 800.0, 300.0, 4);
    let heights = random_heights(3, 64);
    let zones = views(&heights);
    let valid = vec![vec![true; 64]; 3];

    let less = g.excluding(&[false, false, true]);
    assert_eq!(
        (less.n, less.res, less.nx, less.ny),
        (g.n, g.res, g.nx, g.ny)
    );
    assert_eq!((&less.xs, &less.ys), (&g.xs, &g.ys));
    let fused = less.fuse(&zones);
    let s2 = g.sensor_surface(1, &heights[1]);
    let (mut lost, mut handed) = (0, 0);
    for (p, &h) in fused.iter().enumerate() {
        match g.point_sensors(p)[..] {
            [2] => {
                assert!(!less.col_covered[p % g.nx] && h.is_nan(), "point {p}: {h}");
                assert!(less.point_sensors(p).is_empty());
                assert!(less.point_weights(p).is_empty());
                lost += 1;
            }
            [1, 2] => {
                assert!((h - s2[p]).abs() <= 1e-3, "point {p}: {h} != {}", s2[p]);
                handed += 1;
            }
            _ => assert!(less.col_covered[p % g.nx] && !h.is_nan(), "point {p}: {h}"),
        }
    }
    assert!(lost > 0 && handed > 0);
    let covered = less.col_covered.iter().filter(|&&c| c).count();
    assert_eq!(less.runs, [(0, covered)]);

    // Its own volume is a plain 0, not a negative one that would show as "-0".
    let own = less.subset_volumes(&zones, &[vec![2]])[0];
    assert!(own == 0.0 && own.is_sign_positive(), "{own}");

    let shares = less.weight_shares(&views(&valid));
    assert_eq!(shares[2], 0.0);
    assert!((shares.iter().sum::<f64>() - 100.0).abs() < 1e-6);

    assert_identical(&g.excluding(&[false; 3]).fuse(&zones), &g.fuse(&zones));
    // A list of another length sets nothing aside.
    assert_identical(&g.excluding(&[true]).fuse(&zones), &g.fuse(&zones));

    let empty = g.excluding(&[true; 3]);
    assert!(empty.runs.is_empty());
    assert!(empty.fuse(&zones).iter().all(|h| h.is_nan()));
    assert_eq!(empty.weight_shares(&views(&valid)), [0.0; 3]);
}

#[test]
fn display_surface_never_overshoots_a_box() {
    let vectors = load("fusion");
    let case = named_case(&vectors, "box on sensor 2");
    let geo = case_geometry(case);
    let heights = case_heights(case);
    let zones = views(&heights);
    let all_valid = vec![vec![true; geo.res * geo.res]; geo.n];
    let box_mm = finite_range(&heights.concat()).1;
    assert_eq!(box_mm, 200.0);

    // In the whole row the neighbours, which see no box, pull its top down; on the ground
    // of S2 alone the spline rises above it.
    let alone = geo.excluding(&[true, false, true]);
    let (_, crown) = finite_range(&alone.fuse(&zones));
    assert!(crown > box_mm * 1.1, "no crown to remove: {crown}");
    for geo in [&geo, &alone] {
        let display = geo.fuse_display(&zones, &views(&all_valid));
        let (lo, hi) = finite_range(&display);
        assert!(lo >= -1e-3 && hi <= box_mm + 1e-3, "{lo}..{hi}");
    }
}

#[test]
fn display_equals_fuse_where_the_spline_stays_inside() {
    let vectors = load("fusion");
    let case = named_case(&vectors, "flat 100 mm layer");
    let geo = case_geometry(case);
    let heights = case_heights(case);
    let zones = views(&heights);
    let all_valid = vec![vec![true; geo.res * geo.res]; geo.n];
    let fused = geo.fuse(&zones);
    let display = geo.fuse_display(&zones, &views(&all_valid));
    assert_eq!(display.len(), fused.len());
    for (p, (d, f)) in display.iter().zip(&fused).enumerate() {
        assert_eq!(d.is_nan(), f.is_nan(), "point {p}");
        assert!(d.is_nan() || (d - f).abs() <= 1e-4, "point {p}: {d} != {f}");
    }
}

#[test]
fn display_stays_between_the_zones_around_each_point() {
    // One sensor, so that the bounds come from its own zones alone.
    let geo = Geometry::new(1, 8, 800.0, 300.0, 4);
    assert_eq!((geo.nx, geo.ny), (33, 33));
    let heights = random_heights(1, 64);
    let mut valid = vec![vec![true; 64]];
    valid[0][0] = false;
    valid[0][27] = false;
    let fused = geo.fuse_valid(&views(&heights), &views(&valid));
    let display = geo.fuse_display(&views(&heights), &views(&valid));
    // The zones around a mesh line: it has 4 steps a zone and starts half a zone before the
    // first centre. None for a line through zone centres, where rounding picks the side.
    let around = |i: i32| match i - 2 {
        ..0 => Some((0, 0)),
        29.. => Some((7, 7)),
        k if k % 4 == 0 => None,
        k => Some((k / 4, k / 4 + 1)),
    };
    let (mut clamped, mut kept) = (0, 0);
    for p in 0..33 * 33 {
        let (Some((r0, r1)), Some((c0, c1))) = (around(p / 33), around(p % 33)) else {
            continue;
        };
        let near: Vec<f32> = [(r0, c0), (r0, c1), (r1, c0), (r1, c1)]
            .iter()
            .map(|&(r, c)| (r * 8 + c) as usize)
            .filter(|&z| valid[0][z])
            .map(|z| heights[0][z])
            .collect();
        let (got, plain) = (display[p as usize], fused[p as usize]);
        if near.is_empty() {
            assert_eq!(got, plain, "point {p}");
            kept += 1;
        } else {
            let (lo, hi) = finite_range(&near);
            assert_eq!(got, plain.clamp(lo, hi), "point {p}");
            clamped += usize::from(got != plain);
        }
    }
    assert!(clamped > 0 && kept > 0, "{clamped} clamped, {kept} kept");
}

#[test]
fn invalid_zones_leave_the_fused_value() {
    // Far enough apart for columns no sensor sees.
    let geo = Geometry::new(3, 8, 800.0, 900.0, 4);
    let heights = random_heights(3, 64);
    let zones = views(&heights);
    let none_valid = vec![vec![false; 64]; 3];
    let fused = geo.fuse_valid(&zones, &views(&none_valid));
    assert!(fused.iter().any(|h| h.is_nan()) && fused.iter().any(|h| h.is_finite()));
    assert_identical(&geo.fuse_display(&zones, &views(&none_valid)), &fused);
}

#[test]
fn volumes_and_shares_are_consistent() {
    let g = Geometry::new(3, 8, 800.0, 300.0, 4);
    let heights = random_heights(3, 64);
    let zones = views(&heights);
    let mut valid = vec![vec![true; 64]; 3];
    let sets: Vec<Vec<usize>> = sensor_combos(3).into_iter().map(|(_, c)| c).collect();
    let map_volume = |surface: &[f32]| {
        let covered = surface.iter().filter(|h| !h.is_nan());
        covered.map(|&h| f64::from(h)).sum::<f64>() * g.cell_area_mm2()
    };

    let vols = g.subset_volumes(&zones, &sets);
    let want = map_volume(&g.fuse(&zones));
    assert!(
        (vols[6] - want).abs() <= 1e-6 * want,
        "{} != {want}",
        vols[6]
    );
    assert_eq!(g.subset_volumes_valid(&zones, &views(&valid), &sets), vols);
    let even = g.weight_shares(&views(&valid));
    assert!((even.iter().sum::<f64>() - 100.0).abs() < 1e-6);
    assert!((even[0] - even[2]).abs() < 1e-3, "{even:?}");

    // With S2 invalid the whole map still agrees and its share goes to the neighbours.
    valid[1].fill(false);
    let vols = g.subset_volumes_valid(&zones, &views(&valid), &sets);
    let want = map_volume(&g.fuse_valid(&zones, &views(&valid)));
    assert!(
        (vols[6] - want).abs() <= 1e-6 * want,
        "{} != {want}",
        vols[6]
    );
    let shares = g.weight_shares(&views(&valid));
    assert!((shares.iter().sum::<f64>() - 100.0).abs() < 1e-6);
    assert_eq!(shares[1], 0.0);
}

#[test]
fn wrong_shapes_are_harmless() {
    let g = Geometry::new(3, 8, 800.0, 300.0, 4);
    let heights = random_heights(3, 64);
    let zones = views(&heights);
    let short = [false; 16];
    let sets = [vec![0, 1, 2]];
    // Validity of another shape counts as all valid.
    for valid in [vec![&short[..]; 3], vec![]] {
        assert_identical(&g.fuse_valid(&zones, &valid), &g.fuse(&zones));
        assert_eq!(
            g.subset_volumes_valid(&zones, &valid, &sets),
            g.subset_volumes(&zones, &sets)
        );
        assert_eq!(
            g.weight_shares(&valid),
            g.weight_shares(&views(&vec![vec![true; 64]; 3]))
        );
        assert_identical(
            &g.fuse_display(&zones, &valid),
            &g.fuse_display(&zones, &views(&vec![vec![true; 64]; 3])),
        );
    }
    // Heights of another shape give no height.
    let nan =
        |surface: Vec<f32>| surface.len() == g.nx * g.ny && surface.iter().all(|h| h.is_nan());
    assert!(nan(g.sensor_surface(0, &[100.0; 16])));
    assert!(nan(g.sensor_surface(3, &heights[0])));
    assert!(nan(g.fuse(&zones[..2])));
    let all_valid = vec![vec![true; 64]; 3];
    assert!(nan(g.fuse_display(&zones[..2], &views(&all_valid))));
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
