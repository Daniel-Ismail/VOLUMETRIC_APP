//! The export window's figures and texts, and the tables written as CSV files: the period
//! sheets (Summary, Minutes, Hours, Days, Settings), the spike statistics and the volume log.
//!
//! Nothing here reads a clock or writes a file: `now` and every row come in as arguments, and
//! the tables come out as rows of text cells for the caller to write.

use chrono::{NaiveDateTime, TimeDelta, Timelike};

use crate::filter::{FilterSettings, SpikeStats};
use crate::flow::{Integrator, MinuteRow, fmt_hms};
use crate::history::{Bucket, FIELDS, VolumeLog, record};
use crate::settings::{Settings, SpeedMode};
use crate::units::{TimeBase, Unit, flow_text, fmt_plain, fmt_sig, length_text, mass_kg_text};

/// A minute counts towards the peak flow only with at least this many live seconds.
const PEAK_MIN_LIVE_S: f64 = 30.0;

/// Significant digits of a number cell, as the workbook wrote them.
const CELL_DIGITS: usize = 15;

/// Time stamps in the sheets and the spike statistics.
const CELL_STAMP: &str = "%Y-%m-%d %H:%M:%S";

/// Time stamp in export file names.
const NAME_STAMP: &str = "%Y%m%d_%H%M%S";

// ---------------------------------------------------------------- periods and figures

/// The time ranges the export window offers.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Period {
    /// Since RESET TOTAL, from the live total.
    Reset,
    /// The last 60 minutes.
    Hour,
    /// Since local midnight.
    Today,
    /// The last 24 hours.
    Day24,
    /// Everything the volume log holds.
    All,
}

impl Period {
    /// The period's name in commands and settings.
    pub fn key(self) -> &'static str {
        match self {
            Period::Reset => "reset",
            Period::Hour => "hour",
            Period::Today => "today",
            Period::Day24 => "24h",
            Period::All => "all",
        }
    }

    /// The text of the period's button.
    pub fn title(self) -> &'static str {
        match self {
            Period::Reset => "SINCE RESET",
            Period::Hour => "LAST HOUR",
            Period::Today => "TODAY",
            Period::Day24 => "LAST 24 H",
            Period::All => "ALL LOGGED",
        }
    }

    /// What the period covers, in words.
    pub fn description(self) -> &'static str {
        match self {
            Period::Reset => "since RESET TOTAL",
            Period::Hour => "the last 60 minutes",
            Period::Today => "since midnight",
            Period::Day24 => "the last 24 hours",
            Period::All => "the whole volume log",
        }
    }

    /// The period's part of export file names.
    pub fn file_part(self) -> &'static str {
        match self {
            Period::Reset => "since_reset",
            Period::Hour => "last_hour",
            Period::Today => "today",
            Period::Day24 => "last_24h",
            Period::All => "all",
        }
    }
}

/// The figures of one period.
#[derive(Debug, Clone, PartialEq)]
pub struct PeriodFigures {
    /// The period's title ("LAST HOUR").
    pub title: String,
    /// The period in words ("since reset 10:00", "all logged (3 days)").
    pub label: String,
    /// Start of the period; always set.
    pub t0: Option<NaiveDateTime>,
    /// End of the period: the time of the export.
    pub t1: NaiveDateTime,
    /// Volume counted (mm³).
    pub vol_mm3: f64,
    /// Mass counted (kg); None when no minute had a mass.
    pub mass_kg: Option<f64>,
    /// Seconds during which material was counted.
    pub live_s: f64,
    /// Minutes with data, the running minute included.
    pub minutes: usize,
    /// Highest flow of a minute with at least 30 live seconds (mm³/s); None when there is none.
    pub peak_flow_mm3s: Option<f64>,
    /// The minute of the highest flow.
    pub peak_minute: Option<NaiveDateTime>,
    /// Minutes whose mean load centre lay beyond the wander limit.
    pub wander_minutes: usize,
    /// Minutes whose load centre swung further than the wobble limit.
    pub wobble_minutes: usize,
    /// The logged minutes of the period, oldest first, then the running minute if `running`.
    pub rows: Vec<MinuteRow>,
    /// The last row is the minute still running, not yet in the log.
    pub running: bool,
}

