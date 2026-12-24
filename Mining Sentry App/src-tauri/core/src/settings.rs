//! The settings record, the rules that check each value read from the settings file, and the
//! file's layout.
//!
//! A value that fails its check leaves that setting as it was; keys the record does not know are
//! skipped. The checks follow the viewer key by key, including its loose ones: `range_auto` and
//! `tare_on` take any value and read it as true or false the way Python does (so the text
//! "false" reads as true), and a `range` whose upper end is bad still takes its lower end.

use chrono::{NaiveDateTime, NaiveTime, Timelike};
use serde_json::{Map, Value};

use crate::filter::{FILL_AROUND_MAX, FillMode};
use crate::units::{TimeBase, Unit};

/// Version of the settings file's layout. Files without a version, or with a lower one, come from
/// the first version of the app and have its default theme and palette replaced when read.
pub const SETTINGS_VERSION: u32 = 2;

/// Default distance from the sensors to the empty belt (mm).
const BELT_HEIGHT_MM: f64 = 800.0;
/// Default distance between two sensors across the belt (mm).
const SENSOR_SPACING_MM: f64 = 300.0;
/// Default length of a tare test (s).
const TARE_SECONDS: f64 = 5.0;
/// Default number of frames averaged in the AVG view of the raw data.
const AVG_SAMPLES: u32 = 20;
/// Most frames the AVG view averages.
const AVG_MAX: u32 = 1000;
/// Default fill square: this many zones each side.
const FILL_AROUND: u32 = 1;
/// Fastest belt speed that can be set (mm/s).
const SPEED_MAX_MMS: f64 = 50000.0;
/// Densest material that can be set (kg/m³).
const DENSITY_MAX_KGM3: f64 = 30000.0;
/// Default largest offset of the load centre before BELT WANDER (mm).
const TRACK_MAX_MM: f64 = 50.0;
/// Default largest swing of the load centre before WOBBLE (mm).
const TRACK_WOBBLE_MM: f64 = 30.0;
/// The MAX HEIGHT filter starts at this share of the belt height.
const MAX_HEIGHT_FRAC: f64 = 0.85;
/// Default number of days the per-second volume rows are kept.
const RETENTION_DAYS: u32 = 30;
/// Most days the per-second volume rows can be kept.
const RETENTION_MAX_DAYS: f64 = 365.0;
/// Longest site name (characters).
const SITE_NAME_MAX: usize = 64;
/// Layout of `total_since` and `daily_reset_since` in the settings file.
const WALL_TIME_FORMAT: &str = "%Y-%m-%dT%H:%M:%S";

/// Where the belt speed comes from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum SpeedMode {
    /// The speed typed in the BELT SPEED box.
    Manual,
    /// The board's BELT SPEED line.
    Board,
    /// Measured from the shift of the load between frames.
    Sensors,
}

impl SpeedMode {
    /// The mode stored as "manual", "board" or "sensors"; anything else (the old "auto"
    /// included) is not a mode.
    pub fn parse(key: &str) -> Option<SpeedMode> {
        [SpeedMode::Manual, SpeedMode::Board, SpeedMode::Sensors]
            .into_iter()
            .find(|m| m.key() == key)
    }

    /// The name in the settings file.
    pub fn key(self) -> &'static str {
        match self {
            SpeedMode::Manual => "manual",
            SpeedMode::Board => "board",
            SpeedMode::Sensors => "sensors",
        }
    }

    /// The label on the speed source button.
    pub fn name(self) -> &'static str {
        match self {
            SpeedMode::Manual => "MANUAL",
            SpeedMode::Board => "BOARD",
            SpeedMode::Sensors => "SENSORS",
        }
    }

    /// The mode the speed source button switches to.
    pub fn next(self) -> SpeedMode {
        match self {
            SpeedMode::Manual => SpeedMode::Board,
            SpeedMode::Board => SpeedMode::Sensors,
            SpeedMode::Sensors => SpeedMode::Manual,
        }
    }
}

