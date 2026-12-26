//! The command-line arguments, as the viewer's `main()` defines them.
//!
//! Arguments that also live in the settings file (`--height`, `--width`, `--speed`) are unset
//! unless given, so only what is typed overrides the file.

use std::path::PathBuf;

use clap::Parser;
use mining_sentry_core::settings::{Settings, SpeedMode};
use mining_sentry_core::units::{SpeedArg, parse_speed_arg};

/// Baud rate of the board's serial link.
const BAUD: u32 = 921600;
/// The name that stands for the simulated belt where a serial port is named.
const DEMO_PORT: &str = "DEMO";
/// Default number of sensors across the belt.
const NUM_SENSORS: usize = 3;
/// Default mesh samples per zone, and the bounds `--mesh` is clipped to.
const MESH_PER_ZONE: usize = 4;
const MESH_MIN: i64 = 1;
const MESH_MAX: i64 = 8;

/// `--mesh` read as a whole number and clipped to 1..8, as the viewer does after parsing
/// (`int(np.clip(args.mesh, 1, 8))`); the help text's "2..8" is the viewer's own wording.
fn parse_mesh(text: &str) -> Result<usize, String> {
    let n: i64 = text
        .trim()
        .parse()
        .map_err(|_| format!("invalid int value: {text:?}"))?;
    Ok(n.clamp(MESH_MIN, MESH_MAX) as usize)
}

/// The settings' ranges of the belt height and the spacing (mm), as the SETTINGS panel of the
/// reference viewer `tof_belt_viewer.py`, kept with the sensor firmware, takes them.
const HEIGHT_MM: (f64, f64) = (50.0, 10000.0);
const SPACING_MM: (f64, f64) = (0.0, 10000.0);

/// A length in mm that is a finite number within `lo..=hi`; anything else is refused with the
/// range, named `what`.
fn parse_mm(text: &str, what: &str, (lo, hi): (f64, f64)) -> Result<f64, String> {
    match text.trim().parse::<f64>() {
        Ok(v) if v.is_finite() && (lo..=hi).contains(&v) => Ok(v),
        _ => Err(format!("{what}: {lo} .. {hi} mm")),
    }
}

/// `--height`: a belt height the SETTINGS panel could show (the viewer takes any value; the
/// app refuses one outside the settings' range).
fn parse_height(text: &str) -> Result<f64, String> {
    parse_mm(text, "belt height", HEIGHT_MM)
}

/// `--width`: a spacing the SETTINGS panel could show.
fn parse_width(text: &str) -> Result<f64, String> {
    parse_mm(text, "spacing", SPACING_MM)
}

/// `--speed` checked with the viewer's rules; the text is kept and read again by
/// [`Args::apply_to`].
fn check_speed(text: &str) -> Result<String, String> {
    parse_speed_arg(text).map(|_| text.to_string())
}

/// `port` is the simulated belt's name, not a serial port's.
fn names_demo(port: &str) -> bool {
    port.trim().eq_ignore_ascii_case(DEMO_PORT)
}

/// The arguments the app accepts.
#[derive(Debug, Clone, PartialEq, Parser)]
#[command(
    name = "MiningSentry",
    // As argparse: a repeated option takes its last value, and an unambiguous abbreviation
    // of a long option is accepted.
    args_override_self = true,
    infer_long_args = true,
    about = "Live 3D conveyor-belt view of the ToF sensors"
)]
pub struct Args {
    /// serial port, e.g. COM7, or DEMO for the simulated belt (default: auto)
    #[arg(long)]
    pub port: Option<String>,
    #[arg(long, default_value_t = BAUD)]
    pub baud: u32,
    /// simulated belt, no hardware
    #[arg(long)]
    pub demo: bool,
    /// sensor to belt (mm, 50 .. 10000; default: the saved value, else 800)
    #[arg(long, value_parser = parse_height, allow_negative_numbers = true)]
    pub height: Option<f64>,
    /// adjacent sensor spacing (mm, 0 .. 10000; default: the saved value, else 300)
    #[arg(long, value_parser = parse_width, allow_negative_numbers = true)]
    pub width: Option<f64>,
    #[arg(long, default_value_t = NUM_SENSORS)]
    pub sensors: usize,
    /// mesh samples per zone (2..8)
    #[arg(long, default_value_t = MESH_PER_ZONE, value_parser = parse_mesh, allow_negative_numbers = true)]
    pub mesh: usize,
    /// belt speed, e.g. "120 m/min" or "400 ft/min" (MANUAL), or "board" / "sensors" (default: the saved value)
    #[arg(long, value_parser = check_speed)]
    pub speed: Option<String>,
    /// play back the frames file of a recording (data\recordings\recording_YYYYmmdd_HHMMSS_frames.csv) instead of a port
    #[arg(long, value_name = "FILE")]
    pub replay: Option<PathBuf>,
}

impl Args {
    /// The simulated belt is asked for: `--demo`, or `--port DEMO` in any letter case, as in
    /// the viewer.
    pub fn is_demo(&self) -> bool {
        self.demo || self.port.as_deref().is_some_and(names_demo)
    }

    /// The serial port named by `--port`; None when none is given or it names the simulated belt.
    pub fn port(&self) -> Option<&str> {
        self.port.as_deref().filter(|port| !names_demo(port))
    }

    /// Applies the arguments that override the settings file: `--height` and `--width` (checked
    /// against the settings' ranges when parsed) win over the saved values, `--speed` sets the speed mode, and a typed speed
    /// also sets the speed with the mode MANUAL (not checked against the largest speed, as in
    /// the viewer).
    pub fn apply_to(&self, s: &mut Settings) -> Result<(), String> {
        if let Some(h) = self.height {
            s.belt_height_mm = h;
        }
        if let Some(w) = self.width {
            s.spacing_mm = w;
        }
        if let Some(text) = &self.speed {
            match parse_speed_arg(text)? {
                SpeedArg::Manual(mms) => {
                    s.speed_mms = mms;
                    s.speed_mode = SpeedMode::Manual;
                }
                SpeedArg::Board => s.speed_mode = SpeedMode::Board,
                SpeedArg::Sensors => s.speed_mode = SpeedMode::Sensors,
            }
        }
        Ok(())
    }
}
