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
mod engine_import;
mod engine_rec;
mod engine_settings;
mod engine_source;
mod engine_tare;
pub mod exports;
pub mod logging;
pub mod page_windows;
pub mod paths;
pub mod settings_file;
pub mod snapshot;
pub mod sources;
pub mod store;
pub mod window_state;

use std::path::Path;
use std::time::Instant;

use mining_sentry_core::settings::Settings;
use serde_json::{Value, json};
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, RunEvent, WebviewWindow,
    WindowEvent,
};

use crate::app_state::AppState;
use crate::args::Args;
use crate::engine::{EngineEvent, EngineHandle};
use crate::logging::Logger;
use crate::paths::AppPaths;
use crate::sources::SourceKind;
use crate::store::{Store, StoreHandle};
use crate::window_state::{WindowRecord, WindowTracker};

/// The window's label in `tauri.conf.json`.
const MAIN_WINDOW: &str = "main";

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
/// it is closed; then writes the window's place, stops the engine and writes the store's
/// pending rows.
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
    let window_path = paths.window_path();
    let state = AppState::new(
        engine.clone(),
        paths,
        log.clone(),
        args.baud,
        bundled_engine,
        store.clone(),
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
            commands::import_viewer_settings,
            commands::import_viewer_history,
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
            commands::export_workbook,
            commands::export_report,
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
            commands::open_page_window,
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
    let mut tracker = None;
    let mut save_failed = false;
    app.run(move |app, event| match event {
        // The window is built just before this, not with the app.
        RunEvent::Ready => tracker = place_window(app, &window_path, &log),
        RunEvent::WindowEvent {
            label,
            event: WindowEvent::Moved(_) | WindowEvent::Resized(_),
            ..
        } if label == MAIN_WINDOW => {
            if let Some(tracker) = &mut tracker
                && let Some(now) = app
                    .get_webview_window(MAIN_WINDOW)
                    .as_ref()
                    .and_then(window_now)
            {
                tracker.seen(now);
            }
        }
        // The windows of the pages do not keep the app running without the main one.
        RunEvent::WindowEvent {
            label,
            event: WindowEvent::Destroyed,
            ..
        } if label == MAIN_WINDOW => app.exit(0),
        // After the events of a turn of the event loop: a change of the window counts whole.
        RunEvent::MainEventsCleared => {
            if let Some(tracker) = &mut tracker {
                match tracker.save_due(Instant::now()) {
                    Ok(true) => save_failed = false,
                    Ok(false) => {}
                    // One line for the tries that fail in a row.
                    Err(e) => {
                        if !std::mem::replace(&mut save_failed, true) {
                            log.warn(&format!("could not save the window's place: {e}"));
                        }
                    }
                }
            }
        }
        RunEvent::ExitRequested { .. } => {
            if let Some(tracker) = &mut tracker
                && let Err(e) = tracker.save_now()
            {
                log.warn(&format!("could not save the window's place: {e}"));
            }
            if !engine.stop() {
                log.warn("the engine did not stop within 3 s; rows it sends later are lost");
            }
            store.clone().flush_and_stop();
        }
        RunEvent::Exit => log.info("closed"),
        _ => {}
    });
}

/// Puts the window where the record at `path` says when that fits a connected monitor, cut to
/// the largest one when it is larger than all of them. Else, as at the first start, maximises it
/// from its default place in the centre, and leaves the record as it is until the window is
/// moved, resized or restored. Returns the tracker that keeps the record from here on; None
/// without a window.
fn place_window(app: &AppHandle, path: &Path, log: &Logger) -> Option<WindowTracker> {
    let window = app.get_webview_window(MAIN_WINDOW)?;
    let monitors = window.available_monitors().unwrap_or_else(|e| {
        log.warn(&format!("could not list the monitors: {e}"));
        Vec::new()
    });
    if monitors.is_empty() {
        log.warn("no monitor is known; the window is maximised from its default place");
    }
    let monitors: Vec<_> = monitors
        .iter()
        .map(|m| {
            let (at, size) = (m.position(), m.size());
            (at.x, at.y, size.width, size.height)
        })
        .collect();
    let Some(record) = window_state::load(path)
        .map(|r| window_state::fitted(r, &monitors))
        .filter(|r| window_state::fits(r, &monitors))
    else {
        let default_place = window_now(&window);
        let maximised = window
            .maximize()
            .inspect_err(|e| log.warn(&format!("could not maximise the window: {e}")))
            .is_ok();
        // The default place counts as the record, so what the app did itself is not written.
        let start = default_place.map(|place| WindowRecord { maximised, ..place });
        return Some(WindowTracker::new(path.to_path_buf(), start));
    };
    // The position first: the size follows the scale of the monitor the window is on.
    let placed = window
        .set_position(PhysicalPosition::new(record.x, record.y))
        .and_then(|()| window.set_size(PhysicalSize::new(record.w, record.h)))
        .and_then(|()| match record.maximised {
            true => window.maximize(),
            false => Ok(()),
        });
    if let Err(e) = placed {
        log.warn(&format!("could not put the window back in its place: {e}"));
    }
    Some(WindowTracker::new(path.to_path_buf(), Some(record)))
}

/// The window's place now; None while it is minimised or cannot tell.
fn window_now(window: &WebviewWindow) -> Option<WindowRecord> {
    if window.is_minimized().ok()? {
        return None;
    }
    let (at, size) = (window.outer_position().ok()?, window.inner_size().ok()?);
    Some(WindowRecord {
        x: at.x,
        y: at.y,
        w: size.width,
        h: size.height,
        maximised: window.is_maximized().ok()?,
    })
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