impl PeriodFigures {
    /// Mean flow over the live time (mm³/s), 0 without live time.
    fn mean_flow_mm3s(&self) -> f64 {
        if self.live_s > 0.0 {
            self.vol_mm3 / self.live_s
        } else {
            0.0
        }
    }

    /// The peak flow, or the mean flow when no minute had enough live time (mm³/s).
    fn peak_or_mean_mm3s(&self) -> f64 {
        self.peak_flow_mm3s.unwrap_or_else(|| self.mean_flow_mm3s())
    }
}

/// `t` with the seconds and fractions dropped.
fn floor_minute(t: NaiveDateTime) -> NaiveDateTime {
    t.date()
        .and_hms_opt(t.hour(), t.minute(), 0)
        .expect("hour and minute of a valid time")
}

/// The running minute as a row, stamped with the integrator's minute (the minute of `now`
/// before the first step), when it has live time or a load-centre sample; None otherwise.
fn running_row(integ: &Integrator, density: Option<f64>, now: NaiveDateTime) -> Option<MinuteRow> {
    let acc = &integ.acc;
    if !(acc.live > 0.0 || acc.off_n > 0) {
        return None;
    }
    let vol_m3 = acc.vol * 1e-9;
    let has_off = acc.off_n > 0;
    Some(MinuteRow {
        minute: integ.minute().unwrap_or_else(|| floor_minute(now)),
        vol_m3,
        live_s: acc.live,
        mass_t: density.map(|d| vol_m3 * d / 1000.0),
        speed_mms: if acc.live > 0.0 {
            acc.spd / acc.live
        } else {
            0.0
        },
        centre_mm: has_off.then(|| acc.off_sum / f64::from(acc.off_n)),
        wander_mm: has_off.then_some(acc.off_max - acc.off_min),
    })
}

/// The figures of `period` at `now`. The reset period takes its volume, mass and live time
/// from the live total; the others sum the logged minutes from the minute of the period's
/// start to `now` plus the running minute. Wander and wobble minutes are counted against
/// `track_max_mm` and `track_wobble_mm`.
pub fn export_period(
    period: Period,
    log: &VolumeLog,
    integ: &Integrator,
    density: Option<f64>,
    track_max_mm: f64,
    track_wobble_mm: f64,
    now: NaiveDateTime,
) -> PeriodFigures {
    let t0 = match period {
        Period::Reset => integ.total_since,
        Period::Hour => now - TimeDelta::hours(1),
        Period::Today => now.date().and_hms_opt(0, 0, 0).expect("valid midnight"),
        Period::Day24 => now - TimeDelta::hours(24),
        Period::All => log.rows.first().map_or(now, |r| r.minute.min(now)),
    };
    let m0 = floor_minute(t0);
    let mut rows: Vec<MinuteRow> = log
        .rows
        .iter()
        .filter(|r| m0 <= r.minute && r.minute <= now)
        .cloned()
        .collect();
    let running = match running_row(integ, density, now) {
        Some(r) if m0 <= r.minute && r.minute <= now => {
            rows.push(r);
            true
        }
        _ => false,
    };

    let (vol_mm3, mass_kg, live_s) = if period == Period::Reset {
        let vol_m3 = integ.total_mm3 * 1e-9;
        (
            integ.total_mm3,
            density.map(|d| vol_m3 * d),
            integ.total_live_s,
        )
    } else {
        let masses: Vec<f64> = rows.iter().filter_map(|r| r.mass_t).collect();
        let mass_t = (!masses.is_empty()).then(|| masses.iter().sum::<f64>());
        (
            rows.iter().map(|r| r.vol_m3).sum::<f64>() * 1e9,
            mass_t.map(|t| t * 1000.0),
            rows.iter().map(|r| r.live_s).sum(),
        )
    };

    let mut peak: Option<(f64, NaiveDateTime)> = None;
    for r in rows.iter().filter(|r| r.live_s >= PEAK_MIN_LIVE_S) {
        let flow = r.vol_m3 * 1e9 / r.live_s;
        if peak.is_none_or(|(best, _)| flow > best) {
            peak = Some((flow, r.minute));
        }
    }
    let wander_minutes = rows
        .iter()
        .filter(|r| r.centre_mm.is_some_and(|c| c.abs() > track_max_mm))
        .count();
    let wobble_minutes = rows
        .iter()
        .filter(|r| r.wander_mm.is_some_and(|w| w > track_wobble_mm))
        .count();

    let label = match period {
        Period::Reset => format!("since reset {}", integ.total_since.format("%H:%M")),
        Period::All if rows.is_empty() => "all logged (nothing yet)".to_string(),
        Period::All => {
            let days = (now - t0).num_days() + 1;
            format!(
                "all logged ({days} day{})",
                if days != 1 { "s" } else { "" }
            )
        }
        _ => period.description().to_string(),
    };

    PeriodFigures {
        title: period.title().to_string(),
        label,
        t0: Some(t0),
        t1: now,
        vol_mm3,
        mass_kg,
        live_s,
        minutes: rows.len(),
        peak_flow_mm3s: peak.map(|(flow, _)| flow),
        peak_minute: peak.map(|(_, minute)| minute),
        wander_minutes,
        wobble_minutes,
        rows,
        running,
    }
}

