//! The throughput report: one A4 landscape page for a period with its key figures, the volume
//! per bucket, the load centre and flow per minute, and the status at the time of the export.
//!
//! The page is composed as SVG ([`report_svg`]) and rendered from there to PNG and PDF
//! ([`render_report`]) with the bundled fonts only. Positions are given as the viewer's
//! fractions of the page, from its lower left corner.

use std::fmt::Write;
use std::sync::{Arc, OnceLock};

use chrono::{DateTime, NaiveDateTime, TimeDelta};
use resvg::tiny_skia::{Color, Pixmap, Transform};
use resvg::usvg::{Options, Tree, fontdb};

use crate::export::{PeriodFigures, SheetContext, thousands, track_sub, track_summary};
use crate::flow::fmt_hms;
use crate::history::{Bucket, BucketSum, gapped};
use crate::settings::Settings;
use crate::status::{dens_label, dens_text, flow_label, speed_label};
use crate::units::{
    TimeBase, Unit, flow_text, fmt_compact, fmt_sig, length_text, mass_kg_text, speed_text,
};

/// The page in user units: A4 landscape at 96 dpi.
const PAGE_W: f64 = 1123.0;
const PAGE_H: f64 = 794.0;
/// The picture in pixels: the page at 150 dpi.
const PNG_W: u32 = 1754;
const PNG_H: u32 = 1240;
/// Resolution of the user units, for the size of the PDF page.
const DPI: f32 = 96.0;
/// User units per point.
const PT: f64 = 96.0 / 72.0;

/// The font family of every text. It holds a digit, so it is only a valid name in quotes.
const FAMILY: &str = "'Source Sans 3'";
/// Height of the capitals of the font, in font sizes.
const CAP_HEIGHT: f64 = 0.66;

const INK: &str = "#1a1a1a";
const MUTED: &str = "#5f6a7a";
const LINE: &str = "#d5dbe3";
const PANEL: &str = "#f4f6f9";
const ACCENT: &str = "#0a84d6";
const BAD: &str = "#b3261e";
const OK: &str = "#1e7a45";
const GRID: &str = "#edf1f5";
const YELLOW: &str = "#ffcd11";
/// The load centre line, the viewer's first sensor colour.
const CENTRE: &str = "#6d5df6";

const REGULAR: u16 = 400;
const SEMIBOLD: u16 = 600;
const BOLD: u16 = 700;

/// Width of a digit of the axis labels, in font sizes.
const DIGIT_WIDTH: f64 = 0.5;
/// Size of the axis labels (pt).
const AXIS_PT: f64 = 7.0;
/// A line of at most this many points shows them as dots.
const MARKERS_MAX: usize = 400;
/// The step of the minute rows (s).
const MINUTE_S: f64 = 60.0;

/// The steps of a time axis in seconds, the largest first: 7, 2, 1 days, 12, 6, 3, 2, 1
/// hours, 30, 15, 10, 5, 2, 1 minutes.
const TIME_STEPS_S: [i64; 14] = [
    604_800, 172_800, 86_400, 43_200, 21_600, 10_800, 7_200, 3_600, 1_800, 900, 600, 300, 120, 60,
];
/// The least ticks of a time axis.
const TIME_TICKS_MIN: usize = 3;

/// The rows of the STATUS AT EXPORT block.
#[derive(Debug, Clone, PartialEq)]
pub struct ReportStatus {
    pub speed_row: String,
    pub direction_row: String,
    pub centre_row: String,
    pub limits_row: String,
    pub total_row: String,
    pub source_row: String,
    pub log_row: String,
}

/// What the report page shows.
pub struct ReportInput<'a> {
    pub figures: &'a PeriodFigures,
    /// The volume chart's buckets of the period, oldest first.
    pub buckets: &'a [BucketSum],
    /// The length of the buckets.
    pub bucket: Bucket,
    pub settings: &'a Settings,
    pub ctx: &'a SheetContext,
    /// The density in force (kg/m³).
    pub density: Option<f64>,
    /// The belt speed the flow is counted with (mm/s); 0 when there is none.
    pub speed_used_mms: f64,
    pub unit: Unit,
    pub tb: TimeBase,
    pub now: NaiveDateTime,
    pub status: ReportStatus,
}

/// The files of a report page.
pub struct RenderedReport {
    pub png: Vec<u8>,
    pub pdf: Vec<u8>,
}

/// The buckets of the volume chart for a period from `t0` to `t1`: minutes up to two hours,
/// hours up to three days, else days.
pub fn report_bucket(t0: NaiveDateTime, t1: NaiveDateTime) -> Bucket {
    let span = t1 - t0;
    if span <= TimeDelta::hours(2) {
        Bucket::Min
    } else if span <= TimeDelta::days(3) {
        Bucket::Hour
    } else {
        Bucket::Day
    }
}

