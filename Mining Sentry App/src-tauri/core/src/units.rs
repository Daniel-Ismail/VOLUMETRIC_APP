//! Display units and the number formats of the screen.
//!
//! Everything is measured in mm, mm² and mm³; only what is shown or typed changes with the
//! display unit. The texts here match the viewer digit for digit.

/// A display unit of length.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Unit {
    Mm,
    Cm,
    M,
    In,
    Ft,
}

/// What a display unit means for every quantity on the screen.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct UnitSpec {
    /// mm per unit.
    pub f: f64,
    /// Decimals of a length.
    pub dec: u8,
    /// Area: name, mm² per unit, decimals.
    pub area: (&'static str, f64, u8),
    /// Volume: name, mm³ per unit, decimals.
    pub vol: (&'static str, f64, u8),
    /// Material density: name, kg/m³ per unit.
    pub dens: (&'static str, f64),
    /// Mass: name, kg per unit.
    pub mass: (&'static str, f64),
}

const METRIC_DENS: (&str, f64) = ("t/m³", 1000.0);
const METRIC_MASS: (&str, f64) = ("t", 1000.0);
const IMPERIAL_DENS: (&str, f64) = ("lb/ft³", 16.01846337);
const IMPERIAL_MASS: (&str, f64) = ("ton", 907.18474); // short ton

static MM: UnitSpec = UnitSpec {
    f: 1.0,
    dec: 0,
    area: ("cm²", 1e2, 0),
    vol: ("L", 1e6, 2),
    dens: METRIC_DENS,
    mass: METRIC_MASS,
};
static CM: UnitSpec = UnitSpec {
    f: 10.0,
    dec: 1,
    area: ("cm²", 1e2, 0),
    vol: ("L", 1e6, 2),
    dens: METRIC_DENS,
    mass: METRIC_MASS,
};
static M: UnitSpec = UnitSpec {
    f: 1000.0,
    dec: 3,
    area: ("m²", 1e6, 4),
    vol: ("m³", 1e9, 4),
    dens: METRIC_DENS,
    mass: METRIC_MASS,
};
static IN: UnitSpec = UnitSpec {
    f: 25.4,
    dec: 2,
    area: ("in²", 645.16, 1),
    vol: ("in³", 16387.064, 0),
    dens: IMPERIAL_DENS,
    mass: IMPERIAL_MASS,
};
static FT: UnitSpec = UnitSpec {
    f: 304.8,
    dec: 3,
    area: ("ft²", 92903.04, 3),
    vol: ("ft³", 28316846.592, 3),
    dens: IMPERIAL_DENS,
    mass: IMPERIAL_MASS,
};

impl Unit {
    /// The units in the order the unit button cycles through them.
    pub const ORDER: [Unit; 5] = [Unit::Mm, Unit::Cm, Unit::M, Unit::In, Unit::Ft];

    /// The unit with this name ("mm", "cm", "m", "in", "ft"), as the settings file stores it.
    pub fn parse(name: &str) -> Option<Unit> {
        Unit::ORDER.into_iter().find(|u| u.name() == name)
    }

    pub fn name(self) -> &'static str {
        match self {
            Unit::Mm => "mm",
            Unit::Cm => "cm",
            Unit::M => "m",
            Unit::In => "in",
            Unit::Ft => "ft",
        }
    }

    pub fn spec(self) -> &'static UnitSpec {
        match self {
            Unit::Mm => &MM,
            Unit::Cm => &CM,
            Unit::M => &M,
            Unit::In => &IN,
            Unit::Ft => &FT,
        }
    }
}

/// Time base of speeds and flows.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum TimeBase {
    Min,
    Hour,
}

impl TimeBase {
    /// Seconds per time base.
    pub fn seconds(self) -> f64 {
        match self {
            TimeBase::Min => 60.0,
            TimeBase::Hour => 3600.0,
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            TimeBase::Min => "min",
            TimeBase::Hour => "h",
        }
    }
}

