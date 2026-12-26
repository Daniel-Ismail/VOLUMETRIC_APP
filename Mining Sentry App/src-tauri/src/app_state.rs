//! What the window's commands do, apart from Tauri: each command of [`crate::commands`] calls
//! the method of the same name, so the logic is tested without a window.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use base64::Engine as _;
use chrono::{NaiveDateTime, NaiveTime};
use mining_sentry_core::tare::TestMode;
use serde::Serialize;
use serde_json::Value;

use crate::data_reader::{DataReader, Query};
use crate::engine::{EngineCmd, EngineHandle, SettingsReply, SourceSpec};
use crate::exports::{export_dir_ready, write_report, write_workbook};
use crate::logging::Logger;
use crate::paths::AppPaths;
use crate::snapshot::empty;
use crate::sources::{PortEntry, list_ports};
use crate::store::StoreHandle;

/// The MAX HEIGHT slider's lower end (mm); its upper end is the belt height.
const MAX_HEIGHT_MIN_MM: f64 = 50.0;
/// The SPIKE slider's ends (mm).
const SPIKE_RANGE_MM: (f64, f64) = (20.0, 400.0);
/// The CONFIRM slider's ends (frames).
const CONFIRM_RANGE: (u32, u32) = (1, 10);

/// How long the delete of a recording waits for the database.
const FLUSH_LIMIT: Duration = Duration::from_millis(500);

/// The app and its folders, for the About sheet.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct AppInfo {
    pub version: String,
    pub exe_dir: String,
    pub data_dir: String,
    pub exports_dir: String,
    /// The data folder is the fallback in the user's local app data.
    pub fallback: bool,
    pub log_path: String,
    /// Filled in by the command; None where the engine's version cannot be read.
    pub webview2_version: Option<String>,
    /// The WebView2 engine beside the exe is used.
    pub engine_bundled: bool,
    /// The version and the build profile.
    pub build: String,
    /// The database is open and its rows are written; false when it could not be opened and
    /// nothing is stored.
    pub store_ok: bool,
    /// The size of what is kept in the data folder, without the browser profile; 0 when the
    /// folder cannot be read.
    pub data_bytes: u64,
    /// Baud rate of a serial port.
    pub baud: u32,
}

/// The state every command shares.
pub struct AppState {
    pub engine: EngineHandle,
    pub paths: AppPaths,
    pub log: Logger,
    /// Baud rate of a serial port the interface connects.
    baud: u32,
    engine_bundled: bool,
    /// The way to the thread that writes the database.
    store: StoreHandle,
    /// Number of sensors, as the engine counts them.
    sensors: usize,
    /// The reader behind the data page, opened by the first command that needs it; locked only
    /// to take it, never while it reads.
    data_reader: Mutex<Option<Arc<DataReader>>>,
    /// Held by the export that runs: a second one waits, and then finds its name taken.
    exporting: Mutex<()>,
    /// Held while a report or a workbook is written: two of the same second have the same files.
    writing: Mutex<()>,
}

fn read_error(e: rusqlite::Error) -> String {
    format!("could not read the data: {e}")
}

/// `path` as it is, unless it is blank.
fn given_file(path: &str) -> Result<String, String> {
    if path.trim().is_empty() {
        return Err("no file given".into());
    }
    Ok(path.to_string())
}

/// The name of an export of `q` without its extension: the tab and the days of the time range,
/// with the times of the day unless the range is made of whole days; "all" for an open end.
fn export_name(q: &Query) -> String {
    let whole = |t: Option<NaiveDateTime>| t.is_none_or(|t| t.time() == NaiveTime::MIN);
    let format = if whole(q.from) && whole(q.to) {
        "%Y%m%d"
    } else {
        "%Y%m%d_%H%M%S"
    };
    let [from, to] = [q.from, q.to]
        .map(|t| t.map_or_else(|| "all".to_string(), |t| t.format(format).to_string()));
    format!("data_{}_{from}_{to}", q.tab.key())
}

/// `<name>.csv` in `dir`, with a number behind the name when that is taken.
fn free_path(dir: &Path, name: &str) -> PathBuf {
    let mut path = dir.join(format!("{name}.csv"));
    let mut n = 2;
    while path.exists() {
        path = dir.join(format!("{name}_{n}.csv"));
        n += 1;
    }
    path
}

impl AppState {
    pub fn new(
        engine: EngineHandle,
        paths: AppPaths,
        log: Logger,
        baud: u32,
        engine_bundled: bool,
        store: StoreHandle,
        sensors: usize,
    ) -> AppState {
        AppState {
            engine,
            paths,
            log,
            baud,
            engine_bundled,
            store,
            sensors,
            data_reader: Mutex::new(None),
            exporting: Mutex::new(()),
            writing: Mutex::new(()),
        }
    }