/// Colour scale of the height views; `Auto` follows the theme.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Palette {
    Thermal,
    Classic,
    Blue,
    Auto,
}

impl Palette {
    /// The palette stored as "THERMAL", "CLASSIC", "BLUE" or "AUTO".
    pub fn parse(name: &str) -> Option<Palette> {
        [
            Palette::Thermal,
            Palette::Classic,
            Palette::Blue,
            Palette::Auto,
        ]
        .into_iter()
        .find(|p| p.name() == name)
    }

    /// The name in the settings file and on the palette button.
    pub fn name(self) -> &'static str {
        match self {
            Palette::Thermal => "THERMAL",
            Palette::Classic => "CLASSIC",
            Palette::Blue => "BLUE",
            Palette::Auto => "AUTO",
        }
    }

    /// The palette the palette button switches to.
    pub fn next(self) -> Palette {
        match self {
            Palette::Thermal => Palette::Classic,
            Palette::Classic => Palette::Blue,
            Palette::Blue => Palette::Auto,
            Palette::Auto => Palette::Thermal,
        }
    }

    /// The palette to draw with on a dark or light theme: `Auto` is thermal on dark and blue on
    /// light, the others are themselves.
    pub fn resolve(self, dark: bool) -> Palette {
        match self {
            Palette::Auto if dark => Palette::Thermal,
            Palette::Auto => Palette::Blue,
            other => other,
        }
    }
}

/// What the raw data panel shows: the last frame or the mean of the last frames.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum RawView {
    Raw,
    Avg,
}

impl RawView {
    /// The view stored as "raw" or "avg".
    pub fn parse(name: &str) -> Option<RawView> {
        [RawView::Raw, RawView::Avg]
            .into_iter()
            .find(|v| v.name() == name)
    }

    /// The name in the settings file.
    pub fn name(self) -> &'static str {
        match self {
            RawView::Raw => "raw",
            RawView::Avg => "avg",
        }
    }
}

/// Colour theme of the window; `System` follows the Windows setting.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Theme {
    Dark,
    Light,
    System,
}

impl Theme {
    /// The theme stored as "dark", "light" or "system".
    pub fn parse(name: &str) -> Option<Theme> {
        [Theme::Dark, Theme::Light, Theme::System]
            .into_iter()
            .find(|t| t.name() == name)
    }

    /// The name in the settings file.
    pub fn name(self) -> &'static str {
        match self {
            Theme::Dark => "dark",
            Theme::Light => "light",
            Theme::System => "system",
        }
    }
}

/// How the length of a tare test is counted.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum DurationMode {
    Seconds,
    Frames,
}

impl DurationMode {
    /// The mode stored as "s" or "f".
    pub fn parse(name: &str) -> Option<DurationMode> {
        [DurationMode::Seconds, DurationMode::Frames]
            .into_iter()
            .find(|m| m.name() == name)
    }

    /// The name in the settings file.
    pub fn name(self) -> &'static str {
        match self {
            DurationMode::Seconds => "s",
            DurationMode::Frames => "f",
        }
    }
}