/// `x` with `dec` decimals, rounded half to even on the exact binary value, optionally with
/// thousands separators; non-finite values read "inf", "-inf" and "nan".
fn fixed(x: f64, dec: usize, separators: bool) -> String {
    if x.is_nan() {
        return "nan".into();
    }
    if x.is_infinite() {
        return if x > 0.0 { "inf".into() } else { "-inf".into() };
    }
    let s = format!("{x:.dec$}");
    if !separators {
        return s;
    }
    let (sign, digits) = match s.strip_prefix('-') {
        Some(rest) => ("-", rest),
        None => ("", s.as_str()),
    };
    let (int, frac) = match digits.find('.') {
        Some(i) => digits.split_at(i),
        None => (digits, ""),
    };
    let mut out = String::with_capacity(s.len() + int.len() / 3);
    out.push_str(sign);
    for (i, c) in int.chars().enumerate() {
        if i > 0 && (int.len() - i) % 3 == 0 {
            out.push(',');
        }
        out.push(c);
    }
    out.push_str(frac);
    out
}

/// Trailing zeros of the decimals and a bare decimal point dropped.
fn strip_zeros(s: String) -> String {
    if s.contains('.') {
        s.trim_end_matches('0').trim_end_matches('.').to_string()
    } else {
        s
    }
}

/// Decimal exponent of |x| (x finite and not zero).
fn exponent(x: f64) -> i64 {
    x.abs().log10().floor() as i64
}

/// Number for the screen: `sig` significant digits, thousands separators, never an exponent;
/// "—" when not finite.
pub fn fmt_sig(x: f64, sig: usize) -> String {
    if !x.is_finite() {
        return "—".into();
    }
    if x == 0.0 {
        return "0".into();
    }
    let dec = (sig as i64 - 1 - exponent(x)).max(0) as usize;
    strip_zeros(fixed(x, dec, true))
}

/// Number for a text box: up to `sig` significant digits, the integer part never rounded, no
/// separators and no exponent, so what is shown can be typed back unchanged; "" when not finite.
pub fn fmt_plain(x: f64, sig: usize) -> String {
    if !x.is_finite() {
        return String::new();
    }
    if x == 0.0 {
        return "0".into();
    }
    let dec = (sig as i64 - 1 - exponent(x).max(0)).max(0) as usize;
    strip_zeros(fixed(x, dec, false))
}

/// [`fmt_sig`], but large numbers take a k or M suffix so they fit a key-figure tile
/// ("936k", "1.66M", "250M").
pub fn fmt_compact(x: f64, sig: usize) -> String {
    if x.is_finite() && x.abs() >= 999_999.5 {
        return fmt_sig(x / 1e6, 3) + "M";
    }
    if x.is_finite() && x.abs() >= 99_999.5 {
        return fixed(x / 1e3, 0, true) + "k";
    }
    fmt_sig(x, sig)
}

/// Where the belt speed comes from, as given on the command line.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum SpeedArg {
    /// A typed speed in mm/s.
    Manual(f64),
    /// The board's BELT SPEED line.
    Board,
    /// Measured from the movement of the material.
    Sensors,
}

/// Whitespace as Python's `str.isspace` sees it (it also counts the ASCII separators 0x1C..0x1F).
fn is_space(c: char) -> bool {
    c.is_whitespace() || ('\u{1c}'..='\u{1f}').contains(&c)
}

