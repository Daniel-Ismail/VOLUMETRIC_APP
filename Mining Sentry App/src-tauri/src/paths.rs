//! Where the app keeps its files: `data/` beside the exe when that folder can be written,
//! else the local application data folder (`%LOCALAPPDATA%\MiningSentry` on Windows), else the
//! system temp folder. CSV exports go to `exports/` beside the exe when the exe folder can be
//! written, else into the data folder.

use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};

/// Name of the folder under the local application data folder and the temp folder.
const APP_FOLDER: &str = "MiningSentry";
/// The file written and removed again to prove a folder can be written.
const PROBE_FILE: &str = ".write-test";
/// The engine folder shipped beside the exe and the file that marks it as complete.
const ENGINE_FOLDER: &str = "WebView2";
const ENGINE_EXE: &str = "msedgewebview2.exe";

/// The folders the app reads and writes, decided once at start.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AppPaths {
    /// The folder of the running exe.
    pub exe_dir: PathBuf,
    /// Everything the app writes, exports aside.
    pub data_dir: PathBuf,
    /// CSV exports and pictures.
    pub exports_dir: PathBuf,
    /// The data folder is not `data/` beside the exe.
    pub fallback: bool,
}

/// Creates `dir` if needed and proves a file can be written in it; the probe file is removed
/// again.
fn writable(dir: &Path) -> bool {
    if fs::create_dir_all(dir).is_err() || !dir.is_dir() {
        return false;
    }
    let probe = dir.join(PROBE_FILE);
    let ok = File::create(&probe)
        .and_then(|mut f| f.write_all(b"ok"))
        .is_ok();
    let _ = fs::remove_file(&probe);
    ok
}

impl AppPaths {
    /// Decides the folders: `exe_dir/data`, else `local_app_data/MiningSentry`, else
    /// `temp_dir/MiningSentry` (used even if it cannot be written, as nothing is left to try).
    pub fn resolve(exe_dir: &Path, local_app_data: Option<&Path>, temp_dir: &Path) -> AppPaths {
        let beside = exe_dir.join("data");
        let data_dir = if writable(&beside) {
            beside
        } else {
            local_app_data
                .map(|dir| dir.join(APP_FOLDER))
                .filter(|dir| writable(dir))
                .unwrap_or_else(|| {
                    let dir = temp_dir.join(APP_FOLDER);
                    let _ = fs::create_dir_all(&dir);
                    dir
                })
        };
        let exports_dir = if writable(exe_dir) {
            exe_dir.join("exports")
        } else {
            data_dir.join("exports")
        };
        AppPaths {
            exe_dir: exe_dir.to_path_buf(),
            fallback: data_dir != exe_dir.join("data"),
            data_dir,
            exports_dir,
        }
    }

    /// The folders for the running exe, the user's local application data folder and the
    /// system temp folder.
    pub fn from_environment() -> AppPaths {
        let exe_dir = std::env::current_exe()
            .ok()
            .and_then(|exe| exe.parent().map(Path::to_path_buf))
            .unwrap_or_else(|| PathBuf::from("."));
        let local = dirs::data_local_dir();
        AppPaths::resolve(&exe_dir, local.as_deref(), &std::env::temp_dir())
    }

    /// The volume history database.
    pub fn db_path(&self) -> PathBuf {
        self.data_dir.join("mining_sentry.db")
    }

    /// The settings file.
    pub fn settings_path(&self) -> PathBuf {
        self.data_dir.join("settings.json")
    }

    /// The rolling text log.
    pub fn log_path(&self) -> PathBuf {
        self.data_dir.join("mining_sentry.log")
    }

    /// Recordings of frames and key figures.
    pub fn recordings_dir(&self) -> PathBuf {
        self.data_dir.join("recordings")
    }

    /// The WebView2 engine's own data (cache, local storage).
    pub fn webview_data_dir(&self) -> PathBuf {
        self.data_dir.join("webview")
    }
}

/// Points the WebView2 engine at its folders; must run before the window is created.
///
/// `WEBVIEW2_USER_DATA_FOLDER` is always `data_dir/webview`, so the engine writes nothing
/// elsewhere. When `exe_dir/WebView2/msedgewebview2.exe` exists, `WEBVIEW2_BROWSER_EXECUTABLE_FOLDER`
/// is set to that folder and the function returns true; otherwise the installed runtime is
/// used and it returns false.
pub fn prepare_webview_environment(exe_dir: &Path, data_dir: &Path) -> bool {
    let engine = exe_dir.join(ENGINE_FOLDER);
    let bundled = engine.join(ENGINE_EXE).is_file();
    // SAFETY: called once at start from `main`, before Tauri or anything else starts a thread,
    // so no other thread can be reading the environment at the same time. (The tests call it
    // from a single test that is the only code touching these variables.)
    unsafe {
        std::env::set_var("WEBVIEW2_USER_DATA_FOLDER", data_dir.join("webview"));
        if bundled {
            std::env::set_var("WEBVIEW2_BROWSER_EXECUTABLE_FOLDER", &engine);
        }
    }
    bundled
}