/// Everything the settings file keeps.
#[derive(Debug, Clone, PartialEq)]
pub struct Settings {
    pub units: Unit,
    pub palette: Palette,
    /// Lower end of the colour range (mm).
    pub range_lo_mm: f64,
    /// Upper end of the colour range (mm); `None` is the belt height.
    pub range_hi_mm: Option<f64>,
    /// The colour range follows the load.
    pub range_auto: bool,
    /// Heights are measured from the tare instead of the flat belt.
    pub tare_on: bool,
    pub raw_view: RawView,
    /// Frames averaged in the AVG view, 1..1000.
    pub avg_samples: u32,
    pub fill_mode: FillMode,
    /// Fill square: this many zones each side, 1..7.
    pub fill_around: u32,
    /// Length of a tare test, in seconds or frames as `tare_duration_mode` says.
    pub tare_duration: f64,
    pub tare_duration_mode: DurationMode,
    pub belt_height_mm: f64,
    pub spacing_mm: f64,
    /// Typed belt speed (mm/s); 0 is not set.
    pub speed_mms: f64,
    pub speed_mode: SpeedMode,
    pub time_base: TimeBase,
    /// Material density (kg/m³); `None` shows no mass figures.
    pub density_kgm3: Option<f64>,
    pub track_max_mm: f64,
    pub track_wobble_mm: f64,
    /// Load centre that counts as on track (mm).
    pub track_ref_mm: f64,
    /// The tare matrices as the settings file holds them (see [`crate::tare::Tare::to_json`]).
    pub tare: Value,
    pub theme: Theme,
    /// Days the per-second volume rows are kept, 1..365.
    pub retention_days: u32,
    /// Name of the site, 64 characters at most; empty is not set.
    pub site_name: String,
    /// Local time the counted total started from; `None` when it is not known.
    pub total_since: Option<NaiveDateTime>,
    /// Local time of day (hour, minute) at which the total starts again; `None` is never.
    pub daily_reset: Option<(u8, u8)>,
    /// Local time `daily_reset` was last changed at: no reset is due for a time before it.
    /// `None` when it is not known, as in files from before the key.
    pub daily_reset_since: Option<NaiveDateTime>,
    /// Version of the file's layout, [`SETTINGS_VERSION`] once read.
    pub settings_version: u32,
}

impl Default for Settings {
    fn default() -> Settings {
        Settings {
            units: Unit::Mm,
            palette: Palette::Auto,
            range_lo_mm: 0.0,
            range_hi_mm: None,
            range_auto: false,
            tare_on: true,
            raw_view: RawView::Raw,
            avg_samples: AVG_SAMPLES,
            fill_mode: FillMode::Hold,
            fill_around: FILL_AROUND,
            tare_duration: TARE_SECONDS,
            tare_duration_mode: DurationMode::Seconds,
            belt_height_mm: BELT_HEIGHT_MM,
            spacing_mm: SENSOR_SPACING_MM,
            speed_mms: 0.0,
            speed_mode: SpeedMode::Manual,
            time_base: TimeBase::Hour,
            density_kgm3: None,
            track_max_mm: TRACK_MAX_MM,
            track_wobble_mm: TRACK_WOBBLE_MM,
            track_ref_mm: 0.0,
            tare: Value::Object(Map::new()),
            theme: Theme::System,
            retention_days: RETENTION_DAYS,
            site_name: String::new(),
            total_since: None,
            daily_reset: None,
            daily_reset_since: None,
            settings_version: SETTINGS_VERSION,
        }
    }
}

impl Settings {
    /// The settings read from the file's contents; `None` (no file) and a file that is not an
    /// object give the defaults. In a file older than [`SETTINGS_VERSION`] the first version's
    /// defaults, theme "dark" and palette "THERMAL", become the present ones.
    pub fn from_json(file: Option<&Value>) -> Settings {
        let mut settings = Settings::default();
        if let Some(file) = file {
            settings.apply_patch(file);
            let current = file
                .get("settings_version")
                .and_then(Value::as_f64)
                .is_some_and(|v| v >= f64::from(SETTINGS_VERSION));
            if !current {
                if settings.theme == Theme::Dark {
                    settings.theme = Theme::System;
                }
                if settings.palette == Palette::Thermal {
                    settings.palette = Palette::Auto;
                }
            }
        }
        settings
    }