// ---------------------------------------------------------------- texts

/// "1234567" -> "1,234,567".
fn thousands(n: usize) -> String {
    let digits = n.to_string();
    let mut out = String::with_capacity(digits.len() + digits.len() / 3);
    for (i, c) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i).is_multiple_of(3) {
            out.push(',');
        }
        out.push(c);
    }
    out
}

/// Volume per time base in the unit's volume, e.g. "m³/h".
fn flow_unit(unit: Unit, tb: TimeBase) -> String {
    format!("{}/{}", unit.spec().vol.0, tb.name())
}

/// The two summary lines of the export window: the period and its length, then the totals,
/// the mean flow and the tracking verdict.
pub fn window_lines(f: &PeriodFigures, unit: Unit, tb: TimeBase) -> (String, String) {
    let spec = unit.spec();
    let t0 = f.t0.unwrap_or(f.t1);
    let line1 = format!(
        "{}  ·  {}  →  {}  ·  {} minutes with data",
        f.title,
        t0.format("%Y-%m-%d %H:%M"),
        f.t1.format("%H:%M"),
        thousands(f.minutes)
    );
    let mass = match f.mass_kg {
        Some(kg) => format!("{} {}", mass_kg_text(kg, unit), spec.mass.0),
        None => "no density".to_string(),
    };
    let line2 = format!(
        "{} {}  ·  {mass}  ·  {} live  ·  mean flow {} {}  ·  tracking {}",
        fmt_sig(f.vol_mm3 / spec.vol.1, 4),
        spec.vol.0,
        fmt_hms(f.live_s),
        flow_text(f.mean_flow_mm3s(), unit, tb),
        flow_unit(unit, tb),
        track_summary(f)
    );
    (line1, line2)
}

/// The tracking verdict of the period: wander first, then wobble, else "OK".
pub fn track_summary(f: &PeriodFigures) -> String {
    if f.wander_minutes > 0 {
        format!("{} min WANDER", f.wander_minutes)
    } else if f.wobble_minutes > 0 {
        format!("{} min WOBBLE", f.wobble_minutes)
    } else {
        "OK".to_string()
    }
}

/// The minutes off track in the period: "{a} min wander  ·  {b} min wobble".
pub fn track_sub(f: &PeriodFigures) -> String {
    format!(
        "{} min wander  ·  {} min wobble",
        f.wander_minutes, f.wobble_minutes
    )
}

// ---------------------------------------------------------------- period sheets

