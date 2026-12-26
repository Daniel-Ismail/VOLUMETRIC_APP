//! The commands the window invokes; each hands its arguments to the [`AppState`] method of
//! the same name. Tauri passes the arguments by their camel-case names (`maxHMm`, ...). The
//! commands run on Tauri's thread pool, not the window's thread: a reply from the engine can
//! take up to two seconds.

use serde_json::Value;
use tauri::ipc::Response;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_opener::OpenerExt;

use crate::app_state::{AppInfo, AppState};
use crate::engine::SettingsReply;
use crate::page_windows::PageWindow;
use crate::sources::PortEntry;

/// The newest snapshot as raw bytes, or the 16-byte empty frame when it is still `since`.
#[tauri::command(async)]
pub fn snapshot(state: State<'_, AppState>, since: u64) -> Response {
    Response::new(state.snapshot(since).to_vec())
}

#[tauri::command(async)]
pub fn settings_get(state: State<'_, AppState>) -> Value {
    state.settings_get()
}

#[tauri::command(async)]
pub fn settings_set(state: State<'_, AppState>, patch: Value) -> Result<SettingsReply, String> {
    state.settings_set(patch)
}

#[tauri::command(async)]
pub fn import_viewer_settings(state: State<'_, AppState>, path: String) -> Result<String, String> {
    state.import_viewer_settings(&path)
}

/// Waits for the database on a thread for long work, so that the thread pool stays free.
#[tauri::command]
pub async fn import_viewer_history(app: AppHandle, path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<AppState>().import_viewer_history(&path)
    })
    .await
    .map_err(|e| format!("could not import: {e}"))?
}

#[tauri::command(async)]
pub fn ports_list(state: State<'_, AppState>) -> Vec<PortEntry> {
    state.ports_list()
}

#[tauri::command(async)]
pub fn source_connect(
    state: State<'_, AppState>,
    kind: String,
    port: Option<String>,
    path: Option<String>,
) -> Result<(), String> {
    state.source_connect(&kind, port, path)
}

#[tauri::command(async)]
pub fn pause(state: State<'_, AppState>, on: bool) {
    state.pause(on);
}

#[tauri::command(async)]
pub fn reset_total(state: State<'_, AppState>) -> String {
    state.reset_total()
}

#[tauri::command(async)]
pub fn set_centre(state: State<'_, AppState>) -> Result<String, String> {
    state.set_centre()
}

#[tauri::command(async)]
pub fn tare_start(state: State<'_, AppState>, mode: String, value: f64) -> Result<String, String> {
    state.tare_start(&mode, value)
}

#[tauri::command(async)]
pub fn tare_cancel(state: State<'_, AppState>) -> Result<String, String> {
    state.tare_cancel()
}

#[tauri::command(async)]
pub fn tare_toggle(state: State<'_, AppState>, on: bool) -> Result<String, String> {
    state.tare_toggle(on)
}

#[tauri::command(async)]
pub fn tare_edit(
    state: State<'_, AppState>,
    sensor: usize,
    zone: usize,
    mm: Option<f64>,
) -> Result<String, String> {
    state.tare_edit(sensor, zone, mm)
}

#[tauri::command(async)]
pub fn tare_undo(state: State<'_, AppState>) -> Result<String, String> {
    state.tare_undo()
}

#[tauri::command(async)]
pub fn tare_clear(state: State<'_, AppState>) -> Result<String, String> {
    state.tare_clear()
}

#[tauri::command(async)]
pub fn filter_set(
    state: State<'_, AppState>,
    on: Option<bool>,
    max_h_mm: Option<f64>,
    spike_mm: Option<f64>,
    confirm: Option<u32>,
) -> Result<(), String> {
    state.filter_set(on, max_h_mm, spike_mm, confirm)
}

#[tauri::command(async)]
pub fn spike_reset(state: State<'_, AppState>) {
    state.spike_reset();
}

#[tauri::command(async)]
pub fn spike_data(state: State<'_, AppState>) -> Result<Value, String> {
    state.spike_data()
}