    /// The newest snapshot, or the empty frame when its sequence number is still `since`.
    pub fn snapshot(&self, since: u64) -> Arc<Vec<u8>> {
        if self.engine.seq() == since {
            Arc::new(empty(since))
        } else {
            self.engine.snapshot()
        }
    }

    /// The settings file's contents as the engine holds them.
    pub fn settings_get(&self) -> Value {
        self.engine.settings().to_json()
    }

    /// Takes the keys of `patch` (an object in the settings file's layout); the engine applies
    /// and saves them and names the keys it rejected.
    pub fn settings_set(&self, patch: Value) -> Result<SettingsReply, String> {
        if !patch.is_object() {
            return Err("the settings patch is not an object".into());
        }
        self.engine
            .request(|tx| EngineCmd::SettingsPatch(patch, tx))
    }

    /// Takes over the settings and the tare of the Python viewer's settings file at `path`.
    pub fn import_viewer_settings(&self, path: &str) -> Result<String, String> {
        let path = given_file(path)?;
        self.engine
            .request(|tx| EngineCmd::ImportViewerSettings(path, tx))?
    }

    /// Adds the minutes of the Python viewer's volume log at `path` that are not stored yet.
    /// They are in the database when this answers. The engine only reads the file: it takes the
    /// minutes into its figures once they are stored, and never when that fails.
    pub fn import_viewer_history(&self, path: &str) -> Result<String, String> {
        let path = given_file(path)?;
        let import = self
            .engine
            .request(|tx| EngineCmd::ImportViewerHistory(path, tx))??;
        if !import.rows.is_empty() {
            self.store
                .import_minutes(import.rows.clone())
                .map_err(|e| {
                    let name = &import.name;
                    format!("could not save the minutes of {name}: {e}; nothing is added")
                })?;
        }
        self.engine
            .request(|tx| EngineCmd::HistoryStored(import, tx))
    }

    /// The serial ports now.
    pub fn ports_list(&self) -> Vec<PortEntry> {
        list_ports()
    }

    /// Connects `kind`: "serial" (with `port`), "demo" or "replay" (with `path`).
    pub fn source_connect(
        &self,
        kind: &str,
        port: Option<String>,
        path: Option<String>,
    ) -> Result<(), String> {
        let spec = match kind {
            "serial" => SourceSpec::Serial {
                port: port
                    .filter(|p| !p.trim().is_empty())
                    .ok_or("no serial port given")?,
                baud: self.baud,
            },
            "demo" => SourceSpec::Demo,
            "replay" => SourceSpec::Replay(
                path.filter(|p| !p.trim().is_empty())
                    .map(PathBuf::from)
                    .ok_or("no recording given")?,
            ),
            _ => return Err(format!("unknown source '{kind}'")),
        };
        self.engine.send(EngineCmd::Connect(spec));
        Ok(())
    }

    pub fn pause(&self, on: bool) {
        self.engine.send(EngineCmd::Pause(on));
    }

    pub fn reset_total(&self) -> String {
        self.engine.send(EngineCmd::ResetTotal);
        "total reset".into()
    }

    pub fn set_centre(&self) -> Result<String, String> {
        self.engine.request(EngineCmd::SetCentre)
    }

    /// Starts a tare test of `value` seconds (`mode` "s") or frames per sensor ("f").
    pub fn tare_start(&self, mode: &str, value: f64) -> Result<String, String> {
        if !(value.is_finite() && value > 0.0) {
            return Err(format!("'{value}' is not a tare duration"));
        }
        let mode = match mode {
            "s" => TestMode::Seconds(value),
            "f" => TestMode::Frames(value.round().clamp(1.0, f64::from(u32::MAX)) as u32),
            _ => return Err(format!("unknown tare duration mode '{mode}'")),
        };
        self.engine.request(|tx| EngineCmd::TareStart(mode, tx))
    }

    pub fn tare_cancel(&self) -> Result<String, String> {
        self.engine.request(EngineCmd::TareCancel)
    }

    pub fn tare_toggle(&self, on: bool) -> Result<String, String> {
        self.engine.request(|tx| EngineCmd::TareToggle(on, tx))
    }

    /// Sets one zone's tare (sensor and zone from 0, row-major in view order); `None` sets it
    /// back to the belt height.
    pub fn tare_edit(&self, sensor: usize, zone: usize, mm: Option<f64>) -> Result<String, String> {
        self.engine.request(|reply| EngineCmd::TareEdit {
            sensor,
            zone,
            mm: mm.map(|v| v as f32),
            reply,
        })
    }

    pub fn tare_undo(&self) -> Result<String, String> {
        self.engine.request(EngineCmd::TareUndo)
    }

    pub fn tare_clear(&self) -> Result<String, String> {
        self.engine.request(EngineCmd::TareClear)
    }