// ---------------------------------------------------------------- drawing

/// A rectangle of the page in user units.
#[derive(Clone, Copy)]
struct Area {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
}

impl Area {
    /// The rectangle with its lower left corner at (`x`, `y`), in fractions of the page.
    fn of_page(x: f64, y: f64, w: f64, h: f64) -> Area {
        Area {
            x: page_x(x),
            y: page_y(y + h),
            w: w * PAGE_W,
            h: h * PAGE_H,
        }
    }

    fn right(&self) -> f64 {
        self.x + self.w
    }

    fn bottom(&self) -> f64 {
        self.y + self.h
    }
}

fn page_x(fraction: f64) -> f64 {
    fraction * PAGE_W
}

/// `fraction` of the page height, counted from the bottom.
fn page_y(fraction: f64) -> f64 {
    (1.0 - fraction) * PAGE_H
}

/// Where a text stands from its position.
#[derive(Clone, Copy)]
enum Anchor {
    Start,
    Middle,
    End,
}

/// The look of a text; the size in points.
#[derive(Clone, Copy)]
struct Style {
    anchor: Anchor,
    weight: u16,
    pt: f64,
    color: &'static str,
}

fn style(anchor: Anchor, weight: u16, pt: f64, color: &'static str) -> Style {
    Style {
        anchor,
        weight,
        pt,
        color,
    }
}

/// The attributes of a line of `width`.
fn stroke(color: &str, width: f64) -> String {
    format!(r#"fill="none" stroke="{color}" stroke-width="{width}""#)
}

/// The attributes of a dashed limit or mean line.
fn dashed(color: &str) -> String {
    format!(r#"{} stroke-dasharray="5 2.5""#, stroke(color, PT))
}

/// `text` for the content of an element or an attribute, without the control characters XML
/// does not know.
fn escaped(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            c if c.is_control() || matches!(c, '\u{fffe}' | '\u{ffff}') => {}
            c => out.push(c),
        }
    }
    out
}

/// The page while it is drawn.
struct Svg {
    body: String,
    clips: usize,
}

impl Svg {
    fn new() -> Svg {
        Svg {
            body: String::new(),
            clips: 0,
        }
    }

    fn push(&mut self, element: &str) {
        self.body.push_str(element);
        self.body.push('\n');
    }

    /// A rectangle with the drawing attributes `look`.
    fn rect(&mut self, a: Area, look: &str) {
        self.push(&format!(
            r#"<rect x="{:.2}" y="{:.2}" width="{:.2}" height="{:.2}" {look}/>"#,
            a.x, a.y, a.w, a.h
        ));
    }