#[tauri::command(async)]
pub fn dashboard_data(state: State<'_, AppState>, range: String) -> Result<Value, String> {
    state.dashboard_data(&range)
}

#[tauri::command(async)]
pub fn export_data(state: State<'_, AppState>, period: String) -> Result<Value, String> {
    state.export_data(&period)
}

#[tauri::command(async)]
pub fn export_csv(state: State<'_, AppState>, period: String) -> Result<Vec<String>, String> {
    state.export_csv(&period)
}

/// Builds the file on a thread for long work, as the report.
#[tauri::command]
pub async fn export_workbook(app: AppHandle, period: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || app.state::<AppState>().export_workbook(&period))
        .await
        .map_err(|e| format!("could not save: {e}"))?
}

/// Renders the page on a thread for long work, so that the thread pool stays free.
#[tauri::command]
pub async fn export_report(app: AppHandle, period: String) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || app.state::<AppState>().export_report(&period))
        .await
        .map_err(|e| format!("could not save: {e}"))?
}

#[tauri::command(async)]
pub fn export_spike_csv(state: State<'_, AppState>) -> Result<String, String> {
    state.export_spike_csv()
}

#[tauri::command(async)]
pub fn export_volume_csv(state: State<'_, AppState>) -> Result<String, String> {
    state.export_volume_csv()
}

#[tauri::command(async)]
pub fn recording_start(state: State<'_, AppState>) -> Result<String, String> {
    state.recording_start()
}

#[tauri::command(async)]
pub fn recording_stop(state: State<'_, AppState>) -> Result<String, String> {
    state.recording_stop()
}

#[tauri::command(async)]
pub fn recording_delete(state: State<'_, AppState>, id: i64) -> Result<String, String> {
    state.recording_delete(id)
}

#[tauri::command(async)]
pub fn sensor_set_aside(
    state: State<'_, AppState>,
    sensor: usize,
    on: bool,
) -> Result<String, String> {
    state.sensor_set_aside(sensor, on)
}

#[tauri::command(async)]
pub fn data_query(state: State<'_, AppState>, q: Value) -> Result<Value, String> {
    state.data_query(q)
}

#[tauri::command(async)]
pub fn data_count(state: State<'_, AppState>, q: Value) -> Result<u64, String> {
    state.data_count(q)
}

#[tauri::command(async)]
pub fn data_totals(state: State<'_, AppState>, q: Value) -> Result<Vec<Value>, String> {
    state.data_totals(q)
}

#[tauri::command(async)]
pub fn data_export_csv(state: State<'_, AppState>, q: Value) -> Result<String, String> {
    state.data_export_csv(q)
}

#[tauri::command(async)]
pub fn save_snapshot_png(state: State<'_, AppState>, base64: String) -> Result<String, String> {
    state.save_snapshot_png(&base64)
}

/// Opens the folder of `kind` in the file explorer (the log file in the text editor) and
/// returns its path.
#[tauri::command(async)]
pub fn open_folder(
    app: AppHandle,
    state: State<'_, AppState>,
    kind: String,
) -> Result<String, String> {
    let path = state.open_folder(&kind)?.display().to_string();
    app.opener()
        .open_path(path.clone(), None::<&str>)
        .map_err(|e| format!("could not open {path}: {e}"))?;
    Ok(path)
}

/// Opens `page` ("history" or "alerts") in a window of its own, or brings that window to the
/// front.
#[tauri::command(async)]
pub fn open_page_window(app: AppHandle, page: String) -> Result<(), String> {
    PageWindow::of(&page)?.open(&app)
}

#[tauri::command(async)]
pub fn app_info(state: State<'_, AppState>) -> AppInfo {
    AppInfo {
        webview2_version: tauri::webview_version().ok(),
        ..state.app_info()
    }
}

#[tauri::command(async)]
pub fn log_line(state: State<'_, AppState>, level: String, text: String) -> Result<(), String> {
    state.log_line(&level, &text)
}
