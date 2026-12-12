//! What the engine composes for the interface from its state: the snapshot head and arrays,
//! the data of the dashboard, the spike monitor and the export window, and the files the
//! export actions write. The texts and formulas are the viewer's.

use std::path::Path;

use chrono::{Local, NaiveDateTime, TimeZone, Timelike};
use mining_sentry_core::export::{
    LiveState, Period, SheetContext, export_period, sheets, spike_csv, stamp_name, volume_csv,
    window_lines,
};
use mining_sentry_core::filter::{FillMode, STALE_S, SpikeStats};
use mining_sentry_core::flow::fmt_hms;
use mining_sentry_core::history::{Bucket, bucket_start};
use mining_sentry_core::settings::SpeedMode;
use mining_sentry_core::status::{
    BeltState, Tone, belt_state, dens_label, dens_text, flow_label, footer, link_pill, mode_pill,
    outlier_counter, overlay, run_pill, sensor_health, speed_label, subtitle_3d, tare_tab_text,
    track_text,
};
use mining_sentry_core::tare::TestMode;
use mining_sentry_core::track::TrackState;
use mining_sentry_core::units::{
    TimeBase, flow_text, fmt_compact, length_text, mass_kg_text, speed_text, volume_text,
};
use serde_json::{Value, json};

use crate::engine::{Engine, TareRun, local_now};
use crate::exports::{export_dir_ready, write_csv, write_lines};
use crate::snapshot::{
    Array, FilterHead, FilterLabels, KpiHead, KpiTexts, RangeHead, SensorHead, SnapshotHead,
    SpeedHead, TareHead, TareTestHead, TotalsHead, TrackHead, WarningsHead, encode, tone, toned,
};

/// Characters of a console line the RAW DATA terminal shows.
const RAW_LINE_CHARS: usize = 60;
/// Width of the tare test's progress bar, in characters.
const TARE_BAR: usize = 24;
/// The dashboard's trends cover this many minutes.
const TREND_MIN: u32 = 10;
/// The sheets of a CSV export, in order.
const SHEETS: [&str; 5] = ["Summary", "Minutes", "Hours", "Days", "Settings"];

/// Unix ms of a local wall time (the earlier one of a doubled hour; a time in a skipped hour
/// is read as UTC).
pub(crate) fn local_ms(t: NaiveDateTime) -> i64 {
    Local
        .from_local_datetime(&t)
        .earliest()
        .map_or_else(|| t.and_utc().timestamp_millis(), |l| l.timestamp_millis())
}

/// `n` with thousands separators.
fn commas(n: u64) -> String {
    let digits = n.to_string();
    let mut out = String::with_capacity(digits.len() + digits.len() / 3);
    for (i, ch) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i).is_multiple_of(3) {
            out.push(',');
        }
        out.push(ch);
    }
    out
}

/// `x` with `dec` decimals and thousands separators, as Python's `{:,.{dec}f}`.
fn fixed_commas(x: f64, dec: usize) -> String {
    if !x.is_finite() {
        return format!("{x}").to_lowercase();
    }
    let text = format!("{:.dec$}", x.abs());
    let (int, frac) = text.split_once('.').unwrap_or((&text, ""));
    let mut out = String::new();
    if x.is_sign_negative() && text.chars().any(|c| c.is_ascii_digit() && c != '0') {
        out.push('-');
    }
    out += &commas(int.parse().unwrap_or(0));
    if !frac.is_empty() {
        out.push('.');
        out += frac;
    }
    out
}

/// A finite number, else None (JSON null).
fn finite(x: f64) -> Option<f64> {
    x.is_finite().then_some(x)
}

/// Python's `{:g}` for the short numbers of tare durations.
fn short(x: f64) -> String {
    format!("{x}")
}

/// One array of the snapshot, owned.
pub(crate) enum Data {
    F32(Vec<f32>),
    U8(Vec<u8>),
}

impl Engine {
    /// The next snapshot at `now` and wall time `wall`, with a new sequence number.
    pub fn encode(&mut self, now: f64, wall: NaiveDateTime) -> Vec<u8> {
        if !self.pipe.paused || self.raw_panels.res != self.pipe.res {
            self.refresh_raw_panels();
        }
        self.seq += 1;
        let arrays = self.arrays();
        let refs: Vec<Array> = arrays
            .iter()
            .map(|(name, d)| match d {
                Data::F32(v) => Array::F32(name, v),
                Data::U8(v) => Array::U8(name, v),
            })
            .collect();
        let mut head = self.head(now, wall);
        head.arrays = refs.iter().map(Array::desc).collect();
        encode(&head, &refs)
    }

    /// The RAW DATA contents now (kept as they are while paused).
    fn refresh_raw_panels(&mut self) {
        let p = &self.pipe;
        let rr = p.res * p.res;
        let mut raw = vec![f32::NAN; p.n * rr];
        let mut avg = vec![f32::NAN; p.n * rr];
        let mut used = Vec::with_capacity(p.n);
        for s in 0..p.n {
            if let Some(Some(frame)) = p.raw.get(s)
                && frame.len() == rr
            {
                raw.splice(s * rr..(s + 1) * rr, frame.iter().copied());
            }
            let m = p.avg_matrix(s);
            if m.len() == rr {
                avg.splice(s * rr..(s + 1) * rr, m.iter().copied());
            }
            used.push(p.avg_used(s) as u32);
        }
        let panels = &mut self.raw_panels;
        panels.res = p.res;
        panels.raw = raw;
        panels.avg = avg;
        panels.avg_used = used;
        panels.lines = p
            .raw_lines
            .iter()
            .map(|l| l.chars().take(RAW_LINE_CHARS).collect())
            .collect();
    }