/// The belt figures of the moment the export is made, for the Summary sheet.
#[derive(Debug, Clone, PartialEq)]
pub struct LiveState {
    /// The belt speed the flow is counted with (mm/s); 0 when there is none.
    pub speed_used_mms: f64,
    /// The speed measured from the load's movement (mm/s); None when not measured now.
    pub measured_mms: Option<f64>,
    /// The direction text ("▲ FORWARD", "■ STOPPED", ...).
    pub direction: String,
    /// The line under the direction ("along the belt (▲ arrow)", ...).
    pub direction_sub: String,
    /// The load centre's offset from its reference (mm); NaN when nothing is on the belt.
    pub offset_mm: f64,
}

/// What the Settings sheet shows that the settings file does not hold.
#[derive(Debug, Clone, PartialEq)]
pub struct SheetContext {
    /// Number of sensors.
    pub n: usize,
    /// Zones per side of the sensor matrices now (8 or 4).
    pub res: usize,
    /// Mesh samples per zone of the 3D view.
    pub mesh: usize,
    /// The link text ("COM3 · 921600", "DEMO · simulated belt").
    pub link: String,
    /// Path of the settings file.
    pub settings_file: String,
    /// Path of the volume log (the database).
    pub volume_log: String,
    /// The export folder.
    pub export_dir: String,
}

/// A number cell: up to 15 significant digits, no exponent; empty when not finite.
fn num(x: f64) -> String {
    fmt_plain(x, CELL_DIGITS)
}

/// An optional number cell: empty for None.
fn opt_num(x: Option<f64>) -> String {
    x.map(num).unwrap_or_default()
}

/// A time cell.
fn stamp(t: NaiveDateTime) -> String {
    t.format(CELL_STAMP).to_string()
}

/// A row of text cells.
fn cells<const N: usize>(items: [&str; N]) -> Vec<String> {
    items.into_iter().map(str::to_string).collect()
}