    /// The settings file's contents, keys in the viewer's order, then `theme`,
    /// `retention_days`, `site_name`, `total_since`, `daily_reset`, `daily_reset_since`
    /// and `settings_version`.
    pub fn to_json(&self) -> Value {
        let mut m = Map::new();
        m.insert("units".into(), self.units.name().into());
        m.insert("palette".into(), self.palette.name().into());
        m.insert(
            "range".into(),
            Value::Array(vec![self.range_lo_mm.into(), self.range_hi_mm.into()]),
        );
        m.insert("range_auto".into(), self.range_auto.into());
        m.insert("tare_on".into(), self.tare_on.into());
        m.insert("raw_view".into(), self.raw_view.name().into());
        m.insert("avg_samples".into(), self.avg_samples.into());
        m.insert(
            "fill_mode".into(),
            self.fill_mode.name().to_ascii_lowercase().into(),
        );
        m.insert("fill_around".into(), self.fill_around.into());
        m.insert(
            "tare_duration".into(),
            Value::Array(vec![
                self.tare_duration.into(),
                self.tare_duration_mode.name().into(),
            ]),
        );
        m.insert("belt_height".into(), self.belt_height_mm.into());
        m.insert("spacing".into(), self.spacing_mm.into());
        m.insert("speed".into(), self.speed_mms.into());
        m.insert("speed_mode".into(), self.speed_mode.key().into());
        m.insert("time_base".into(), self.time_base.name().into());
        m.insert("density".into(), self.density_kgm3.into());
        m.insert("track_max".into(), self.track_max_mm.into());
        m.insert("track_wobble".into(), self.track_wobble_mm.into());
        m.insert("track_ref".into(), self.track_ref_mm.into());
        m.insert("tare".into(), self.tare.clone());
        m.insert("theme".into(), self.theme.name().into());
        m.insert("retention_days".into(), self.retention_days.into());
        m.insert("site_name".into(), self.site_name.as_str().into());
        m.insert(
            "total_since".into(),
            self.total_since.map(wall_time_text).into(),
        );
        m.insert(
            "daily_reset".into(),
            self.daily_reset.map(daily_reset_text).into(),
        );
        m.insert(
            "daily_reset_since".into(),
            self.daily_reset_since.map(wall_time_text).into(),
        );
        m.insert("settings_version".into(), self.settings_version.into());
        Value::Object(m)
    }

    /// Applies every key of `patch` with the same checks as [`Settings::from_json`] and returns,
    /// in the patch's order, the keys whose value was not taken in full, unknown keys included.
    /// A bad `density` clears the density, and a `range` whose upper end is bad still takes its
    /// lower end, as in the viewer.
    pub fn apply_patch(&mut self, patch: &Value) -> Vec<String> {
        let Some(patch) = patch.as_object() else {
            return Vec::new();
        };
        let mut rejected = Vec::new();
        for (key, v) in patch {
            if !self.apply(key, v) {
                rejected.push(key.clone());
            }
        }
        rejected
    }

    /// Applies one key; false when its value was not taken in full.
    fn apply(&mut self, key: &str, v: &Value) -> bool {
        let text = v.as_str();
        match key {
            "units" => set(&mut self.units, text.and_then(Unit::parse)),
            "palette" => set(&mut self.palette, text.and_then(Palette::parse)),
            "range" => self.apply_range(v),
            "range_auto" => {
                self.range_auto = truthy(v);
                true
            }
            "tare_on" => {
                self.tare_on = truthy(v);
                true
            }
            "raw_view" => set(&mut self.raw_view, text.and_then(RawView::parse)),
            "avg_samples" => set(
                &mut self.avg_samples,
                py_int(v).map(|n| clamp_count(n, AVG_MAX)),
            ),
            "fill_mode" => set(&mut self.fill_mode, text.and_then(fill_mode)),
            "fill_around" => set(
                &mut self.fill_around,
                py_int(v).map(|n| clamp_count(n, FILL_AROUND_MAX)),
            ),
            "tare_duration" => {
                let parsed = pair(v).and_then(|(dur, mode)| {
                    let mode = mode.as_str().and_then(DurationMode::parse)?;
                    let dur = py_float(&dur).filter(|d| *d > 0.0)?;
                    Some((dur, mode))
                });
                match parsed {
                    Some((dur, mode)) => {
                        self.tare_duration = dur;
                        self.tare_duration_mode = mode;
                        true
                    }
                    None => false,
                }
            }
            "belt_height" => set(&mut self.belt_height_mm, num(v, 50.0, 10000.0)),
            "spacing" => set(&mut self.spacing_mm, num(v, 0.0, 10000.0)),
            "speed" => set(&mut self.speed_mms, num(v, 0.0, SPEED_MAX_MMS)),
            "speed_mode" => set(&mut self.speed_mode, text.and_then(SpeedMode::parse)),
            "time_base" => set(&mut self.time_base, text.and_then(time_base)),
            "density" => {
                if v.is_null() {
                    self.density_kgm3 = None;
                    return true;
                }
                self.density_kgm3 = num(v, 1e-6, DENSITY_MAX_KGM3);
                self.density_kgm3.is_some()
            }
            "track_max" => set(&mut self.track_max_mm, num(v, 1.0, 5000.0)),
            "track_wobble" => set(&mut self.track_wobble_mm, num(v, 1.0, 5000.0)),
            "track_ref" => set(&mut self.track_ref_mm, num(v, -5000.0, 5000.0)),
            "tare" => set(&mut self.tare, v.is_object().then(|| v.clone())),
            "theme" => set(&mut self.theme, text.and_then(Theme::parse)),
            "retention_days" => set(
                &mut self.retention_days,
                num(v, 1.0, RETENTION_MAX_DAYS)
                    .filter(|d| d.fract() == 0.0)
                    .map(|d| d as u32),
            ),
            "site_name" => set(&mut self.site_name, text.map(site_name)),
            "total_since" => set(&mut self.total_since, or_null(v, wall_time)),
            "daily_reset" => set(&mut self.daily_reset, or_null(v, daily_reset)),
            "daily_reset_since" => set(&mut self.daily_reset_since, or_null(v, wall_time)),
            _ => false,
        }
    }