    /// The arrays of a snapshot, in the published order.
    fn arrays(&self) -> Vec<(&'static str, Data)> {
        let p = &self.pipe;
        let geo = &p.geo;
        let rr = p.res * p.res;
        let size = p.n * rr;
        let surface = if p.surface.len() == geo.nx * geo.ny {
            p.surface.clone()
        } else {
            let row: Vec<f32> = geo
                .col_covered
                .iter()
                .map(|&c| if c { 0.0 } else { f32::NAN })
                .collect();
            row.repeat(geo.ny)
        };
        let profile = if p.kpis.profile.len() == geo.nx {
            p.kpis.profile.clone()
        } else {
            vec![f32::NAN; geo.nx]
        };
        let on = p.filter_settings.on;
        let removed: Vec<u8> = p
            .filter
            .outlier_zones()
            .iter()
            .map(|&b| u8::from(b && on))
            .chain(std::iter::repeat(0))
            .take(size)
            .collect();
        let mut blocked = vec![0u8; size];
        for z in p.filter.blocked_zones() {
            let i = z.sensor * rr + z.row * p.res + z.col;
            if i < size {
                blocked[i] = 1;
            }
        }
        let mut tare_dist = vec![f32::NAN; size];
        for (s, m) in p.tare.zones.iter().enumerate() {
            if let Some(m) = m
                && m.len() == rr
                && s < p.n
            {
                tare_dist.splice(s * rr..(s + 1) * rr, m.iter().copied());
            }
        }
        let tare_live = p
            .tare_test
            .as_ref()
            .and_then(|t| t.running_means(p.res))
            .filter(|v| v.len() == size)
            .unwrap_or_else(|| vec![f32::NAN; size]);
        let sized = |v: &Vec<f32>| {
            if v.len() == size {
                v.clone()
            } else {
                vec![f32::NAN; size]
            }
        };
        vec![
            ("surface", Data::F32(surface)),
            ("profile", Data::F32(profile)),
            ("xs", Data::F32(geo.xs.clone())),
            ("ys", Data::F32(geo.ys.clone())),
            ("zone_h", Data::F32(sized(&p.zone_h))),
            ("raw", Data::F32(sized(&self.raw_panels.raw))),
            ("avg", Data::F32(sized(&self.raw_panels.avg))),
            ("removed", Data::U8(removed)),
            ("blocked", Data::U8(blocked)),
            ("tare_dist", Data::F32(tare_dist)),
            ("tare_live", Data::F32(tare_live)),
        ]
    }