/// "120 m/min" -> (120.0, Unit::M, TimeBase::Min): a number with an optional decimal point
/// (at least one digit after it), a unit, a slash and a time base, spaces allowed between them.
fn split_speed(text: &str) -> Option<(f64, Unit, TimeBase)> {
    let s = text.trim_matches(is_space);
    let int_len = s.bytes().take_while(u8::is_ascii_digit).count();
    let mut end = int_len;
    if s[end..].starts_with('.') {
        let frac_len = s[end + 1..].bytes().take_while(u8::is_ascii_digit).count();
        if frac_len > 0 {
            end += 1 + frac_len;
        }
    }
    if end == 0 {
        return None;
    }
    let value: f64 = s[..end].parse().ok()?;
    let (unit_text, tb_text) = s[end..].split_once('/')?;
    let unit_text = unit_text.trim_matches(is_space);
    let tb_text = tb_text.trim_matches(is_space);
    let unit = Unit::ORDER
        .into_iter()
        .find(|u| u.name().eq_ignore_ascii_case(unit_text))?;
    let tb = [TimeBase::Min, TimeBase::Hour]
        .into_iter()
        .find(|t| t.name().eq_ignore_ascii_case(tb_text))?;
    Some((value, unit, tb))
}

/// Command-line belt speed such as "120 m/min" or "400 ft/min" -> mm/s; "board" or "sensors"
/// selects that source.
pub fn parse_speed_arg(text: &str) -> Result<SpeedArg, String> {
    match text.trim_matches(is_space).to_lowercase().as_str() {
        "board" => return Ok(SpeedArg::Board),
        "sensors" => return Ok(SpeedArg::Sensors),
        _ => {}
    }
    match split_speed(text) {
        Some((value, unit, tb)) => Ok(SpeedArg::Manual(value * unit.spec().f / tb.seconds())),
        None => Err(format!(
            "belt speed must look like \"120 m/min\" or \"400 ft/min\", or be \"board\" or \"sensors\", not {text:?}"
        )),
    }
}

/// A belt speed as the BELT SPEED box shows it: display unit per time base, "" when not set.
pub fn speed_text(mm_s: f64, unit: Unit, tb: TimeBase) -> String {
    if mm_s > 0.0 {
        fmt_plain(mm_s * tb.seconds() / unit.spec().f, 5)
    } else {
        String::new()
    }
}

/// mm³/s -> volume per time base in the unit's volume ("1,974", "936k").
pub fn flow_text(mm3_s: f64, unit: Unit, tb: TimeBase) -> String {
    fmt_compact(mm3_s * tb.seconds() / unit.spec().vol.1, 4)
}

/// A density is set when it is finite and positive; without one there are no mass figures.
fn has_density(density_kgm3: f64) -> bool {
    density_kgm3.is_finite() && density_kgm3 > 0.0
}

/// mm³/s -> mass per time base in the unit's mass (t or short ton); "" without a density.
pub fn mass_rate_text(mm3_s: f64, density_kgm3: f64, unit: Unit, tb: TimeBase) -> String {
    if !has_density(density_kgm3) {
        return String::new();
    }
    fmt_sig(
        mm3_s * 1e-9 * density_kgm3 * tb.seconds() / unit.spec().mass.1,
        4,
    )
}

/// mm³ -> mass in the unit's mass (t or short ton); "" without a density.
pub fn mass_text(mm3: f64, density_kgm3: f64, unit: Unit) -> String {
    if !has_density(density_kgm3) {
        return String::new();
    }
    fmt_sig(mm3 * 1e-9 * density_kgm3 / unit.spec().mass.1, 4)
}

/// kg -> mass in the unit's mass (t or short ton).
pub fn mass_kg_text(kg: f64, unit: Unit) -> String {
    fmt_sig(kg / unit.spec().mass.1, 4)
}

/// mm -> length in the unit, with the unit's decimals unless `dec` is given; no separators.
pub fn length_text(mm: f64, unit: Unit, dec: Option<u8>) -> String {
    let spec = unit.spec();
    fixed(mm / spec.f, dec.unwrap_or(spec.dec) as usize, false)
}

/// mm³ -> volume in the unit's volume, with its decimals and thousands separators.
pub fn volume_text(mm3: f64, unit: Unit) -> String {
    let (_, per, dec) = unit.spec().vol;
    fixed(mm3 / per, dec as usize, true)
}