/// The workbook's sheets of the period `f`, one table each (header row first), values in the
/// display unit `unit` per time base `tb`: Summary, Minutes, Hours, Days and Settings.
/// `filter` and `ctx` give the Settings sheet what the settings file does not hold;
/// `density` (kg/m³) is the one in force.
///
/// The rows about the belt right now come from `live`; without it they are left without a
/// value, except the Summary's speed in use when it is the typed one.
#[allow(clippy::too_many_arguments)]
pub fn sheets(
    f: &PeriodFigures,
    settings: &Settings,
    filter: &FilterSettings,
    ctx: &SheetContext,
    unit: Unit,
    tb: TimeBase,
    density: Option<f64>,
    live: Option<&LiveState>,
    now: NaiveDateTime,
) -> Vec<(String, Vec<Vec<String>>)> {
    let spec = unit.spec();
    let u = unit.name();
    let (vname, vper) = (spec.vol.0, spec.vol.1);
    let (mname, mper) = spec.mass;
    let flow_u = flow_unit(unit, tb);
    let spd_u = format!("{u}/{}", tb.name());
    let vol = |mm3: f64| num(mm3 / vper);
    let mass_t = |t: Option<f64>| opt_num(t.map(|t| t * 1000.0 / mper));
    let flow = |mm3s: f64| num(mm3s * tb.seconds() / vper);
    let length = |mm: Option<f64>| opt_num(mm.filter(|v| v.is_finite()).map(|v| v / spec.f));
    let speed = |mms: f64| {
        if mms > 0.0 {
            num(mms * tb.seconds() / spec.f)
        } else {
            String::new()
        }
    };
    let t0 = f.t0.unwrap_or(f.t1);

    let speed_in_use = match live {
        Some(l) => speed(l.speed_used_mms),
        None if settings.speed_mode == SpeedMode::Manual => speed(settings.speed_mms),
        None => String::new(),
    };
    let (measured, direction, direction_sub, centre) = match live {
        Some(l) => (
            l.measured_mms.map(speed).unwrap_or_default(),
            l.direction.clone(),
            l.direction_sub.clone(),
            length(Some(l.offset_mm)),
        ),
        None => Default::default(),
    };
    let summary = vec![
        cells(["Item", "Value", "Unit / note"]),
        vec!["Period".into(), f.title.clone(), f.label.clone()],
        vec!["From".into(), stamp(t0), String::new()],
        vec!["To".into(), stamp(f.t1), String::new()],
        vec!["Total volume".into(), vol(f.vol_mm3), vname.into()],
        vec![
            "Total mass".into(),
            opt_num(f.mass_kg.map(|kg| kg / mper)),
            if f.mass_kg.is_some() {
                mname
            } else {
                "no density set"
            }
            .into(),
        ],
        vec!["Live time".into(), fmt_hms(f.live_s), "h:mm:ss".into()],
        vec!["Live time (s)".into(), num(f.live_s), "s".into()],
        vec!["Mean flow".into(), flow(f.mean_flow_mm3s()), flow_u.clone()],
        vec![
            "Peak flow (best minute)".into(),
            flow(f.peak_or_mean_mm3s()),
            flow_u.clone(),
        ],
        vec![
            "Minutes with data".into(),
            f.minutes.to_string(),
            "min".into(),
        ],
        vec![
            "Minutes with belt wander".into(),
            f.wander_minutes.to_string(),
            format!(
                "beyond {} {u}",
                length_text(settings.track_max_mm, unit, None)
            ),
        ],
        vec![
            "Minutes with wobble".into(),
            f.wobble_minutes.to_string(),
            format!(
                "over {} {u} peak to peak",
                length_text(settings.track_wobble_mm, unit, None)
            ),
        ],
        vec![
            "Speed source".into(),
            settings.speed_mode.name().into(),
            String::new(),
        ],
        vec![
            "Belt speed (in use)".into(),
            speed_in_use.clone(),
            spd_u.clone(),
        ],
        vec!["Measured speed (now)".into(), measured, spd_u.clone()],
        vec!["Direction (now)".into(), direction, direction_sub],
        vec!["Load centre (now)".into(), centre, u.into()],
        vec![
            "Density".into(),
            opt_num(density.map(|d| d / spec.dens.1)),
            spec.dens.0.into(),
        ],
        vec!["Generated".into(), stamp(now), String::new()],
    ];

    let mut minutes = vec![vec![
        "Minute".to_string(),
        format!("Volume ({vname})"),
        format!("Mass ({mname})"),
        "Live (s)".to_string(),
        format!("Belt speed ({spd_u})"),
        format!("Load centre ({u})"),
        format!("Swing p-p ({u})"),
        format!("Flow ({flow_u})"),
        "Wander".to_string(),
        "Wobble".to_string(),
        "Note".to_string(),
    ]];
    let last = f.rows.len().saturating_sub(1);
    for (i, r) in f.rows.iter().enumerate() {
        let live = r.live_s;
        let yes = |flag: bool| if flag { "yes" } else { "" }.to_string();
        minutes.push(vec![
            stamp(r.minute),
            vol(r.vol_m3 * 1e9),
            mass_t(r.mass_t),
            num(live),
            if live > 0.0 {
                speed(r.speed_mms)
            } else {
                String::new()
            },
            length(r.centre_mm),
            length(r.wander_mm),
            if live > 0.0 {
                flow(r.vol_m3 * 1e9 / live)
            } else {
                num(0.0)
            },
            yes(r.centre_mm.is_some_and(|c| c.abs() > settings.track_max_mm)),
            yes(r.wander_mm.is_some_and(|w| w > settings.track_wobble_mm)),
            if f.running && i == last {
                "running"
            } else {
                ""
            }
            .to_string(),
        ]);
    }

    // The period's minutes, the running one included, bucketed as the volume log buckets.
    let period_log = VolumeLog {
        rows: f.rows.clone(),
        version: 0,
    };
    let bucket_sheet = |kind: Bucket, what: &str| {
        let sums = period_log.bucket_rows(t0, f.t1, kind);
        let mut out = vec![vec![
            what.to_string(),
            format!("Volume ({vname})"),
            format!("Mass ({mname})"),
            "Live (s)".to_string(),
            format!("Mean flow ({flow_u})"),
        ]];
        for b in sums {
            out.push(vec![
                stamp(b.start),
                vol(b.vol_m3 * 1e9),
                mass_t(b.mass_t),
                num(b.live_s),
                if b.live_s > 0.0 {
                    flow(b.vol_m3 * 1e9 / b.live_s)
                } else {
                    num(0.0)
                },
            ]);
        }
        out
    };

    let len = |mm: f64| num(mm / spec.f);
    let tare_set: Vec<String> = {
        let mut res: Vec<usize> = settings
            .tare
            .as_object()
            .map(|m| m.keys().filter_map(|k| k.parse().ok()).collect())
            .unwrap_or_default();
        res.sort_unstable();
        res.iter().map(|r| format!("{r}x{r}")).collect()
    };
    let tare = format!(
        "{}{}",
        on_off(settings.tare_on),
        if tare_set.is_empty() {
            "  ·  not set".to_string()
        } else {
            format!("  ·  set for {}", tare_set.join(", "))
        }
    );
    let colour_range = if settings.range_auto {
        "AUTO".to_string()
    } else {
        let hi = settings.range_hi_mm.unwrap_or(settings.belt_height_mm);
        format!(
            "{} .. {}",
            length_text(settings.range_lo_mm, unit, None),
            length_text(hi, unit, None)
        )
    };
    let text_row = |a: &str, b: String, c: &str| vec![a.to_string(), b, c.to_string()];
    let settings_rows = vec![
        cells(["Setting", "Value", "Unit"]),
        text_row("Belt height", len(settings.belt_height_mm), u),
        text_row("Sensor spacing", len(settings.spacing_mm), u),
        text_row("Sensors", ctx.n.to_string(), ""),
        text_row("Resolution", format!("{0}x{0}", ctx.res), "zones"),
        text_row("Mesh samples per zone", ctx.mesh.to_string(), ""),
        text_row("Speed source", settings.speed_mode.name().into(), ""),
        // The same speed as the Summary's (the viewer writes `speed_used()` in both).
        text_row("Belt speed (in use)", speed_in_use, &spd_u),
        text_row(
            "Time base",
            match tb {
                TimeBase::Min => "per minute",
                TimeBase::Hour => "per hour",
            }
            .into(),
            "",
        ),
        text_row(
            "Density",
            opt_num(density.map(|d| d / spec.dens.1)),
            spec.dens.0,
        ),
        text_row("Units", u.into(), ""),
        text_row("Max wander", len(settings.track_max_mm), u),
        text_row(
            "Wobble limit (peak to peak)",
            len(settings.track_wobble_mm),
            u,
        ),
        text_row("Load centre reference", len(settings.track_ref_mm), u),
        text_row("Outlier filter", on_off(filter.on).into(), ""),
        text_row("Max height", len(filter.max_height_mm), u),
        text_row("Spike", len(filter.spike_mm), u),
        text_row("Confirm frames", filter.confirm.to_string(), ""),
        text_row(
            "Fill",
            format!("{}  {}", filter.fill.name(), filter.around),
            "",
        ),
        text_row("Tare", tare, ""),
        text_row("Palette", settings.palette.name().into(), ""),
        text_row("Colour range", colour_range, u),
        text_row("Source", ctx.link.clone(), ""),
        text_row("Settings file", ctx.settings_file.clone(), ""),
        text_row("Volume log", ctx.volume_log.clone(), ""),
        text_row("Export folder", ctx.export_dir.clone(), ""),
        text_row("Theme", settings.theme.name().into(), ""),
        text_row("Retention (days)", settings.retention_days.to_string(), ""),
    ];

    vec![
        ("Summary".to_string(), summary),
        ("Minutes".to_string(), minutes),
        ("Hours".to_string(), bucket_sheet(Bucket::Hour, "Hour")),
        ("Days".to_string(), bucket_sheet(Bucket::Day, "Day")),
        ("Settings".to_string(), settings_rows),
    ]
}