    /// The head of a snapshot (its `seq` and `arrays` are filled in by [`Engine::encode`]).
    fn head(&self, now: f64, wall: NaiveDateTime) -> SnapshotHead {
        let p = &self.pipe;
        let s = &self.settings;
        let (unit, tb) = (s.units, s.time_base);
        let u = unit.name();
        let geo = &p.geo;
        let belt = belt_state(p, now, unit, tb, wall);
        let ages: Vec<Option<f64>> = (0..p.n).map(|i| p.age_s(i, now)).collect();
        let any_fresh = ages.iter().flatten().any(|&a| a < STALE_S);
        let used = p.speed.used();
        let len = |mm: f64| length_text(mm, unit, None);

        let k = &p.kpis;
        let (_, area_per, area_dec) = unit.spec().area;
        let kpis = KpiHead {
            peak_mm: k.peak_mm,
            mean_mm: k.mean_mm,
            occ_pct: k.occ_pct,
            vol_mm3: k.vol_mm3,
            flow_mm3s: p.flow_mm3s,
            xsec_mm2: k.xsec_mm2,
            profile_mm2: k.profile_mm2,
            texts: KpiTexts {
                peak: len(k.peak_mm),
                mean: len(k.mean_mm),
                occupied: format!("{:.1}", k.occ_pct),
                volume: volume_text(k.vol_mm3, unit),
                flow: if used > 0.0 {
                    flow_text(p.flow_mm3s, unit, tb)
                } else {
                    "—".into()
                },
                profile: fixed_commas(k.profile_mm2 / area_per, area_dec as usize),
            },
            volume_row: k
                .volume_row
                .iter()
                .map(|(name, v)| (name.clone(), *v, volume_text(*v, unit)))
                .collect(),
        };

        let m = &p.motion;
        let fresh_m = m.fresh(now);
        let speed = SpeedHead {
            mode: s.speed_mode.key().into(),
            used_mms: used,
            manual_mms: p.speed.manual_mms,
            live: p.speed.live,
            meas_mms: (fresh_m && m.speed_mms.is_finite()).then_some(m.speed_mms),
            label: speed_label(unit, tb),
            axis: m.axis.name().into(),
            direction: if fresh_m { m.label() } else { "—" }.into(),
            motion_fresh: fresh_m,
            no_speed_text: p.speed.no_speed_text().into(),
        };

        let tr = &p.track;
        let fmt_u = |mm: f64| format!("{} {u}", len(mm));
        let track = TrackHead {
            state: tr.state.name().into(),
            offset_mm: finite(tr.offset_mm()),
            pp_mm: finite(tr.pp_mm),
            ref_mm: tr.ref_mm,
            max_mm: tr.max_mm,
            wobble_mm: tr.wobble_mm,
            text: tr.text(&fmt_u),
        };

        let it = &p.integrator;
        let totals = TotalsHead {
            total_mm3: it.total_mm3,
            live_s: it.total_live_s,
            since_wall_ms: local_ms(it.total_since),
            minute_vol_mm3: it.running_minute_vol_mm3(),
        };

        let names: Vec<String> = (1..=p.n).map(|i| format!("S{i}")).collect();
        let name_refs: Vec<&str> = names.iter().map(String::as_str).collect();
        let blocked = p.filter.blocked_text(&name_refs);
        let track_warn = track_text(tr, unit);
        let flash = self
            .flash
            .as_ref()
            .filter(|(_, until)| now < *until)
            .map(|(t, _)| t.as_str());
        let mut active: Vec<String> = ages
            .iter()
            .enumerate()
            .filter(|(_, a)| a.is_some_and(|a| a > STALE_S))
            .map(|(i, _)| format!("S{} NO DATA", i + 1))
            .collect();
        active.extend(blocked.iter().cloned());
        active.extend(track_warn.iter().cloned());
        if belt.differs {
            active.push("DIFFERS".into());
        }
        if used <= 0.0 && !p.paused {
            active.push(no_speed_line(s.speed_mode, p.speed.no_speed_text()));
        }
        let warnings = WarningsHead {
            footer: toned(footer(
                flash,
                blocked.as_deref(),
                track_warn.as_deref(),
                p.frames_total,
                p.bad_frames,
            )),
            blocked,
            track: track_warn,
            active,
        };

        let raw_lines = if self.raw_panels.lines.is_empty() {
            vec!["waiting for serial data…".to_string()]
        } else {
            self.raw_panels.lines.clone()
        };

        SnapshotHead {
            seq: self.seq,
            t: now,
            wall_ms: local_ms(wall),
            n: p.n as u8,
            res: p.res as u8,
            nx: geo.nx as u16,
            ny: geo.ny as u16,
            h_mm: geo.h_mm,
            spacing_mm: geo.spacing_mm,
            half_mm: geo.half,
            unit: u.into(),
            tbase: tb.name().into(),
            link: self.link.clone(),
            link_pill: toned(link_pill(&self.link)),
            mode_pill: toned(mode_pill(p.mode, self.link.ok, any_fresh)),
            run_pill: toned(run_pill(p.paused, self.rec.is_some())),
            paused: p.paused,
            recording: self.rec.is_some(),
            fresh: p.fresh,
            running: p.running(),
            frames_total: p.frames_total,
            bad_frames: p.bad_frames,
            sensors: (0..p.n)
                .map(|i| {
                    let rate = p.rate_hz(i, now);
                    SensorHead {
                        rate_hz: rate,
                        age_s: ages[i],
                        health: toned(sensor_health(ages[i], rate)),
                    }
                })
                .collect(),
            kpis,
            belt,
            speed,
            track,
            totals,
            density_kgm3: p.density_kgm3,
            filter: self.filter_head(now),
            tare: self.tare_head(now),
            warnings,
            overlay: overlay(p.mode, &self.link, p.frames_total),
            subtitle_3d: subtitle_3d(geo, unit, self.tare_exists(), p.tare_on),
            raw_lines,
            palette: s.palette.name().into(),
            range: RangeHead {
                lo_mm: s.range_lo_mm,
                hi_mm: s.range_hi_mm,
                auto: s.range_auto,
            },
            avg_used: self.raw_panels.avg_used.clone(),
            arrays: Vec::new(),
        }
    }

    /// A tare is set for the resolution in use.
    fn tare_exists(&self) -> bool {
        self.pipe.tare.zones.iter().any(Option::is_some)
    }

    fn filter_head(&self, now: f64) -> FilterHead {
        let fs = &self.pipe.filter_settings;
        let unit = self.settings.units;
        let u = unit.name();
        let around = fs.around.clamp(1, 7);
        let sq = format!("{0}×{0}", 2 * around + 1);
        FilterHead {
            on: fs.on,
            max_h_mm: fs.max_height_mm,
            spike_mm: fs.spike_mm,
            confirm: fs.confirm,
            fill: fs.fill.name().to_lowercase(),
            around: fs.around,
            counter: toned(outlier_counter(self.pipe.filter.stats(), now, fs.on)),
            labels: FilterLabels {
                max_h: format!(
                    "MAX HEIGHT  {} {u}",
                    length_text(fs.max_height_mm, unit, None)
                ),
                spike: format!("SPIKE  > {} {u}", length_text(fs.spike_mm, unit, None)),
                confirm: if fs.confirm > 1 {
                    format!("CONFIRM  {}", fs.confirm)
                } else {
                    "CONFIRM  off".into()
                },
                fill: match fs.fill {
                    FillMode::Hold => format!("FILL  hold → {sq}"),
                    FillMode::Avg => format!("FILL  avg {sq}"),
                    FillMode::Zero => "FILL  zero".into(),
                },
            },
        }
    }

    /// The progress of a running tare test: fraction and text.
    fn tare_progress(&self, run: &TareRun, now: f64) -> (f64, String) {
        let Some(test) = &self.pipe.tare_test else {
            return (0.0, String::new());
        };
        let frac = f64::from(test.progress(now));
        let text = match run.mode {
            TestMode::Seconds(target) => {
                let el = (now - run.t0).min(target);
                format!("{el:.1} / {} s", short(target))
            }
            TestMode::Frames(target) => format!("{} / {target} frames", test.frames_done()),
        };
        (frac, text)
    }