    /// The filter controls that are given, each kept within its slider's ends (MAX HEIGHT
    /// runs from 50 mm to the belt height).
    pub fn filter_set(
        &self,
        on: Option<bool>,
        max_h_mm: Option<f64>,
        spike_mm: Option<f64>,
        confirm: Option<u32>,
    ) -> Result<(), String> {
        let finite = |v: Option<f64>, name: &str| match v {
            Some(x) if !x.is_finite() => Err(format!("'{x}' is not a {name}")),
            _ => Ok(v),
        };
        let h = self.engine.settings().belt_height_mm;
        let max_h_mm = finite(max_h_mm, "height")?
            .map(|v| v.clamp(MAX_HEIGHT_MIN_MM, h.max(MAX_HEIGHT_MIN_MM)));
        let spike_mm =
            finite(spike_mm, "height")?.map(|v| v.clamp(SPIKE_RANGE_MM.0, SPIKE_RANGE_MM.1));
        let confirm = confirm.map(|k| k.clamp(CONFIRM_RANGE.0, CONFIRM_RANGE.1));
        self.engine.send(EngineCmd::SetFilter {
            on,
            max_h_mm,
            spike_mm,
            confirm,
            fill: None,
            around: None,
        });
        Ok(())
    }

    pub fn spike_reset(&self) {
        self.engine.send(EngineCmd::SpikeReset);
    }

    pub fn spike_data(&self) -> Result<Value, String> {
        self.engine.request(EngineCmd::SpikeData)
    }

    /// The dashboard of `range`: "hour", "day", "week" or "month".
    pub fn dashboard_data(&self, range: &str) -> Result<Value, String> {
        let range = range.to_string();
        self.engine
            .request(|tx| EngineCmd::DashboardData(range, tx))
    }

    /// The export window of `period`: "reset", "hour", "today", "24h" or "all".
    pub fn export_data(&self, period: &str) -> Result<Value, String> {
        let period = period.to_string();
        self.engine.request(|tx| EngineCmd::ExportData(period, tx))
    }

    /// Writes the CSV sheets of `period`; the paths of the files written.
    pub fn export_csv(&self, period: &str) -> Result<Vec<String>, String> {
        let period = period.to_string();
        self.engine.request(|tx| EngineCmd::ExportCsv(period, tx))?
    }

    /// Writes the sheets of `period` as an Excel workbook; the path of the file. The engine only
    /// composes the sheets: the file is built and written on the caller's thread, as the report.
    pub fn export_workbook(&self, period: &str) -> Result<String, String> {
        let period = period.to_string();
        let job = self
            .engine
            .request(|tx| EngineCmd::ExportWorkbook(period, tx))??;
        let path = {
            let _writing = self.writing.lock().unwrap_or_else(PoisonError::into_inner);
            write_workbook(&job)?
        };
        self.engine.send(EngineCmd::WorkbookWritten(job.path));
        Ok(path)
    }

    /// Writes the throughput report of `period`; the paths of the PDF and the PNG. The engine
    /// only composes the page: it is rendered and written on the caller's thread, which can
    /// take longer than the engine may stand still.
    pub fn export_report(&self, period: &str) -> Result<Vec<String>, String> {
        let period = period.to_string();
        let job = self
            .engine
            .request(|tx| EngineCmd::ExportReport(period, tx))??;
        let files = {
            let _writing = self.writing.lock().unwrap_or_else(PoisonError::into_inner);
            write_report(&job)?
        };
        self.engine.send(EngineCmd::ReportWritten(job.pdf));
        Ok(files)
    }

    pub fn export_spike_csv(&self) -> Result<String, String> {
        self.engine.request(EngineCmd::ExportSpikeCsv)?
    }

    pub fn export_volume_csv(&self) -> Result<String, String> {
        self.engine.request(EngineCmd::ExportVolumeCsv)?
    }

    pub fn recording_start(&self) -> Result<String, String> {
        self.engine.request(EngineCmd::RecordingStart)?
    }

    pub fn recording_stop(&self) -> Result<String, String> {
        self.engine.request(EngineCmd::RecordingStop)?
    }

    /// Deletes a finished recording: its row and its files. The row is out of the database when
    /// this answers, unless that takes longer than [`FLUSH_LIMIT`].
    pub fn recording_delete(&self, id: i64) -> Result<String, String> {
        let text = self
            .engine
            .request(|reply| EngineCmd::RecordingDelete { id, reply })??;
        if !self.store.flush(FLUSH_LIMIT) {
            self.log.warn(&format!(
                "{text}, but its row is not out of the database yet"
            ));
        }
        Ok(text)
    }

    /// Leaves `sensor` (from 0) out of the surface, or takes it back.
    pub fn sensor_set_aside(&self, sensor: usize, on: bool) -> Result<String, String> {
        // The engine's reply does not tell a refusal from a success.
        if sensor >= self.sensors {
            return Err(format!("S{}: no such sensor", sensor.saturating_add(1)));
        }
        self.engine
            .request(|reply| EngineCmd::SetAside { sensor, on, reply })
    }