/// "ON" or "OFF".
fn on_off(on: bool) -> &'static str {
    if on { "ON" } else { "OFF" }
}

// ---------------------------------------------------------------- spike statistics

/// A setting as the spike statistics write it: whole values without a decimal point, others
/// in the shortest form. This is the viewer's form for the default maximum height and spike
/// ("680", "120"), which are whole numbers there; once their sliders have been moved the
/// viewer holds them as floats and writes "680.0", which these arguments cannot tell apart.
fn whole_or_float(x: f64) -> String {
    if x.fract() == 0.0 && x.abs() < 1e15 {
        format!("{}", x as i64)
    } else {
        format!("{x:?}")
    }
}

/// The rows of the spike statistics file: the counting window, the filter settings (`h_mm`
/// the belt height, `max_h` and `spike_mm` in mm, `confirm` frames), one counter row per
/// sensor, each of the first `n` sensors' outlier counts per zone with the far end of the belt on
/// top (the last matrix row first), and the histogram of heights above the highest neighbour.
#[allow(clippy::too_many_arguments)]
pub fn spike_csv(
    stats: &SpikeStats,
    since: NaiveDateTime,
    now: NaiveDateTime,
    h_mm: f64,
    filter_on: bool,
    max_h: f64,
    spike_mm: f64,
    confirm: u32,
    n: usize,
) -> Vec<Vec<String>> {
    // Only sensors the statistics hold can be written.
    let n = n.min(stats.n);
    let mut rows = vec![
        cells(["Mining Sentry - spike statistics"]),
        vec!["counting since".into(), stamp(since)],
        vec!["saved".into(), stamp(now)],
        vec![
            "belt height mm".into(),
            format!("{h_mm:?}"),
            "filter".into(),
            on_off(filter_on).into(),
            "max height mm".into(),
            whole_or_float(max_h),
            "spike mm".into(),
            whole_or_float(spike_mm),
            "confirm frames".into(),
            confirm.to_string(),
        ],
        Vec::new(),
        cells([
            "sensor",
            "frames",
            "zones checked",
            "too high",
            "lone spikes",
            "confirmed real",
            "removed",
            "outlier %",
        ]),
    ];
    for s in 0..n {
        let zones = stats.zones[s];
        let pct = if zones > 0 {
            100.0 * (stats.high[s] + stats.lone[s]) as f64 / zones as f64
        } else {
            0.0
        };
        rows.push(vec![
            format!("S{}", s + 1),
            stats.frames[s].to_string(),
            zones.to_string(),
            stats.high[s].to_string(),
            stats.lone[s].to_string(),
            stats.confirmed[s].to_string(),
            stats.removed[s].to_string(),
            format!("{pct:.3}"),
        ]);
    }
    let res = stats.res;
    for s in 0..n {
        rows.push(Vec::new());
        rows.push(vec![format!(
            "S{} outliers per zone (as TOP VIEW: top row = far end along the belt)",
            s + 1
        )]);
        let matrix = &stats.zone_hits[s * res * res..(s + 1) * res * res];
        for row in matrix.chunks(res).rev() {
            rows.push(row.iter().map(u64::to_string).collect());
        }
    }
    rows.push(Vec::new());
    rows.push(cells(["mm above highest neighbour (bin start)", "zones"]));
    for (i, count) in stats.hist_excess.iter().enumerate() {
        rows.push(vec![
            ((i as f64 * SpikeStats::BIN_MM) as i64).to_string(),
            count.to_string(),
        ]);
    }
    rows
}

// ---------------------------------------------------------------- volume log

/// The lines of a volume log file from the minutes held: the header, then one line per
/// minute, without line ends.
pub fn volume_csv(log: &VolumeLog) -> Vec<String> {
    std::iter::once(FIELDS.join(","))
        .chain(log.rows.iter().map(record))
        .collect()
}

// ---------------------------------------------------------------- file names

/// `{prefix}_{YYYYmmdd_HHMMSS}.{ext}` of `now`.
pub fn stamp_name(prefix: &str, now: NaiveDateTime, ext: &str) -> String {
    format!("{prefix}_{}.{ext}", now.format(NAME_STAMP))
}