    fn tare_head(&self, now: f64) -> TareHead {
        let p = &self.pipe;
        let unit = self.settings.units;
        let u = unit.name();
        let res = p.res;
        let exists = self.tare_exists();
        let progress = self
            .tare_run
            .as_ref()
            .filter(|_| p.tare_test.is_some())
            .map(|run| self.tare_progress(run, now));
        let test = progress.as_ref().map(|(frac, text)| TareTestHead {
            progress: *frac,
            text: text.clone(),
            running_means_in_arrays: p
                .tare_test
                .as_ref()
                .is_some_and(|t| t.running_means(res).is_some()),
        });
        let per_sensor = (0..p.n)
            .map(|s| match &progress {
                Some((_, text)) => (format!("S{}  MEASURING", s + 1), text.clone()),
                None => {
                    let off = if p.tare_on { "" } else { "  OFF" };
                    let title = format!("S{}  TARE {res}×{res}{off}", s + 1);
                    let set: Vec<f64> = p
                        .tare
                        .zones
                        .get(s)
                        .and_then(Option::as_ref)
                        .map(|m| {
                            m.iter()
                                .filter(|v| v.is_finite())
                                .map(|&v| f64::from(v))
                                .collect()
                        })
                        .unwrap_or_default();
                    let right = if set.is_empty() {
                        "not set".to_string()
                    } else {
                        let mean = set.iter().sum::<f64>() / set.len() as f64;
                        format!("avg {} {u}", length_text(mean, unit, None))
                    };
                    (title, right)
                }
            })
            .collect();
        let mut log: Vec<String> = self.tare_log.iter().cloned().collect();
        if let Some((frac, text)) = &progress {
            let k = ((frac * TARE_BAR as f64).round() as usize).min(TARE_BAR);
            log.push(format!(
                "[{}{}] {text}",
                "#".repeat(k),
                ".".repeat(TARE_BAR - k)
            ));
        } else if log.is_empty() {
            log = vec![
                "Belt EMPTY -> set the time -> START TARE.".into(),
                "Every zone's distance is averaged and saved;".into(),
                "height = tare - distance from then on.".into(),
            ];
        }
        TareHead {
            on: p.tare_on,
            exists,
            test,
            log,
            tab_text: tare_tab_text(exists, p.tare_on, progress.map(|(f, _)| f as f32)),
            per_sensor,
        }
    }

    // ---- The spike monitor ----

    /// The spike monitor's figures: six tiles, a heat map per sensor, the outliers per
    /// second, both histograms, the subtitle and the note.
    pub(crate) fn spike_data(&self, now: f64) -> Value {
        let p = &self.pipe;
        let st: &SpikeStats = p.filter.stats();
        let fs = &p.filter_settings;
        let hi: u64 = st.high.iter().sum();
        let lo: u64 = st.lone.iter().sum();
        let frames: u64 = st.frames.iter().sum();
        let count_tone = |x: u64| tone(if x > 0 { Tone::Bad } else { Tone::Ink });
        let tile = |name: &str, value: String, hint: String, t: String| json!({"name": name, "value": value, "hint": hint, "tone": t});
        let tiles = vec![
            tile(
                "ZONES CHECKED",
                commas(st.zones_checked()),
                format!(
                    "{} frames since {}",
                    commas(frames),
                    self.stats_since.format("%H:%M:%S")
                ),
                tone(Tone::Ink),
            ),
            tile(
                "TOO HIGH",
                commas(hi),
                "above MAX HEIGHT".into(),
                count_tone(hi),
            ),
            tile(
                "LONE SPIKES",
                commas(lo),
                "above all neighbours".into(),
                count_tone(lo),
            ),
            tile(
                "CONFIRMED REAL",
                commas(st.confirmed.iter().sum()),
                "lone, but repeated".into(),
                tone(Tone::Ink),
            ),
            tile(
                "OUTLIER SHARE",
                format!("{:.2}", st.share_pct()),
                if fs.on {
                    "% of zones  ·  removed"
                } else {
                    "% of zones  ·  filter OFF"
                }
                .into(),
                tone(Tone::Ink),
            ),
            tile(
                "RIGHT NOW",
                format!("{:.1}", st.rate(now)),
                "outliers / s, last 5 s".into(),
                tone(Tone::Ink),
            ),
        ];
        let r = st.res;
        let rr = r * r;
        let vmax = st.zone_hits.iter().copied().max().unwrap_or(0).max(1);
        let heat: Vec<Value> = (0..st.n.min(p.n))
            .map(|s| {
                let hits = &st.zone_hits[s * rr..(s + 1) * rr];
                let pct = if st.zones[s] > 0 {
                    100.0 * (st.high[s] + st.lone[s]) as f64 / st.zones[s] as f64
                } else {
                    0.0
                };
                json!({
                    "sensor": s + 1,
                    "res": r,
                    "hits": hits,
                    "max_text": format!("max {} in one zone", hits.iter().max().unwrap_or(&0)),
                    "text": format!(
                        "{} frames  ·  {pct:.2} %\ntoo high {}  ·  lone {}",
                        commas(st.frames[s]),
                        commas(st.high[s]),
                        commas(st.lone[s])
                    ),
                })
            })
            .collect();
        let (high, lone) = st.history(now);
        let bins = |counts: &[u64]| -> Value {
            let x: Vec<f64> = (0..counts.len())
                .map(|i| i as f64 * SpikeStats::BIN_MM + SpikeStats::BIN_MM / 2.0)
                .collect();
            let y: Vec<Option<u64>> = counts.iter().map(|&c| (c > 0).then_some(c)).collect();
            json!({"x": x, "y": y})
        };
        let on_off = if fs.on { "ON" } else { "OFF" };
        let mut subtitle = format!(
            "counted on every frame, also while the filter is OFF  ·  filter {on_off}  ·  \
             MAX HEIGHT {:.0} mm  ·  SPIKE {:.0} mm  ·  CONFIRM {}",
            fs.max_height_mm, fs.spike_mm, fs.confirm
        );
        if !self.spike_note.is_empty() {
            subtitle += &format!("  ·  {}", self.spike_note);
        }
        json!({
            "tiles": tiles,
            "heatmaps": heat,
            "vmax": vmax,
            "history": {"x": (-119..=0).collect::<Vec<i32>>(), "high": high, "lone": lone},
            "excess": bins(&st.hist_excess),
            "excess_line": {
                "x": fs.spike_mm,
                "label": if fs.on {
                    format!("  SPIKE {:.0} mm  →  removed", fs.spike_mm)
                } else {
                    format!("  SPIKE {:.0} mm", fs.spike_mm)
                },
            },
            "heights": bins(&st.hist_height),
            "heights_range": [0.0, p.geo.h_mm],
            "heights_line": {
                "x": fs.max_height_mm,
                "label": format!("MAX HEIGHT {:.0} mm  ", fs.max_height_mm),
            },
            "subtitle": subtitle,
            "note": self.spike_note,
        })
    }