    /// `range` as `[lo, hi]`: lo is raised to 0 at least, hi `null` is the belt height and is
    /// otherwise raised to lo + 1 at least. A bad lo changes nothing; a bad hi keeps the new lo.
    fn apply_range(&mut self, v: &Value) -> bool {
        let Some((lo, hi)) = pair(v) else {
            return false;
        };
        let Some(lo) = py_float(&lo) else {
            return false;
        };
        self.range_lo_mm = if lo > 0.0 { lo } else { 0.0 };
        if hi.is_null() {
            self.range_hi_mm = None;
            return true;
        }
        let Some(hi) = py_float(&hi) else {
            return false;
        };
        let least = self.range_lo_mm + 1.0;
        self.range_hi_mm = Some(if least > hi { least } else { hi });
        true
    }
}

/// The MAX HEIGHT filter's starting value for belt height `h_mm`: 85 % of it, rounded to 10 mm
/// (a half rounds to the even ten, as in the viewer).
pub fn max_height_default(h_mm: f64) -> f64 {
    (MAX_HEIGHT_FRAC * h_mm / 10.0).round_ties_even() * 10.0
}

/// A number of the settings file within `lo..=hi`, else `None`. True and false are not numbers.
pub fn num(v: &Value, lo: f64, hi: f64) -> Option<f64> {
    v.as_f64()
        .filter(|x| x.is_finite() && (lo..=hi).contains(x))
}

/// Stores `value` when there is one; false when there is none.
fn set<T>(slot: &mut T, value: Option<T>) -> bool {
    match value {
        Some(value) => {
            *slot = value;
            true
        }
        None => false,
    }
}

/// A value that may be cleared: `null` is `Some(None)`, a text `parse` takes is
/// `Some(Some(value))` and anything else is `None`.
fn or_null<T>(v: &Value, parse: fn(&str) -> Option<T>) -> Option<Option<T>> {
    if v.is_null() {
        return Some(None);
    }
    v.as_str().and_then(parse).map(Some)
}

/// A site name without blanks around it, cut to [`SITE_NAME_MAX`] characters.
fn site_name(text: &str) -> String {
    let cut: String = text.trim().chars().take(SITE_NAME_MAX).collect();
    cut.trim_end().to_string()
}

/// The time stored as "YYYY-MM-DDTHH:MM:SS", every part at its full width.
fn wall_time(text: &str) -> Option<NaiveDateTime> {
    NaiveDateTime::parse_from_str(text, WALL_TIME_FORMAT)
        .ok()
        .filter(|t| wall_time_text(*t) == text)
}

