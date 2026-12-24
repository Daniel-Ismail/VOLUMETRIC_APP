//! Where the app keeps its files: `data/` beside the exe when that folder can be written,
//! else the local application data folder (`%LOCALAPPDATA%\MiningSentry` on Windows), else the
//! system temp folder. CSV exports go to `exports/` beside the exe when the exe folder can be
//! written, else into the data folder.

use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};

/// Name of the folder under the local application data folder and the temp folder.
const APP_FOLDER: &str = "MiningSentry";
/// Start of the name of the file written and removed again to prove a folder can be written.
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

/// The probe file's name, `.write-test-<process id>`, so a leftover of another run (a
/// read-only file, say) cannot make the folder look unwritable.
fn probe_name() -> String {
    format!("{PROBE_FILE}-{}", std::process::id())
}

/// Creates `dir` if needed and proves a new file can be written in it; the probe file is
/// removed again.
fn writable(dir: &Path) -> bool {
    if fs::create_dir_all(dir).is_err() || !dir.is_dir() {
        return false;
    }
    let probe = dir.join(probe_name());
    let _ = fs::remove_file(&probe);
    let ok = File::create_new(&probe)
        .and_then(|mut f| f.write_all(b"ok"))
        .is_ok();
    let _ = fs::remove_file(&probe);
    ok
}

/// The sizes of the files under `dir`, those in the folders within included, without the entry
/// `except` of `dir` itself. An entry that cannot be read, such as a file that has just been
/// deleted, is left out; None when `dir` cannot be read.
fn folder_bytes(dir: &Path, except: Option<&Path>) -> Option<u64> {
    let mut bytes = 0;
    // A listing that breaks off ends there: asking on could repeat the same error for ever.
    for entry in fs::read_dir(dir).ok()?.map_while(Result::ok) {
        let path = entry.path();
        if except == Some(path.as_path()) {
            continue;
        }
        // Asked of the file itself: on Windows a folder's listing lags behind the size of a file
        // that is still open. A link counts as itself, so no folder is counted twice.
        bytes += match fs::symlink_metadata(&path) {
            Ok(meta) if meta.is_dir() => folder_bytes(&path, None).unwrap_or(0),
            Ok(meta) => meta.len(),
            Err(_) => 0,
        };
    }
    Some(bytes)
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

    /// The size of what is kept in the data folder: the database, the recordings, the log and
    /// the exports when they are there. The browser profile is a cache and does not count.
    /// 0 when the folder cannot be read.
    pub fn data_bytes(&self) -> u64 {
        folder_bytes(&self.data_dir, Some(&self.webview_data_dir())).unwrap_or(0)
    }

    /// The volume history database.
    pub fn db_path(&self) -> PathBuf {
        self.data_dir.join("mining_sentry.db")
    }

    /// The settings file.
    pub fn settings_path(&self) -> PathBuf {
        self.data_dir.join("settings.json")
    }

    /// The window's place and size.
    pub fn window_path(&self) -> PathBuf {
        self.data_dir.join("window.json")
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
    // SAFETY: `main` calls this on the main thread before any other thread starts, so nothing
    // can read the environment at the same time. In the tests other threads run, but they only
    // read the environment through std (`temp_dir()`), and std's environment lock serializes
    // those reads with this write.
    unsafe {
        std::env::set_var("WEBVIEW2_USER_DATA_FOLDER", data_dir.join("webview"));
        if bundled {
            std::env::set_var("WEBVIEW2_BROWSER_EXECUTABLE_FOLDER", &engine);
        }
    }
    bundled
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_leftover_probe_does_not_block_the_folder() {
        let dir = std::env::temp_dir().join(format!("mining-sentry-probe-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        // A leftover named like the old probe that no file can replace.
        fs::create_dir_all(dir.join(".write-test").join("inside")).unwrap();
        assert!(writable(&dir));
        // A stale file with this process's probe name is replaced and removed again.
        fs::write(dir.join(probe_name()), b"stale").unwrap();
        assert!(writable(&dir));
        assert!(!dir.join(probe_name()).exists());
        fs::remove_dir_all(&dir).unwrap();
    }
}