    // ---- The dashboard ----

    /// The dashboard's figures for `range` ("hour", "day", "week", "month"; anything else is
    /// "day"): seven tiles, the volume buckets, the trends, the gauge, the status and the
    /// subtitle.
    pub(crate) fn dashboard_data(&self, range: &str, now: f64, wall: NaiveDateTime) -> Value {
        let (range, kind, desc) = match range {
            "hour" => ("hour", Bucket::Min, "last 60 minutes"),
            "week" => ("week", Bucket::Day, "last 7 days"),
            "month" => ("month", Bucket::Day, "last 31 days"),
            _ => ("day", Bucket::Hour, "last 24 hours"),
        };
        let p = &self.pipe;
        let s = &self.settings;
        let (unit, tb) = (s.units, s.time_base);
        let spec = unit.spec();
        let u = unit.name();
        let (vname, vper) = (spec.vol.0, spec.vol.1);
        let st = belt_state(p, now, unit, tb, wall);
        let len = |mm: f64| length_text(mm, unit, None);

        // Volume chart: the running minute is added to the last bucket.
        let mut bk = self.vlog.buckets(kind, wall);
        if range == "week" {
            bk.drain(..bk.len().saturating_sub(7));
        }
        let acc_mm3 = p.integrator.running_minute_vol_mm3();
        let mut cum = 0.0;
        let last = bk.len().saturating_sub(1);
        let buckets: Vec<Value> = bk
            .iter()
            .enumerate()
            .map(|(i, b)| {
                let mut vol = b.vol_m3 * 1e9 / vper;
                if i == last {
                    vol += acc_mm3 / vper;
                }
                cum += vol;
                json!({"start_ms": local_ms(b.start), "vol": vol, "cum": cum})
            })
            .collect();
        let bucket = kind.name();

        let tiles = self.dashboard_tiles(&st, wall);

        // Trends from the once-a-second history.
        let f = spec.f;
        let tbs = tb.seconds();
        let mut minutes = Vec::new();
        let (mut flow, mut off, mut spd) = (Vec::new(), Vec::new(), Vec::new());
        for &(t, fl, o, v) in &p.hist {
            minutes.push((t - now) / 60.0);
            flow.push(finite(fl * tbs / vper));
            off.push(finite(o / f));
            spd.push(finite(v * tbs / f));
        }
        let used = p.speed.used();
        let mode = s.speed_mode;
        let vset = if matches!(mode, SpeedMode::Manual | SpeedMode::Board) {
            used * tbs / f
        } else {
            0.0
        };
        let tr = &p.track;
        let lim = tr.max_mm / f;

        // Gauge.
        let off_now = tr.offset_mm() / f;
        let have = off_now.is_finite();
        let pp = if tr.pp_mm.is_finite() {
            tr.pp_mm / f
        } else {
            0.0
        };
        let reach = (lim * 1.5).max(1.25 * (if have { off_now.abs() } else { 0.0 } + pp / 2.0));
        let swing = if tr.pp_mm.is_finite() {
            format!("swing ±{} {u}", len(tr.pp_mm / 2.0))
        } else {
            String::new()
        };
        let side = if tr.offset_mm() > 0.0 {
            "right"
        } else {
            "left"
        };
        let fmt_u = |mm: f64| format!("{} {u}", len(mm));
        let (gt, gc) = match tr.state {
            TrackState::None => ("no load on the belt".to_string(), Tone::Muted),
            TrackState::Wander => (
                format!(
                    "BELT WANDER  ·  {} {u} {side}  ·  limit {}",
                    len(tr.offset_mm().abs()),
                    len(tr.max_mm)
                ),
                Tone::Bad,
            ),
            TrackState::Wobble => (
                format!("WOBBLE  ·  {swing}  ·  limit {} {u}", len(tr.wobble_mm)),
                Tone::Bad,
            ),
            TrackState::Ok => (
                format!("tracking OK  ·  {}  ·  {swing}", tr.text(&fmt_u)),
                Tone::Ok,
            ),
        };
        let off_bad = matches!(tr.state, TrackState::Wander | TrackState::Wobble);

        // Status.
        let mode_name = mode.name();
        let no_speed = p.speed.no_speed_text();
        let (state, scol) = if used <= 0.0 {
            (no_speed_line(mode, no_speed), Tone::Warn)
        } else if p.paused {
            (
                "PAUSED  ·  the total is not counting".to_string(),
                Tone::Warn,
            )
        } else if !p.fresh {
            (
                "NO SENSOR DATA  ·  the total is not counting".to_string(),
                Tone::Warn,
            )
        } else {
            ("LIVE  ·  counting".to_string(), Tone::Ok)
        };
        let label = speed_label(unit, tb);
        let or = |t: String, alt: &str| if t.is_empty() { alt.to_string() } else { t };
        let spd_row = match (mode, p.speed.live) {
            (SpeedMode::Manual, _) => format!(
                "MANUAL  ·  {} {label}  ·  measured {}",
                or(speed_text(p.speed.manual_mms, unit, tb), "—"),
                st.spd_text
            ),
            (_, None) => {
                let measured = if mode == SpeedMode::Board {
                    format!("  ·  measured {}", st.spd_text)
                } else {
                    String::new()
                };
                format!("{mode_name}  ·  {no_speed}{measured}")
            }
            (SpeedMode::Board, Some(_)) => format!(
                "BOARD  ·  {} {label}  ·  measured {}",
                or(speed_text(used, unit, tb), "0"),
                st.spd_text
            ),
            (SpeedMode::Sensors, Some(_)) => {
                let var = if st.var_text.is_empty() {
                    String::new()
                } else {
                    format!("  {}", st.var_text)
                };
                format!(
                    "SENSORS  ·  {} {label}{var}",
                    or(speed_text(used, unit, tb), "0")
                )
            }
        };
        let mut centre = tr.text(&fmt_u);
        if matches!(tr.state, TrackState::Ok | TrackState::Wander) {
            centre += &format!("  ·  swing ±{} {u}", len(tr.pp_mm / 2.0));
        }
        let log = match self.kind {
            Some(crate::sources::SourceKind::Demo) => "demo  ·  history is not saved".to_string(),
            Some(crate::sources::SourceKind::Replay) => {
                "replay  ·  history is not saved".to_string()
            }
            _ => format!(
                "{} minutes  ·  {}",
                commas(self.vlog.rows.len() as u64),
                self.paths
                    .db_path()
                    .file_name()
                    .map(|n| n.to_string_lossy().into_owned())
                    .unwrap_or_default()
            ),
        };
        let density = match p.density_kgm3 {
            Some(_) => format!("{} {}", dens_text(p.density_kgm3, unit), dens_label(unit)),
            None => "not set  ·  no mass figures".to_string(),
        };
        let rows = vec![
            ("BELT SPEED", spd_row),
            (
                "DIRECTION",
                format!("{}  ·  {}", st.direction.value, st.direction.sub),
            ),
            ("DENSITY", density),
            ("LOAD CENTRE", centre),
            (
                "LIMITS",
                format!(
                    "wander {}  ·  wobble {} {u}",
                    len(tr.max_mm),
                    len(tr.wobble_mm)
                ),
            ),
            (
                "TOTAL",
                format!(
                    "since {}  ·  {} live",
                    p.integrator.total_since.format("%H:%M"),
                    fmt_hms(p.integrator.total_live_s)
                ),
            ),
            ("LOG", log),
        ];
        let per = if tb == TimeBase::Min {
            "PER MIN"
        } else {
            "PER HOUR"
        };
        let mut subtitle =
            format!("{desc}  ·  trends: last {TREND_MIN} minutes  ·  UNITS {u}  ·  {per}");
        if !self.dash_note.is_empty() {
            subtitle += &format!("  ·  {}", self.dash_note);
        }
        json!({
            "range": range,
            "bucket": bucket,
            "step_ms": kind.step_seconds() * 1000,
            "chart_title": format!("VOLUME PER {}  ({vname})", bucket.to_uppercase()),
            "chart_sub": format!(
                "{desc}  ·  bars: {vname} per {bucket}  ·  line: cumulative {vname}, right axis"
            ),
            "vname": vname,
            "buckets": buckets,
            "tiles": tiles,
            "trends": {
                "minutes": minutes,
                "flow": flow,
                "offset": off,
                "speed": spd,
                "vset": vset,
                "lim": lim,
            },
            "gauge": {
                "offset": finite(off_now),
                "pp": pp,
                "lim": lim,
                "reach": reach,
                "state": tr.state.name(),
                "marker_tone": tone(if off_bad { Tone::Bad } else { Tone::Ok }),
                "band_tone": tone(if tr.state == TrackState::Wobble { Tone::Bad } else { Tone::Accent }),
                "text": gt,
                "tone": tone(gc),
            },
            "status": {
                "state": [state, tone(scol)],
                "rows": rows,
            },
            "subtitle": subtitle,
            "note": self.dash_note,
        })
    }