    /// The page of stored rows that `q` asks for (see [`Query::from_json`]): `{columns, rows}`.
    pub fn data_query(&self, q: Value) -> Result<Value, String> {
        let q = Query::from_json(&q, self.sensors)?;
        let page = self.reader()?.query(&q).map_err(read_error)?;
        serde_json::to_value(page).map_err(|e| format!("could not encode the data: {e}"))
    }

    /// The number of rows of the whole view of `q`.
    pub fn data_count(&self, q: Value) -> Result<u64, String> {
        let q = Query::from_json(&q, self.sensors)?;
        self.reader()?.count(&q).map_err(read_error)
    }

    /// The total of each column over the whole view of `q`, null for a column without one.
    pub fn data_totals(&self, q: Value) -> Result<Vec<Value>, String> {
        let q = Query::from_json(&q, self.sensors)?;
        self.reader()?.totals(&q).map_err(read_error)
    }

    /// Writes every row of the view of `q` to a new CSV file in the export folder, named after
    /// the tab and the time range (see [`export_name`]); the path of the file.
    pub fn data_export_csv(&self, q: Value) -> Result<String, String> {
        let q = Query::from_json(&q, self.sensors)?;
        let reader = self.reader()?;
        let _running = self
            .exporting
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        let dir = export_dir_ready(&self.paths)
            .map_err(|e| format!("could not create the export folder: {e}"))?;
        let path = free_path(&dir, &export_name(&q));
        reader.export_csv(&q, &path)?;
        Ok(path.display().to_string())
    }

    /// The reader of the database, opened if it is not yet; when that fails, the next call tries
    /// again.
    fn reader(&self) -> Result<Arc<DataReader>, String> {
        let mut reader = self
            .data_reader
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        if let Some(reader) = &*reader {
            return Ok(Arc::clone(reader));
        }
        let opened = DataReader::open(&self.paths.db_path(), self.sensors)
            .map_err(|e| format!("could not open the database: {e}"))?;
        Ok(Arc::clone(reader.insert(Arc::new(opened))))
    }

    /// Saves a PNG picture, given as a data URL or as bare base64, in the export folder; the
    /// path of the file.
    pub fn save_snapshot_png(&self, base64: &str) -> Result<String, String> {
        let data = match base64.split_once(',') {
            Some((head, data)) if head.starts_with("data:") => data,
            _ => base64,
        };
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(data.trim())
            .map_err(|e| format!("the picture is not base64: {e}"))?;
        self.engine.request(|tx| EngineCmd::SavePng(bytes, tx))?
    }

    /// The folder (or, for "log", the file) to open: "data", "exports", "recordings" or
    /// "log". The export and recording folders are created when missing.
    pub fn open_folder(&self, kind: &str) -> Result<PathBuf, String> {
        match kind {
            "data" => Ok(self.paths.data_dir.clone()),
            "exports" => export_dir_ready(&self.paths)
                .map_err(|e| format!("could not create the export folder: {e}")),
            "recordings" => {
                let dir = self.paths.recordings_dir();
                fs::create_dir_all(&dir)
                    .map_err(|e| format!("could not create the recordings folder: {e}"))?;
                Ok(dir)
            }
            "log" => Ok(self.log.path().to_path_buf()),
            _ => Err(format!("unknown folder '{kind}'")),
        }
    }

    /// The app and its folders; `webview2_version` is left to the command.
    pub fn app_info(&self) -> AppInfo {
        let profile = if cfg!(debug_assertions) {
            "debug"
        } else {
            "release"
        };
        AppInfo {
            version: env!("CARGO_PKG_VERSION").into(),
            exe_dir: self.paths.exe_dir.display().to_string(),
            data_dir: self.paths.data_dir.display().to_string(),
            exports_dir: self.paths.exports_dir.display().to_string(),
            fallback: self.paths.fallback,
            log_path: self.log.path().display().to_string(),
            webview2_version: None,
            engine_bundled: self.engine_bundled,
            build: format!("{} {profile}", env!("CARGO_PKG_VERSION")),
            store_ok: self.store.is_enabled(),
            data_bytes: self.paths.data_bytes(),
            baud: self.baud,
        }
    }

    /// A line from the interface into the log: `level` "info", "warn" or "error".
    pub fn log_line(&self, level: &str, text: &str) -> Result<(), String> {
        let text = format!("window: {}", text.trim());
        match level {
            "info" => self.log.info(&text),
            "warn" => self.log.warn(&text),
            "error" => self.log.error(&text),
            _ => return Err(format!("unknown log level '{level}'")),
        }
        Ok(())
    }
}