    /// The panel behind a tile or a block of text.
    fn panel(&mut self, a: Area) {
        self.rect(
            a,
            &format!(r#"fill="{PANEL}" stroke="{LINE}" stroke-width="1""#),
        );
    }

    fn line(&mut self, from: (f64, f64), to: (f64, f64), look: &str) {
        self.push(&format!(
            r#"<line x1="{:.2}" y1="{:.2}" x2="{:.2}" y2="{:.2}" {look}/>"#,
            from.0, from.1, to.0, to.1
        ));
    }

    fn path(&mut self, d: &str, look: &str) {
        if !d.is_empty() {
            self.push(&format!(r#"<path d="{d}" {look}/>"#));
        }
    }

    /// A text element with its baseline at `y`; `extra` attributes, `content` escaped markup.
    fn text_element(&mut self, x: f64, y: f64, s: Style, extra: &str, content: &str) {
        let anchor = match s.anchor {
            Anchor::Start => "start",
            Anchor::Middle => "middle",
            Anchor::End => "end",
        };
        self.push(&format!(
            r#"<text x="{x:.2}" y="{y:.2}" text-anchor="{anchor}" font-weight="{}" font-size="{:.2}" fill="{}" {extra}>{content}</text>"#,
            s.weight,
            s.pt * PT,
            s.color
        ));
    }

    /// `text` with its baseline at `y`.
    fn text(&mut self, x: f64, y: f64, s: Style, text: &str) {
        self.text_element(x, y, s, "", &escaped(text));
    }

    /// `text` with the middle of its capitals at `y`.
    fn text_mid(&mut self, x: f64, y: f64, s: Style, text: &str) {
        self.text(x, y + CAP_HEIGHT / 2.0 * s.pt * PT, s, text);
    }

    /// `text` reading upwards, its middle at (`x`, `y`).
    fn text_up(&mut self, x: f64, y: f64, s: Style, text: &str) {
        let turn = format!(r#"transform="rotate(-90 {x:.2} {y:.2})""#);
        let baseline = y + CAP_HEIGHT / 2.0 * s.pt * PT;
        self.text_element(x, baseline, s, &turn, &escaped(text));
    }

    /// A title in bold and, right after it, what it shows; at fractions of the page.
    fn titled(&mut self, x: f64, y: f64, title: &str, sub: &str) {
        let content = format!(
            r#"{}<tspan dx="12" font-weight="{REGULAR}" font-size="{:.2}" fill="{MUTED}">{}</tspan>"#,
            escaped(title),
            8.0 * PT,
            escaped(sub)
        );
        let s = style(Anchor::Start, BOLD, 10.0, INK);
        self.text_element(page_x(x), page_y(y), s, "", &content);
    }

    /// What `draw` draws, cut off at the edges of `a`.
    fn clipped(&mut self, a: Area, draw: impl FnOnce(&mut Svg)) {
        self.clips += 1;
        let id = self.clips;
        self.push(&format!(r#"<clipPath id="clip{id}">"#));
        self.rect(a, "");
        self.push("</clipPath>");
        self.push(&format!(r#"<g clip-path="url(#clip{id})">"#));
        draw(self);
        self.push("</g>");
    }

    /// The whole page. Spaces in texts count, so the page keeps the wide separators.
    fn finish(self) -> String {
        format!(
            "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"{PAGE_W}\" height=\"{PAGE_H}\" \
             viewBox=\"0 0 {PAGE_W} {PAGE_H}\" font-family=\"{FAMILY}\" xml:space=\"preserve\">\n\
             {}</svg>\n",
            self.body
        )
    }
}

// ---------------------------------------------------------------- axes

/// The smallest of 1, 2 and 5 times a power of ten that is not below `v` (positive).
fn nice(v: f64) -> f64 {
    let k = 10f64.powf(v.log10().floor());
    [1.0, 2.0, 5.0]
        .into_iter()
        .map(|m| m * k)
        .find(|&m| m >= v)
        .unwrap_or(10.0 * k)
}

/// The top of an axis from 0 for values up to `v`: some room above, on a nice value.
fn nice_top(v: f64) -> f64 {
    if v > 0.0 { nice(v * 1.15) } else { 1.0 }
}

/// Values along one side of a chart: `lo` stands at `from`, `hi` at `to`.
#[derive(Clone, Copy)]
struct Scale {
    lo: f64,
    hi: f64,
    from: f64,
    to: f64,
}

impl Scale {
    /// The scale of `lo`..`hi` up the left side of `a`.
    fn up(a: Area, lo: f64, hi: f64) -> Scale {
        Scale {
            lo,
            hi,
            from: a.bottom(),
            to: a.y,
        }
    }

    fn at(&self, v: f64) -> f64 {
        self.from + (v - self.lo) / (self.hi - self.lo) * (self.to - self.from)
    }

    /// The whole steps on the scale, at most `intervals` of them apart.
    fn ticks(&self, intervals: f64) -> Vec<f64> {
        let step = nice((self.hi - self.lo) / intervals);
        // A step at the very end counts, whatever the last bits of the division say.
        let first = (self.lo / step - 1e-9).ceil() as i64;
        let last = (self.hi / step + 1e-9).floor() as i64;
        (first..=last).map(|k| k as f64 * step).collect()
    }
}

/// The time along the bottom of a chart.
#[derive(Clone, Copy)]
struct TimeScale {
    t0: NaiveDateTime,
    t1: NaiveDateTime,
    from: f64,
    to: f64,
}

impl TimeScale {
    /// The scale of `t0`..`t1`, at least a minute, along the bottom of `a`.
    fn along(a: Area, t0: NaiveDateTime, t1: NaiveDateTime) -> TimeScale {
        TimeScale {
            t0,
            t1: if t1 > t0 {
                t1
            } else {
                t0 + TimeDelta::minutes(1)
            },
            from: a.x,
            to: a.right(),
        }
    }

    fn at(&self, t: NaiveDateTime) -> f64 {
        let share = (t - self.t0).as_seconds_f64() / (self.t1 - self.t0).as_seconds_f64();
        self.from + share * (self.to - self.from)
    }
}

/// The ticks of a time axis from `t0` to `t1` and their labels: on whole multiples of the
/// largest step that gives at least three, else of a minute.
pub fn time_ticks(t0: NaiveDateTime, t1: NaiveDateTime) -> Vec<(NaiveDateTime, String)> {
    let seconds = |t: NaiveDateTime| t.and_utc().timestamp();
    // The first whole second not before `t0`.
    let s0 = seconds(t0) + i64::from(t0.and_utc().timestamp_subsec_nanos() > 0);
    let s1 = seconds(t1);
    let multiples = |step: i64| {
        let first = s0.div_euclid(step) + i64::from(s0.rem_euclid(step) > 0);
        first..=s1.div_euclid(step)
    };
    let step = TIME_STEPS_S
        .into_iter()
        .find(|&step| multiples(step).count() >= TIME_TICKS_MIN)
        .unwrap_or(TIME_STEPS_S[TIME_STEPS_S.len() - 1]);
    let format = if t0.date() == t1.date() {
        "%H:%M"
    } else {
        "%m-%d %H:%M"
    };
    multiples(step)
        .filter_map(|k| DateTime::from_timestamp(k * step, 0))
        .map(|t| t.naive_utc())
        .map(|t| (t, t.format(format).to_string()))
        .collect()
}

/// The grid and the labels of a chart over `time` and the values of `y`, about `intervals`
/// steps high.
fn axes(svg: &mut Svg, a: Area, time: TimeScale, y: Scale, intervals: f64) {
    let grid = stroke(GRID, 0.7);
    let label = |anchor| style(anchor, REGULAR, AXIS_PT, MUTED);
    let ticks = time_ticks(time.t0, time.t1);
    // Labels that would touch are left out, every second or third one stays.
    let width = ticks.first().map_or(0, |(_, text)| text.len()) as f64 * DIGIT_WIDTH * AXIS_PT * PT;
    let every = match ticks.as_slice() {
        [first, second, ..] => {
            let apart = time.at(second.0) - time.at(first.0);
            ((width + 8.0) / apart).ceil().max(1.0) as usize
        }
        _ => 1,
    };
    for (i, (t, text)) in ticks.iter().enumerate() {
        let x = time.at(*t);
        svg.line((x, a.y), (x, a.bottom()), &grid);
        if i % every == 0 {
            svg.text_mid(x, a.bottom() + 10.0, label(Anchor::Middle), text);
        }
    }
    for v in y.ticks(intervals) {
        svg.line((a.x, y.at(v)), (a.right(), y.at(v)), &grid);
        svg.text_mid(a.x - 5.0, y.at(v), label(Anchor::End), &fmt_compact(v, 3));
    }
}

/// The frame around a chart, drawn over its data.
fn frame(svg: &mut Svg, a: Area) {
    svg.rect(a, &stroke(LINE, 1.0));
}

/// The path through `points`, broken at values that are not finite.
fn line_path(points: &[(f64, f64)]) -> String {
    let mut d = String::new();
    let mut pen = 'M';
    for &(x, y) in points {
        if y.is_finite() {
            let _ = write!(d, "{pen}{x:.2} {y:.2}");
            pen = 'L';
        } else {
            pen = 'M';
        }
    }
    d
}

/// A line of minute values through `points`, with dots when there are few.
fn minute_line(svg: &mut Svg, points: &[(f64, f64)], color: &str) {
    svg.path(&line_path(points), &stroke(color, PT));
    if points.len() <= MARKERS_MAX {
        for (x, y) in points.iter().filter(|(_, y)| y.is_finite()) {
            svg.push(&format!(
                r#"<circle cx="{x:.2}" cy="{y:.2}" r="1.6" fill="{color}"/>"#
            ));
        }
    }
}

// ---------------------------------------------------------------- charts

/// The names on the volume chart.
struct VolumeNames<'a> {
    /// The unit of the volumes ("m³").
    volume: &'a str,
    /// The bucket ("hour").
    bucket: &'a str,
}

/// The volume chart: a bar per bucket of `step`, `bars` holding their starts and volumes, and
/// the cumulative line on the right axis. Without `has_data` it says so.
fn volume_chart(
    svg: &mut Svg,
    a: Area,
    bars: &[(NaiveDateTime, f64)],
    step: TimeDelta,
    time: TimeScale,
    names: &VolumeNames,
    has_data: bool,
) {
    const INTERVALS: f64 = 10.0;
    let cumulative: Vec<f64> = bars
        .iter()
        .scan(0.0, |sum, (_, v)| {
            *sum += v;
            Some(*sum)
        })
        .collect();
    let highest = bars.iter().map(|(_, v)| *v).fold(0.0, f64::max);
    let y = Scale::up(a, 0.0, nice_top(highest));
    let y_sum = Scale::up(a, 0.0, nice_top(cumulative.last().copied().unwrap_or(0.0)));

    axes(svg, a, time, y, INTERVALS);
    let label = style(Anchor::Start, REGULAR, AXIS_PT, MUTED);
    for v in y_sum.ticks(INTERVALS) {
        svg.text_mid(a.right() + 5.0, y_sum.at(v), label, &fmt_compact(v, 3));
    }

    let width = time.at(time.t0 + step) - time.at(time.t0);
    let bar_fill = format!(r#"fill="{ACCENT}" fill-opacity="0.85""#);
    svg.clipped(a, |svg| {
        for &(start, v) in bars.iter().filter(|(_, v)| *v > 0.0) {
            let top = y.at(v);
            let bar = Area {
                x: time.at(start) + 0.075 * width,
                y: top,
                w: 0.85 * width,
                h: a.bottom() - top,
            };
            svg.rect(bar, &bar_fill);
        }
        let points: Vec<(f64, f64)> = bars
            .iter()
            .zip(&cumulative)
            .map(|((start, _), sum)| (time.at(*start) + 0.5 * width, y_sum.at(*sum)))
            .collect();
        svg.path(&line_path(&points), &stroke(INK, 2.0));
    });
    frame(svg, a);

    let per_bucket = format!("{} per {}", names.volume, names.bucket);
    let small = |anchor| style(anchor, REGULAR, 7.5, MUTED);
    let mid = a.y + a.h / 2.0;
    svg.text_up(a.x - 38.0, mid, small(Anchor::Middle), &per_bucket);
    let sum_name = format!("cumulative {}", names.volume);
    svg.text_up(a.right() + 43.0, mid, small(Anchor::Middle), &sum_name);

    let legend_y = a.y + 13.0;
    let key = |x: f64| Area {
        x,
        y: legend_y - 3.5,
        w: 20.0,
        h: 7.0,
    };
    let text = style(Anchor::Start, REGULAR, 7.5, INK);
    svg.rect(key(a.x + 10.0), &bar_fill);
    svg.text_mid(a.x + 36.0, legend_y, text, &per_bucket);
    svg.line(
        (a.x + 120.0, legend_y),
        (a.x + 140.0, legend_y),
        &stroke(INK, 2.0),
    );
    svg.text_mid(a.x + 146.0, legend_y, text, "cumulative");

    if !has_data {
        let s = style(Anchor::Middle, REGULAR, 11.0, MUTED);
        svg.text_mid(a.x + a.w / 2.0, mid, s, "no data in this period");
    }
}

/// A minute with a load centre: its start, the mean centre and the swing from peak to peak.
type CentreMinute = (NaiveDateTime, f64, f64);

/// The load centre of each minute with its swing as a band, between the limits ±`limit`.
fn centre_chart(svg: &mut Svg, a: Area, minutes: &[CentreMinute], limit: f64, time: TimeScale) {
    let furthest = minutes
        .iter()
        .map(|(_, centre, swing)| centre.abs() + swing / 2.0)
        .fold(0.0, f64::max);
    let reach = (limit * 1.3).max(furthest * 1.15);
    let y = Scale::up(a, -reach, reach);
    axes(svg, a, time, y, 5.0);

    let times: Vec<NaiveDateTime> = minutes.iter().map(|m| m.0).collect();
    // The line `side` half swings off the centre.
    let line = |side: f64| -> Vec<(f64, f64)> {
        let values: Vec<f64> = minutes.iter().map(|m| m.1 + side * m.2 / 2.0).collect();
        let (xs, ys) = gapped(&times, &values, MINUTE_S);
        xs.into_iter()
            .zip(ys)
            .map(|(t, v)| (time.at(t), y.at(v)))
            .collect()
    };
    let (upper, lower) = (line(1.0), line(-1.0));
    svg.clipped(a, |svg| {
        let gap = |p: &(f64, f64)| !p.1.is_finite();
        for (up, down) in upper.split(gap).zip(lower.split(gap)) {
            let outline: Vec<_> = up.iter().chain(down.iter().rev()).copied().collect();
            svg.path(
                &line_path(&outline),
                &format!(r#"fill="{CENTRE}" fill-opacity="0.2""#),
            );
        }
        let across = |v: f64| ((a.x, y.at(v)), (a.right(), y.at(v)));
        let (from, to) = across(0.0);
        svg.line(from, to, &stroke(LINE, PT));
        minute_line(svg, &line(0.0), CENTRE);
        for v in [limit, -limit] {
            let (from, to) = across(v);
            svg.line(from, to, &dashed(BAD));
        }
    });
    frame(svg, a);
}

/// The flow of each minute and, dashed, the mean of the period.
fn flow_chart(
    svg: &mut Svg,
    a: Area,
    minutes: &[(NaiveDateTime, f64)],
    mean: f64,
    time: TimeScale,
) {
    let highest = minutes.iter().map(|(_, v)| *v).fold(mean, f64::max);
    let y = Scale::up(a, 0.0, nice_top(highest));
    axes(svg, a, time, y, 5.0);
    let (times, flows): (Vec<_>, Vec<_>) = minutes.iter().copied().unzip();
    let (xs, ys) = gapped(&times, &flows, MINUTE_S);
    let points: Vec<(f64, f64)> = xs
        .into_iter()
        .zip(ys)
        .map(|(t, v)| (time.at(t), y.at(v)))
        .collect();
    svg.clipped(a, |svg| {
        minute_line(svg, &points, ACCENT);
        svg.line((a.x, y.at(mean)), (a.right(), y.at(mean)), &dashed(MUTED));
    });
    frame(svg, a);
}

// ---------------------------------------------------------------- page

/// A key figure: caption, value, unit, the line below and the colour of the value.
struct Tile<'a> {
    caption: &'a str,
    value: String,
    unit: &'a str,
    sub: &'a str,
    color: &'static str,
}

/// The key figures side by side in `a`.
fn tiles(svg: &mut Svg, a: Area, tiles: &[Tile]) {
    const GAP: f64 = 8.0;
    const PAD: f64 = 10.0;
    /// Values of this many characters or more are set smaller.
    const LONG: usize = 13;
    let pitch = a.w / tiles.len() as f64;
    for (i, tile) in tiles.iter().enumerate() {
        let panel = Area {
            x: a.x + i as f64 * pitch + GAP / 2.0,
            w: pitch - GAP,
            ..a
        };
        let (left, right) = (panel.x + PAD, panel.right() - PAD);
        let height = |share: f64| a.bottom() - share * a.h;
        let pt = if tile.value.chars().count() < LONG {
            15.0
        } else {
            11.0
        };
        svg.panel(panel);
        let caption = style(Anchor::Start, SEMIBOLD, 8.0, MUTED);
        svg.text_mid(left, height(0.80), caption, tile.caption);
        let unit = style(Anchor::End, REGULAR, 7.5, MUTED);
        svg.text_mid(right, height(0.80), unit, tile.unit);
        svg.clipped(panel, |svg| {
            let value = style(Anchor::Start, BOLD, pt, tile.color);
            svg.text_mid(left, height(0.48), value, &tile.value);
            let sub = style(Anchor::Start, REGULAR, 7.0, MUTED);
            svg.text_mid(left, height(0.16), sub, tile.sub);
        });
    }
}

/// A panel of named rows, the values `indent` to the right of the names.
fn block(svg: &mut Svg, a: Area, indent: f64, rows: &[(&str, String)]) {
    const FIRST: f64 = 18.0;
    const PITCH: f64 = 19.5;
    svg.panel(a);
    svg.clipped(a, |svg| {
        for (i, (name, value)) in rows.iter().enumerate() {
            let y = a.y + FIRST + i as f64 * PITCH;
            let x = a.x + 13.0;
            svg.text_mid(x, y, style(Anchor::Start, SEMIBOLD, 8.0, MUTED), name);
            let text = style(Anchor::Start, REGULAR, 8.0, INK);
            svg.text_mid(x + indent, y, text, value);
        }
    });
}

/// The density as the page names it.
fn density_words(density: Option<f64>, unit: Unit) -> String {
    match density {
        Some(_) => format!("density {} {}", dens_text(density, unit), dens_label(unit)),
        None => "no density set (volume only)".to_string(),
    }
}

/// The titles of the page, the period and what the belt and the sensors are set to.
fn header(svg: &mut Svg, input: &ReportInput, density: &str) {
    let f = input.figures;
    let (left, right) = (page_x(0.04), page_x(0.96));
    let title = style(Anchor::Start, BOLD, 20.0, YELLOW);
    let outline = format!(r#"stroke="{INK}" stroke-width="2" paint-order="stroke""#);
    svg.text_element(
        left,
        page_y(0.945) + CAP_HEIGHT / 2.0 * title.pt * PT,
        title,
        &outline,
        &format!(
            r#"MINING SENTRY<tspan dx="13" fill="{INK}" stroke="none">THROUGHPUT REPORT</tspan>"#
        ),
    );
    svg.text_mid(
        right,
        page_y(0.958),
        style(Anchor::End, BOLD, 11.0, INK),
        &format!("{}  ·  {}", f.title, f.label),
    );
    let stamp = |t: NaiveDateTime| t.format("%Y-%m-%d %H:%M").to_string();
    svg.text_mid(
        right,
        page_y(0.930),
        style(Anchor::End, REGULAR, 8.5, MUTED),
        &format!(
            "{}  to  {}      generated {}",
            stamp(f.t0.unwrap_or(f.t1)),
            stamp(f.t1),
            stamp(input.now)
        ),
    );
    let rule = page_y(0.905);
    svg.line((left, rule), (right, rule), &stroke(LINE, PT));

    let s = input.settings;
    let u = input.unit.name();
    let len = |mm: f64| length_text(mm, input.unit, None);
    let speed = speed_text(input.speed_used_mms, input.unit, input.tb);
    let belt = [
        format!("belt height {} {u}", len(s.belt_height_mm)),
        format!("sensor spacing {} {u}", len(s.spacing_mm)),
        format!("{} × VL53L8CX {1}x{1}", input.ctx.n, input.ctx.res),
        format!(
            "belt speed {} {} ({})",
            if speed.is_empty() { "—" } else { &speed },
            speed_label(input.unit, input.tb),
            s.speed_mode.name()
        ),
        density.to_string(),
        format!("wander limit {} {u}", len(s.track_max_mm)),
        format!("wobble limit {} {u}", len(s.track_wobble_mm)),
    ];
    svg.text_mid(
        left,
        page_y(0.884),
        style(Anchor::Start, REGULAR, 8.0, MUTED),
        &belt.join("  ·  "),
    );
}

/// The report page as SVG.
pub fn report_svg(input: &ReportInput) -> String {
    let (f, unit, tb) = (input.figures, input.unit, input.tb);
    let spec = unit.spec();
    let u = unit.name();
    let (vname, vper) = (spec.vol.0, spec.vol.1);
    let t0 = f.t0.unwrap_or(f.t1);
    let len = |mm: f64| length_text(mm, unit, None);
    let flow_u = flow_label(unit, tb);
    let limit_mm = input.settings.track_max_mm;

    let density = density_words(input.density, unit);
    let volume = fmt_sig(f.vol_mm3 / vper, 4);
    let mass = f.mass_kg.map(|kg| mass_kg_text(kg, unit));
    let mean = flow_text(f.mean_flow_mm3s(), unit, tb);
    let peak = flow_text(f.peak_or_mean_mm3s(), unit, tb);
    let on_track = f.wander_minutes == 0 && f.wobble_minutes == 0;

    let mut svg = Svg::new();
    header(&mut svg, input, &density);

    let minutes_sub = format!("{} minutes with data", thousands(f.minutes));
    let tile = |caption, value: &str, unit, sub| Tile {
        caption,
        value: value.to_string(),
        unit,
        sub,
        color: INK,
    };
    tiles(
        &mut svg,
        Area::of_page(0.04, 0.7375, 0.92, 0.12),
        &[
            tile("TOTAL VOLUME", &volume, vname, &minutes_sub),
            tile(
                "TOTAL MASS",
                mass.as_deref().unwrap_or("—"),
                if mass.is_some() { spec.mass.0 } else { "" },
                &density,
            ),
            tile(
                "LIVE TIME",
                &fmt_hms(f.live_s),
                "h:mm:ss",
                "belt speed set, sensor data fresh",
            ),
            tile("MEAN FLOW", &mean, &flow_u, "over the live time"),
            tile("PEAK FLOW", &peak, &flow_u, "best minute"),
            Tile {
                color: if on_track { OK } else { BAD },
                ..tile("BELT TRACKING", &track_summary(f), "", &track_sub(f))
            },
        ],
    );

    let bucket = match input.bucket {
        Bucket::Min => "minute",
        Bucket::Hour => "hour",
        Bucket::Day => "day",
    };
    svg.titled(
        0.04,
        0.690,
        &format!("VOLUME PER {}  ({vname})", bucket.to_uppercase()),
        &format!("bars: {vname} per {bucket}  ·  line: cumulative {vname}, right axis"),
    );
    let bars: Vec<(NaiveDateTime, f64)> = input
        .buckets
        .iter()
        .map(|b| (b.start, b.vol_m3 * 1e9 / vper))
        .collect();
    let step = TimeDelta::seconds(input.bucket.step_seconds());
    let area = Area::of_page(0.075, 0.345, 0.545, 0.31);
    let time = match (bars.first(), bars.last()) {
        (Some(first), Some(last)) => TimeScale::along(area, first.0, last.0 + step),
        _ => TimeScale::along(area, t0, f.t1),
    };
    let names = VolumeNames {
        volume: vname,
        bucket,
    };
    volume_chart(
        &mut svg,
        area,
        &bars,
        step,
        time,
        &names,
        !f.rows.is_empty(),
    );

    svg.titled(
        0.69,
        0.690,
        "LOAD CENTRE",
        &format!("per minute, {u}  ·  band: swing  ·  dashed: limit"),
    );
    let centres: Vec<CentreMinute> = f
        .rows
        .iter()
        .filter_map(|r| {
            let centre = r.centre_mm.filter(|c| c.is_finite())?;
            let swing = r.wander_mm.filter(|w| w.is_finite()).unwrap_or(0.0);
            Some((r.minute, centre / spec.f, swing / spec.f))
        })
        .collect();
    let area = Area::of_page(0.725, 0.530, 0.235, 0.13);
    let time = TimeScale::along(area, t0, f.t1);
    centre_chart(&mut svg, area, &centres, limit_mm / spec.f, time);

    svg.titled(
        0.69,
        0.485,
        "FLOW PER MINUTE",
        &format!("{flow_u}  ·  dashed: mean over the period"),
    );
    let shown_flow = |mm3s: f64| mm3s * tb.seconds() / vper;
    let flows: Vec<(NaiveDateTime, f64)> = f
        .rows
        .iter()
        .filter(|r| r.live_s > 0.0)
        .map(|r| (r.minute, shown_flow(r.vol_m3 * 1e9 / r.live_s)))
        .collect();
    let area = Area::of_page(0.725, 0.330, 0.235, 0.125);
    let time = TimeScale::along(area, t0, f.t1);
    flow_chart(&mut svg, area, &flows, shown_flow(f.mean_flow_mm3s()), time);

    svg.titled(
        0.04,
        0.268,
        "STATUS AT EXPORT",
        "what the app showed when the report was made",
    );
    let st = &input.status;
    block(
        &mut svg,
        Area::of_page(0.04, 0.06, 0.58, 0.193),
        page_x(0.098),
        &[
            ("BELT SPEED", st.speed_row.clone()),
            ("DIRECTION", st.direction_row.clone()),
            ("LOAD CENTRE", st.centre_row.clone()),
            ("LIMITS", st.limits_row.clone()),
            ("TOTAL", st.total_row.clone()),
            ("SOURCE", st.source_row.clone()),
            ("LOG", st.log_row.clone()),
        ],
    );
    svg.titled(0.69, 0.268, "PERIOD", &f.label);
    let live_minutes = (f.live_s / 60.0).round_ties_even() as usize;
    block(
        &mut svg,
        Area::of_page(0.69, 0.06, 0.27, 0.193),
        page_x(0.070),
        &[
            (
                "MINUTES",
                format!(
                    "{} with data  ·  {} live",
                    thousands(f.minutes),
                    thousands(live_minutes)
                ),
            ),
            ("VOLUME", format!("{volume} {vname}")),
            (
                "MASS",
                mass.map_or("no density set".to_string(), |m| {
                    format!("{m} {}", spec.mass.0)
                }),
            ),
            ("FLOW", format!("mean {mean}  ·  peak {peak} {flow_u}")),
            (
                "WANDER",
                format!("{} min beyond {} {u}", f.wander_minutes, len(limit_mm)),
            ),
            (
                "WOBBLE",
                format!(
                    "{} min over {} {u} peak to peak",
                    f.wobble_minutes,
                    len(input.settings.track_wobble_mm)
                ),
            ),
        ],
    );
    svg.text_mid(
        page_x(0.04),
        page_y(0.03),
        style(Anchor::Start, REGULAR, 7.0, MUTED),
        "Mining Sentry  ·  TOF DEV BOARD v4.0  ·  height = belt height − distance  ·  totals from \
         the per-minute volume log plus the running minute; SINCE RESET uses the live total",
    );
    svg.finish()
}

// ---------------------------------------------------------------- files

/// The bundled fonts, and no others: the page must look the same on every PC.
fn fonts() -> Arc<fontdb::Database> {
    static FONTS: OnceLock<Arc<fontdb::Database>> = OnceLock::new();
    FONTS
        .get_or_init(|| {
            let mut db = fontdb::Database::new();
            db.load_font_data(include_bytes!("../assets/fonts/SourceSans3-Regular.ttf").to_vec());
            db.load_font_data(include_bytes!("../assets/fonts/SourceSans3-Semibold.ttf").to_vec());
            db.load_font_data(include_bytes!("../assets/fonts/SourceSans3-Bold.ttf").to_vec());
            Arc::new(db)
        })
        .clone()
}

/// The page `svg` as a PNG of 1754×1240 pixels and as a PDF of one A4 page.
pub fn render_report(svg: &str) -> Result<RenderedReport, String> {
    let options = Options {
        fontdb: fonts(),
        ..Options::default()
    };
    let tree = Tree::from_str(svg, &options).map_err(|e| e.to_string())?;

    let mut pixmap = Pixmap::new(PNG_W, PNG_H).ok_or("no memory for the picture")?;
    pixmap.fill(Color::WHITE);
    let scale = PNG_W as f32 / PAGE_W as f32;
    resvg::render(
        &tree,
        Transform::from_scale(scale, scale),
        &mut pixmap.as_mut(),
    );
    let png = pixmap.encode_png().map_err(|e| e.to_string())?;

    let pdf = svg2pdf::to_pdf(
        &tree,
        svg2pdf::ConversionOptions::default(),
        svg2pdf::PageOptions { dpi: DPI },
    )
    .map_err(|e| e.to_string())?;
    Ok(RenderedReport { png, pdf })
}