    /// The dashboard's seven tiles.
    fn dashboard_tiles(&self, st: &BeltState, wall: NaiveDateTime) -> Vec<Value> {
        let p = &self.pipe;
        let s = &self.settings;
        let (unit, tb) = (s.units, s.time_base);
        let spec = unit.spec();
        let (vname, vper) = (spec.vol.0, spec.vol.1);
        let tile = |name: &str, value: &str, unit: &str, t: Tone, sub: &str, sub_t: Tone| {
            json!({"name": name, "value": value, "unit": unit, "tone": tone(t),
                   "sub": sub, "sub_tone": tone(sub_t)})
        };
        let acc_m3 = p.integrator.running_minute_vol_mm3() * 1e-9;
        let acc_t = p.density_kgm3.map(|d| acc_m3 * d / 1000.0);
        let h0 = wall
            .with_minute(0)
            .and_then(|t| t.with_second(0))
            .and_then(|t| t.with_nanosecond(0))
            .unwrap_or(wall);
        let d0 = bucket_start(Bucket::Day, wall);
        let since_tile = |t0: NaiveDateTime, since: String| {
            let (mut vol, mut mass, _) = self.vlog.sum_since(t0);
            vol += acc_m3;
            if mass.is_some() || acc_t.is_some() {
                mass = Some(mass.unwrap_or(0.0) + acc_t.unwrap_or(0.0));
            }
            let sub = match mass {
                Some(t) => format!(
                    "{} {}  ·  {since}",
                    mass_kg_text(t * 1000.0, unit),
                    spec.mass.0
                ),
                None => since,
            };
            (fmt_compact(vol * 1e9 / vper, 4), sub)
        };
        let (hour_v, hour_sub) = since_tile(h0, format!("since {}:00", wall.format("%H")));
        let (day_v, day_sub) = since_tile(d0, "since midnight".into());

        let used = p.speed.used();
        let mode = s.speed_mode;
        let var = if st.var_text.is_empty() {
            String::new()
        } else {
            format!("  {}", st.var_text)
        };
        let (spd_sub, spd_tone) = if mode == SpeedMode::Manual {
            let differs = if st.differs { "  ·  DIFFERS" } else { "" };
            (
                format!("measured {}{differs}", st.spd_text),
                if st.differs { Tone::Bad } else { Tone::Muted },
            )
        } else if p.speed.live.is_none() || used <= 0.0 {
            (p.speed.no_speed_text().to_string(), Tone::Warn)
        } else if st.differs {
            (format!("measured {}  ·  DIFFERS", st.spd_text), Tone::Bad)
        } else {
            (format!("from the {}{var}", mode.key()), Tone::Muted)
        };
        let spd_value = speed_text(used, unit, tb);
        let spd_value = if spd_value.is_empty() {
            "—".into()
        } else {
            spd_value
        };
        vec![
            tile(
                "FLOW NOW",
                &st.flow.value,
                &flow_label(unit, tb),
                Tone::Ink,
                &st.flow.sub,
                st.flow.sub_tone,
            ),
            tile(
                "THIS HOUR",
                &hour_v,
                vname,
                Tone::Ink,
                &hour_sub,
                Tone::Muted,
            ),
            tile("TODAY", &day_v, vname, Tone::Ink, &day_sub, Tone::Muted),
            tile(
                "TOTAL",
                &st.total.value,
                vname,
                Tone::Ink,
                &st.total.sub,
                Tone::Muted,
            ),
            tile(
                "BELT SPEED",
                &spd_value,
                &speed_label(unit, tb),
                Tone::Ink,
                &spd_sub,
                spd_tone,
            ),
            tile(
                "DIRECTION",
                &st.direction.value,
                "",
                st.direction.tone,
                &st.direction.sub,
                st.direction.sub_tone,
            ),
            tile(
                "LOAD CENTRE",
                &st.centre.value,
                unit.name(),
                st.centre.tone,
                &st.centre.sub,
                st.centre.sub_tone,
            ),
        ]
    }

