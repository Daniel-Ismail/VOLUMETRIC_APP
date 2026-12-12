use mining_sentry_core::filter::{FillMode, FilterSettings, SpikeStats, ZoneFilter};

/// The viewer's filter defaults.
const SETTINGS: FilterSettings = FilterSettings {
    on: true,
    max_height_mm: 680.0,
    spike_mm: 120.0,
    confirm: 3,
    fill: FillMode::Hold,
    around: 1,
};

/// A flat 8 x 8 frame at 100 mm.
fn flat() -> Vec<f32> {
    vec![100.0f32; 64]
}

#[test]
fn rate_and_history() {
    let mut filter = ZoneFilter::new(1, 8);

    // One lone spike at t = 0.1 and at t = 0.5, two too-high zones at t = 3.2.
    let mut lone = flat();
    lone[27] = 300.0;
    for t in [0.1, 0.5] {
        let out = filter.apply(0, &lone, t, &SETTINGS);
        assert_eq!((out.stats.high, out.stats.lone), (0, 1));
    }
    let mut high = flat();
    high[9] = 700.0;
    high[54] = 700.0;
    let out = filter.apply(0, &high, 3.2, &SETTINGS);
    assert_eq!((out.stats.high, out.stats.lone), (2, 0));

    let st = filter.stats();
    assert_eq!(st.per_sec, [(0, 0, 2), (3, 2, 0)]);

    // Buckets whose whole second t has now - t <= 5 s count, divided by 5 s.
    assert!((st.rate(3.5) - 0.8).abs() < 1e-12);
    // The t = 3 bucket is exactly 5 s old at 8.0 and gone at 9.0.
    assert!((st.rate(8.0) - 0.4).abs() < 1e-12);
    assert_eq!(st.rate(9.0), 0.0);

    let (hi, lo) = st.history(3.5);
    assert_eq!((hi.len(), lo.len()), (120, 120));
    for k in 0..120 {
        assert_eq!(hi[k], if k == 119 { 2.0 } else { 0.0 }, "high[{k}]");
        assert_eq!(lo[k], if k == 116 { 2.0 } else { 0.0 }, "lone[{k}]");
    }

    // Totals of the monitor's header: 3 frames of 64 zones, 4 outliers among them.
    assert_eq!(st.zones_checked(), 192);
    assert!((st.share_pct() - 100.0 * 4.0 / 192.0).abs() < 1e-12);

    let mut st = st.clone();
    st.reset_at(8, 10.0);
    assert_eq!(st.since_t, 10.0);
    assert!(st.per_sec.is_empty());
    let (hi, lo) = st.history(10.0);
    assert!(hi.iter().chain(&lo).all(|&v| v == 0.0));
    assert_eq!(st.rate(10.0), 0.0);
    assert_eq!(st.zones_checked(), 0);
    // No zone checked yet: the share is 0, not a division by zero.
    assert_eq!(st.share_pct(), 0.0);
}

#[test]
fn note_second_buckets_and_cap() {
    let mut st = SpikeStats::new(2, 8);
    assert_eq!(st.since_t, 0.0);

    // Counts of one whole second add up into one bucket.
    st.note_second(4.0, 1, 2);
    st.note_second(4.9, 3, 0);
    st.note_second(5.0, 0, 1);
    assert_eq!(st.per_sec, [(4, 4, 2), (5, 0, 1)]);

    // At most HISTORY_S + 5 seconds are kept, the oldest dropped first.
    for sec in 6..300 {
        st.note_second(sec as f64 + 0.5, 1, 0);
    }
    assert_eq!(st.per_sec.len(), SpikeStats::HISTORY_S + 5);
    assert_eq!(st.per_sec.front().unwrap().0, 300 - 125);
    assert_eq!(st.per_sec.back().unwrap().0, 299);

    // Seconds older than 119 s before now fall off the history; the running second is last.
    let (hi, lo) = st.history(299.2);
    assert_eq!(hi[119], 1.0);
    assert_eq!(hi[0], 1.0);
    assert!(lo.iter().all(|&v| v == 0.0));
    let (hi, _) = st.history(350.0);
    assert_eq!(hi.iter().filter(|&&v| v > 0.0).count(), 120 - 51);
    assert_eq!(hi[119], 0.0);

    // reset keeps since_t; reset_at sets it.
    st.reset_at(0, 42.5);
    assert_eq!((st.since_t, st.res), (42.5, 8));
    st.note_second(43.0, 1, 1);
    st.reset(4);
    assert_eq!((st.since_t, st.res), (42.5, 4));
    assert!(st.per_sec.is_empty());
}

/// A frame with zone 20 too high, as a dirty window gives it.
fn dirty() -> Vec<f32> {
    let mut h = flat();
    h[20] = 700.0;
    h
}

#[test]
fn filter_resets_at_a_known_time() {
    // Zone 20 removed since t = 0, blocked from t = 10 s.
    let mut filter = ZoneFilter::new(1, 8);
    let mut t = 0.0;
    while t <= 12.0 {
        filter.apply(0, &dirty(), t, &SETTINGS);
        t += 0.5;
    }
    assert_eq!(filter.blocked_zones().len(), 1);
    let mut kept = filter.clone();

    // reset_at: zone state and statistics cleared, counting from `now`.
    filter.reset_at(8, 12.5);
    assert_eq!(filter.stats().since_t, 12.5);
    assert_eq!(filter.stats().frames, vec![0]);
    assert!(filter.stats().per_sec.is_empty());
    assert!(filter.blocked_zones().is_empty());
    // The removal starts again from the next frame: not blocked 1 s later.
    filter.apply(0, &dirty(), 13.0, &SETTINGS);
    assert!(filter.blocked_zones().is_empty());

    // reset_stats_at: only the statistics; the blocked zone keeps its age.
    kept.reset_stats_at(12.5);
    let st = kept.stats();
    assert_eq!(st.since_t, 12.5);
    assert_eq!((st.frames.clone(), st.high.clone()), (vec![0], vec![0]));
    assert!(st.per_sec.is_empty() && st.zone_hits.iter().all(|&h| h == 0));
    assert_eq!(st.res, 8);
    let out = kept.apply(0, &dirty(), 13.0, &SETTINGS);
    assert!(out.blocked[20]);
    assert_eq!(kept.blocked_zones()[0].age, 13.0);
    assert_eq!(kept.stats().frames, vec![1]);
    assert_eq!(kept.stats().per_sec, [(13, 1, 0)]);

    // A lone spike's run also survives reset_stats_at: confirmed on its third frame.
    let mut f = ZoneFilter::new(1, 8);
    let mut lone = flat();
    lone[27] = 300.0;
    f.apply(0, &lone, 0.0, &SETTINGS);
    f.apply(0, &lone, 0.1, &SETTINGS);
    f.reset_stats_at(0.15);
    assert_eq!(f.apply(0, &lone, 0.2, &SETTINGS).stats.confirmed, 1);
}

#[test]
fn a_wrong_size_frame_is_not_counted() {
    let mut filter = ZoneFilter::new(2, 8);
    filter.apply(0, &[500.0; 16], 1.0, &SETTINGS);
    filter.apply(5, &dirty(), 1.0, &SETTINGS);
    let st = filter.stats();
    assert_eq!(st.frames, vec![0, 0]);
    assert_eq!(st.zones_checked(), 0);
    assert!(st.per_sec.is_empty());
    assert_eq!(st.rate(1.0), 0.0);
}
