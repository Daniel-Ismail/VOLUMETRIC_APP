//! The Mining Sentry desktop app: data folder, settings file, log and the Tauri window.

pub mod args;
pub mod logging;
pub mod paths;
pub mod settings_file;

use mining_sentry_core::settings::Settings;

use crate::args::Args;
use crate::logging::Logger;
use crate::paths::AppPaths;

/// Everything `main` prepares before the window is built.
#[derive(Debug, Clone)]
pub struct Startup {
    /// The command-line arguments.
    pub args: Args,
    /// The folders the app writes to.
    pub paths: AppPaths,
    /// The app's log.
    pub log: Logger,
    /// The settings file with the command-line overrides applied.
    pub settings: Settings,
    /// The tare-log line for a settings file that could not be read.
    pub settings_message: Option<String>,
    /// The WebView2 engine beside the exe is used.
    pub bundled_engine: bool,
}

impl Startup {
    /// Reads the settings file and applies the command-line overrides to it; problems are
    /// written to the log.
    pub fn new(args: Args, paths: AppPaths, log: Logger, bundled_engine: bool) -> Startup {
        let (mut settings, settings_message) = settings_file::load_settings(&paths.settings_path());
        if let Some(message) = &settings_message {
            log.warn(message);
        }
        if let Err(e) = args.apply_to(&mut settings) {
            log.warn(&e);
        }
        Startup {
            args,
            paths,
            log,
            settings,
            settings_message,
            bundled_engine,
        }
    }
}

/// Builds the window and runs until it is closed.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run(startup: Startup) {
    let log = startup.log.clone();
    let result = tauri::Builder::default()
        .manage(startup)
        .run(tauri::generate_context!());
    match result {
        Ok(()) => log.info("closed"),
        Err(e) => {
            log.error(&format!("could not run the window: {e}"));
            std::process::exit(1);
        }
    }
}