    // ---- The export window ----

    /// The export window's figures for `period`: its two lines, title, label, whether the
    /// running minute is in it, and the recording line.
    pub(crate) fn export_data(&self, period: &str, wall: NaiveDateTime) -> Value {
        let period = parse_period(period).unwrap_or(Period::Reset);
        let f = self.period_figures(period, wall);
        let (line1, line2) = window_lines(&f, self.settings.units, self.settings.time_base);
        let recording = match &self.rec {
            Some(r) => {
                let bytes: u64 = r
                    .files
                    .iter()
                    .map(|p| std::fs::metadata(p).map_or(0, |m| m.len()))
                    .sum();
                format!(
                    "●  {}  ·  {} frames  ·  {}  ·  {:.1} MB",
                    r.rec.name,
                    commas(r.rec.frames),
                    fmt_hms(r.rec.duration_s(wall)),
                    bytes as f64 / 1e6
                )
            }
            None => "off".to_string(),
        };
        json!({
            "period": period.key(),
            "title": f.title,
            "label": f.label,
            "line1": line1,
            "line2": line2,
            "running": f.running,
            "recording": recording,
            "recording_on": self.rec.is_some(),
            "export_dir": self.paths.exports_dir.display().to_string(),
        })
    }

    fn period_figures(
        &self,
        period: Period,
        wall: NaiveDateTime,
    ) -> mining_sentry_core::export::PeriodFigures {
        let p = &self.pipe;
        export_period(
            period,
            &self.vlog,
            &p.integrator,
            p.density_kgm3,
            p.track.max_mm,
            p.track.wobble_mm,
            wall,
        )
    }

