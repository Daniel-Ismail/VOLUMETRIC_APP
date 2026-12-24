//! The Mining Sentry desktop app: data folder, settings file, log, SQLite store, data sources,
//! the processing thread and its snapshots, exports, the window's commands and events, and the
//! Tauri window.

pub mod app_state;
pub mod args;
pub mod commands;
pub mod data_columns;
pub mod data_reader;
pub mod engine;
mod engine_data;
mod engine_rec;
mod engine_settings;
mod engine_source;
mod engine_tare;
pub mod exports;
pub mod logging;
pub mod paths;
pub mod settings_file;
pub mod snapshot;
pub mod sources;
pub mod store;

use mining_sentry_core::settings::Settings;
use serde_json::{Value, json};
use tauri::{AppHandle, Emitter, RunEvent};

use crate::app_state::AppState;
use crate::args::Args;
use crate::engine::{EngineEvent, EngineHandle};
use crate::logging::Logger;
use crate::paths::AppPaths;
use crate::sources::SourceKind;
use crate::store::{Store, StoreHandle};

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

/// The command-line arguments, or the process ends. Help is printed as usual. Any other error
/// is printed, written to the log in the data folder and, in Windows release builds (which have
/// no console), shown in a message box; the process then exits with status 2, as argparse does.
pub fn parse_args_or_exit() -> Args {
    use clap::Parser;
    use clap::error::ErrorKind;
    match Args::try_parse() {
        Ok(args) => args,
        Err(e)
            if matches!(
                e.kind(),
                ErrorKind::DisplayHelp
                    | ErrorKind::DisplayVersion
                    | ErrorKind::DisplayHelpOnMissingArgumentOrSubcommand
            ) =>
        {
            e.exit()
        }
        Err(e) => {
            let _ = e.print();
            let text = argument_error_text(&e);
            let paths = AppPaths::from_environment();
            Logger::open(&paths.log_path()).error(&text);
            logging::show_message_box(&text);
            std::process::exit(2);
        }
    }
}

/// A command-line error as one line of plain text.
pub fn argument_error_text(e: &clap::Error) -> String {
    e.to_string()
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
}

/// Opens the store and starts the engine, builds the window with the commands and runs until
/// it is closed; then stops the engine and writes the store's pending rows.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run(startup: Startup) {
    let Startup {
        args,
        paths,
        log,
        settings,
        settings_message,
        bundled_engine,
    } = startup;
    // The engine warns when the database is not in WAL mode.
    let store = match Store::open(&paths.db_path()) {
        Ok(store) => StoreHandle::spawn(store, log.clone()),
        Err(e) => {
            log.error(&format!(
                "could not open the database, nothing is stored: {e}"
            ));
            StoreHandle::disabled()
        }
    };
    let engine = EngineHandle::start(
        settings,
        &args,
        paths.clone(),
        store.clone(),
        log.clone(),
        settings_message,
    );
    let state = AppState::new(
        engine.clone(),
        paths,
        log.clone(),
        args.baud,
        bundled_engine,
        store.is_enabled(),
        // The engine keeps the sensor count within the same limits.
        args.sensors.clamp(1, usize::from(u8::MAX)),
    );
    let built = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(state)
        .invoke_handler(tauri::generate_handler![
            commands::snapshot,
            commands::settings_get,
            commands::settings_set,
            commands::ports_list,
            commands::source_connect,
            commands::pause,
            commands::reset_total,
            commands::set_centre,
            commands::tare_start,
            commands::tare_cancel,
            commands::tare_toggle,
            commands::tare_edit,
            commands::tare_undo,
            commands::tare_clear,
            commands::filter_set,
            commands::spike_reset,
            commands::spike_data,
            commands::dashboard_data,
            commands::export_data,
            commands::export_csv,
            commands::export_spike_csv,
            commands::export_volume_csv,
            commands::recording_start,
            commands::recording_stop,
            commands::recording_delete,
            commands::sensor_set_aside,
            commands::data_query,
            commands::data_count,
            commands::data_totals,
            commands::data_export_csv,
            commands::save_snapshot_png,
            commands::open_folder,
            commands::app_info,
            commands::log_line,
        ])
        .build(tauri::generate_context!());
    let app = match built {
        Ok(app) => app,
        Err(e) => {
            log.error(&format!("could not build the window: {e}"));
            engine.stop();
            store.flush_and_stop();
            std::process::exit(1);
        }
    };
    forward_events(app.handle().clone(), &engine, &log);
    app.run(move |_, event| match event {
        RunEvent::ExitRequested { .. } => {
            if !engine.stop() {
                log.warn("the engine did not stop within 3 s; rows it sends later are lost");
            }
            store.clone().flush_and_stop();
        }
        RunEvent::Exit => log.info("closed"),
        _ => {}
    });
}

/// Hands the engine's events to the window, from a thread of their own that ends with the
/// engine: `toast` ({text, tone, ms}), `settings-changed` (the settings file's contents),
/// `link-changed` ({text, ok, demo, replay}) and `source-changed` ("serial", "demo" or
/// "replay").
fn forward_events(app: AppHandle, engine: &EngineHandle, log: &Logger) {
    let events = engine.events();
    let spawned = std::thread::Builder::new()
        .name("events".into())
        .spawn(move || {
            for event in events.iter() {
                let (name, payload) = event_payload(event);
                let _ = app.emit(name, payload);
            }
        });
    if let Err(e) = spawned {
        log.error(&format!("could not start the event thread: {e}"));
    }
}

/// The window event's name and payload for an engine event.
pub fn event_payload(event: EngineEvent) -> (&'static str, Value) {
    match event {
        EngineEvent::Toast { text, tone, ms } => {
            ("toast", json!({"text": text, "tone": tone, "ms": ms}))
        }
        EngineEvent::SettingsChanged(settings) => ("settings-changed", settings),
        EngineEvent::Link(link) => (
            "link-changed",
            json!({"text": link.text, "ok": link.ok, "demo": link.demo, "replay": link.replay}),
        ),
        EngineEvent::SourceChanged(kind) => {
            let kind = match kind {
                SourceKind::Serial => "serial",
                SourceKind::Demo => "demo",
                SourceKind::Replay => "replay",
            };
            ("source-changed", Value::from(kind))
        }
    }
}