/// The text a wall time is stored as.
fn wall_time_text(t: NaiveDateTime) -> String {
    t.format(WALL_TIME_FORMAT).to_string()
}

/// The hour and minute stored as "HH:MM", both of two digits.
fn daily_reset(text: &str) -> Option<(u8, u8)> {
    let t = NaiveTime::parse_from_str(text, "%H:%M").ok()?;
    let at = (t.hour() as u8, t.minute() as u8);
    (daily_reset_text(at) == text).then_some(at)
}

/// The text `daily_reset` is stored as.
fn daily_reset_text((hour, minute): (u8, u8)) -> String {
    format!("{hour:02}:{minute:02}")
}

/// The fill mode stored in lower case ("hold", "avg", "zero").
fn fill_mode(key: &str) -> Option<FillMode> {
    FillMode::parse(key).filter(|m| m.name().to_ascii_lowercase() == key)
}

/// The time base stored as "min" or "h".
fn time_base(key: &str) -> Option<TimeBase> {
    [TimeBase::Min, TimeBase::Hour]
        .into_iter()
        .find(|t| t.name() == key)
}

/// A whole number clamped into 1..=max.
fn clamp_count(n: f64, max: u32) -> u32 {
    n.clamp(1.0, max as f64) as u32
}

/// Python truthiness: null, false, 0, "" and empty lists and objects are false.
fn truthy(v: &Value) -> bool {
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().is_some_and(|x| x != 0.0),
        Value::String(s) => !s.is_empty(),
        Value::Array(a) => !a.is_empty(),
        Value::Object(o) => !o.is_empty(),
    }
}

/// The two parts of a value unpacked into two names, as Python does: a list of two items, a
/// text of two characters or an object of two keys.
fn pair(v: &Value) -> Option<(Value, Value)> {
    let two: Vec<Value> = match v {
        Value::Array(a) => a.clone(),
        Value::String(s) => s.chars().map(|c| Value::String(c.to_string())).collect(),
        Value::Object(o) => o.keys().map(|k| Value::String(k.clone())).collect(),
        _ => return None,
    };
    let [a, b] = <[Value; 2]>::try_from(two).ok()?;
    Some((a, b))
}

/// Python `float()` of a value: a number, true or false (1 or 0), or a text holding a decimal
/// number. Results that are not finite are refused, since the file could not store them.
fn py_float(v: &Value) -> Option<f64> {
    let x = match v {
        Value::Number(n) => n.as_f64()?,
        Value::Bool(b) => f64::from(u8::from(*b)),
        Value::String(s) => without_underscores(s.trim())?.parse::<f64>().ok()?,
        _ => return None,
    };
    x.is_finite().then_some(x)
}

/// Python `int()` of a value: a number cut to its whole part, true or false (1 or 0), or a
/// text holding a whole number.
fn py_int(v: &Value) -> Option<f64> {
    match v {
        Value::Number(n) => n.as_f64().filter(|x| x.is_finite()).map(f64::trunc),
        Value::Bool(b) => Some(f64::from(u8::from(*b))),
        Value::String(s) => {
            let t = without_underscores(s.trim())?;
            let digits = t.strip_prefix(['+', '-']).unwrap_or(&t);
            if digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) {
                return None;
            }
            t.parse::<f64>().ok()
        }
        _ => None,
    }
}

/// A number text with Python's digit-grouping underscores removed; `None` when an underscore
/// does not stand between two digits.
fn without_underscores(s: &str) -> Option<String> {
    let b = s.as_bytes();
    for (i, &c) in b.iter().enumerate() {
        if c == b'_' {
            let before = i > 0 && b[i - 1].is_ascii_digit();
            let after = b.get(i + 1).is_some_and(u8::is_ascii_digit);
            if !(before && after) {
                return None;
            }
        }
    }
    Some(s.replace('_', ""))
}