    /// Writes the five sheets of `period` as CSV files to the export folder.
    pub(crate) fn export_csv(
        &self,
        period: &str,
        now: f64,
        wall: NaiveDateTime,
    ) -> Result<Vec<String>, String> {
        let period = parse_period(period).ok_or_else(|| format!("no such period: {period}"))?;
        let dir = export_dir_ready(&self.paths).map_err(|e| format!("could not save: {e}"))?;
        let p = &self.pipe;
        let s = &self.settings;
        let f = self.period_figures(period, wall);
        let st = belt_state(p, now, s.units, s.time_base, wall);
        let m = &p.motion;
        let live = LiveState {
            speed_used_mms: p.speed.used(),
            measured_mms: (m.fresh(now) && m.speed_mms.is_finite()).then_some(m.speed_mms),
            direction: st.direction.value.clone(),
            direction_sub: st.direction.sub.clone(),
            offset_mm: p.track.offset_mm(),
        };
        let ctx = SheetContext {
            n: p.n,
            res: p.res,
            mesh: self.mesh,
            link: self.link.text.clone(),
            settings_file: self.paths.settings_path().display().to_string(),
            volume_log: self.paths.db_path().display().to_string(),
            export_dir: dir.display().to_string(),
        };
        let tables = sheets(
            &f,
            s,
            &p.filter_settings,
            &ctx,
            s.units,
            s.time_base,
            p.density_kgm3,
            Some(&live),
            wall,
        );
        let base = stamp_name(
            &format!("mining_sentry_{}", period.file_part()),
            wall,
            "csv",
        );
        let base = base.trim_end_matches(".csv");
        let mut files = Vec::new();
        for ((name, rows), sheet) in tables.iter().zip(SHEETS) {
            debug_assert_eq!(name, sheet);
            let path = dir.join(format!("{base}_{sheet}.csv"));
            write_csv(&path, rows).map_err(|e| format!("could not save: {e}"))?;
            files.push(path.display().to_string());
        }
        Ok(files)
    }

    /// Writes the spike statistics to the export folder.
    pub(crate) fn export_spike_csv(&mut self, wall: NaiveDateTime) -> Result<String, String> {
        let p = &self.pipe;
        let fs = &p.filter_settings;
        let rows = spike_csv(
            p.filter.stats(),
            self.stats_since,
            wall,
            p.geo.h_mm,
            fs.on,
            fs.max_height_mm,
            fs.spike_mm,
            fs.confirm,
            p.n,
        );
        let name = local_now()
            .format("spike_stats_%Y%m%d_%H%M%S.csv")
            .to_string();
        let result = self.save_in_exports(&name, |path| write_csv(path, &rows));
        self.spike_note = match &result {
            Ok(_) => format!("saved {}", self.folder_and(&name)),
            Err(e) => e.clone(),
        };
        result
    }

    /// Writes the minutes of the volume history to the export folder.
    pub(crate) fn export_volume_csv(&mut self, wall: NaiveDateTime) -> Result<String, String> {
        let lines = volume_csv(&self.vlog);
        let name = wall.format("volume_log_%Y%m%d_%H%M%S.csv").to_string();
        let result = self.save_in_exports(&name, |path| write_lines(path, &lines));
        self.dash_note = match &result {
            Ok(_) => format!("saved {name}"),
            Err(e) => e.clone(),
        };
        result
    }

    /// Saves a PNG picture of the window in the export folder.
    pub(crate) fn save_png(&mut self, bytes: &[u8], wall: NaiveDateTime) -> Result<String, String> {
        let name = wall.format("tof_snapshot_%Y%m%d_%H%M%S.png").to_string();
        let result = self.save_in_exports(&name, |path| std::fs::write(path, bytes));
        match &result {
            Ok(_) => {
                let text = format!("saved {}", self.folder_and(&name));
                self.flash(&text, 4.0);
            }
            Err(e) => {
                let text: String = format!("could not save the snapshot: {e}")
                    .chars()
                    .take(80)
                    .collect();
                self.flash(&text, 6.0);
            }
        }
        result
    }

    /// `exports/name` with the platform's separator.
    fn folder_and(&self, name: &str) -> String {
        let folder = self
            .paths
            .exports_dir
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();
        Path::new(&folder).join(name).display().to_string()
    }

    /// Runs `write` on `name` in the export folder; the reply is the path or the error.
    fn save_in_exports(
        &self,
        name: &str,
        write: impl FnOnce(&Path) -> std::io::Result<()>,
    ) -> Result<String, String> {
        let dir = export_dir_ready(&self.paths).map_err(|e| format!("could not save: {e}"))?;
        let path = dir.join(name);
        write(&path).map_err(|e| format!("could not save: {e}"))?;
        Ok(path.display().to_string())
    }
}

/// The period of its key.
fn parse_period(key: &str) -> Option<Period> {
    [
        Period::Reset,
        Period::Hour,
        Period::Today,
        Period::Day24,
        Period::All,
    ]
    .into_iter()
    .find(|p| p.key() == key)
}

/// The warning while no belt speed is in force.
fn no_speed_line(mode: SpeedMode, no_speed: &str) -> String {
    let head = if mode == SpeedMode::Manual {
        "BELT SPEED NOT SET".to_string()
    } else {
        format!("{}  ·  {}", mode.name(), no_speed.to_uppercase())
    };
    format!("{head}  ·  nothing is counted")
}
