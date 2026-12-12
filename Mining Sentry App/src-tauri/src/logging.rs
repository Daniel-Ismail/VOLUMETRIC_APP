//! The rolling text log `mining_sentry.log` and the panic hook that writes to it.
//!
//! Lines read `YYYY-MM-DD HH:MM:SS.mmm LEVEL text`. Above 5 MB the file is moved to
//! `mining_sentry.log.1` (replacing an older one) and a new file is started. Writing never
//! panics: a line that cannot be written is dropped.

use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, TryLockError};

/// Size above which the log is moved to `.1` (bytes).
pub const LOG_LIMIT_BYTES: u64 = 5 * 1024 * 1024;

struct LogFile {
    path: PathBuf,
    file: Option<File>,
    size: u64,
    /// The file is moved to `.1` once it is above this size: the limit, or, after a move that
    /// failed, the size at that time plus another limit.
    rotate_above: u64,
}

impl LogFile {
    /// Moves a log above its rotation size to `.1` and opens the current one for appending.
    fn open(&mut self) {
        self.file = None;
        let size = fs::metadata(&self.path).map(|m| m.len()).unwrap_or(0);
        if size > self.rotate_above {
            self.rotate_above = match fs::rename(&self.path, rotated_path(&self.path)) {
                Ok(()) => LOG_LIMIT_BYTES,
                // Keep appending; try again only after another limit, not on every line.
                Err(_) => size + LOG_LIMIT_BYTES,
            };
        }
        self.file = OpenOptions::new()
            .create(true)
            .append(true)
            .open(&self.path)
            .ok();
        self.size = fs::metadata(&self.path).map(|m| m.len()).unwrap_or(0);
    }

    fn write(&mut self, line: &str) {
        if self.file.is_none() || self.size > self.rotate_above {
            self.open();
        }
        if let Some(file) = self.file.as_mut()
            && file.write_all(line.as_bytes()).is_ok()
        {
            self.size += line.len() as u64;
        }
    }
}

/// `path` with `.1` appended to its file name.
fn rotated_path(path: &Path) -> PathBuf {
    let mut name = path.as_os_str().to_os_string();
    name.push(".1");
    PathBuf::from(name)
}

/// The app's log; clones write to the same file.
#[derive(Clone)]
pub struct Logger {
    path: PathBuf,
    inner: Arc<Mutex<LogFile>>,
}

impl Logger {
    /// Opens (or creates) the log at `path`, first moving a file above 5 MB to `.1`. A log that
    /// cannot be opened is retried at each write.
    pub fn open(path: &Path) -> Logger {
        let mut file = LogFile {
            path: path.to_path_buf(),
            file: None,
            size: 0,
            rotate_above: LOG_LIMIT_BYTES,
        };
        file.open();
        Logger {
            path: path.to_path_buf(),
            inner: Arc::new(Mutex::new(file)),
        }
    }

    /// The file the log writes to.
    pub fn path(&self) -> &Path {
        &self.path
    }

    pub fn info(&self, text: &str) {
        self.write("INFO", text);
    }

    pub fn warn(&self, text: &str) {
        self.write("WARN", text);
    }

    pub fn error(&self, text: &str) {
        self.write("ERROR", text);
    }

    /// Writes an ERROR line unless the log is locked right now (by this thread, say, in a panic
    /// raised while writing), in which case the line is dropped instead of waiting forever.
    pub(crate) fn try_error(&self, text: &str) {
        let line = format_line(&chrono::Local::now().naive_local(), "ERROR", text);
        match self.inner.try_lock() {
            Ok(mut file) => file.write(&line),
            Err(TryLockError::Poisoned(e)) => e.into_inner().write(&line),
            Err(TryLockError::WouldBlock) => {}
        }
    }

    fn lock(&self) -> MutexGuard<'_, LogFile> {
        // A panic while the lock was held leaves the file usable: carry on with it.
        self.inner.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn write(&self, level: &str, text: &str) {
        let line = format_line(&chrono::Local::now().naive_local(), level, text);
        self.lock().write(&line);
    }
}

impl std::fmt::Debug for Logger {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Logger").field("path", &self.path).finish()
    }
}

/// One log line, ending in a newline.
pub(crate) fn format_line(at: &chrono::NaiveDateTime, level: &str, text: &str) -> String {
    format!("{} {level} {text}\n", at.format("%Y-%m-%d %H:%M:%S%.3f"))
}

/// The text of the message box shown when the app stops on a panic.
pub(crate) fn crash_message(panic_line: &str, log_path: &Path) -> String {
    format!(
        "Mining Sentry stopped unexpectedly. Details are in {}.\n\n{panic_line}",
        log_path.display()
    )
}

/// The message a panic was raised with.
fn panic_text(info: &std::panic::PanicHookInfo<'_>) -> String {
    let payload = info.payload();
    if let Some(s) = payload.downcast_ref::<&str>() {
        (*s).to_string()
    } else if let Some(s) = payload.downcast_ref::<String>() {
        s.clone()
    } else {
        "(no message)".to_string()
    }
}

/// Makes every panic write `panic: {message} at {file}:{line}` to the log (dropped if the log is
/// locked at that moment), then (Windows release builds, which have no console) show a message
/// box, then run the standard hook; with
/// `panic = "abort"` the process stops after that.
pub fn install_panic_hook(log: Logger) {
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let place = info
            .location()
            .map(|l| format!("{}:{}", l.file(), l.line()))
            .unwrap_or_else(|| "an unknown place".to_string());
        let line = format!("panic: {} at {place}", panic_text(info));
        log.try_error(&line);
        show_message_box(&crash_message(&line, log.path()));
        previous(info);
    }));
}

/// A modal error box with the title "Mining Sentry", in Windows release builds only: they have
/// no console to print to. Elsewhere it does nothing.
pub(crate) fn show_message_box(text: &str) {
    #[cfg(all(windows, not(debug_assertions)))]
    {
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            MB_ICONERROR, MB_OK, MB_SETFOREGROUND, MessageBoxW,
        };
        let wide = |s: &str| s.encode_utf16().chain(Some(0)).collect::<Vec<u16>>();
        let text = wide(text);
        let title = wide("Mining Sentry");
        // SAFETY: both strings are NUL-terminated UTF-16 buffers that live until the call
        // returns; a null owner window is allowed.
        unsafe {
            MessageBoxW(
                std::ptr::null_mut(),
                text.as_ptr(),
                title.as_ptr(),
                MB_OK | MB_ICONERROR | MB_SETFOREGROUND,
            );
        }
    }
    #[cfg(not(all(windows, not(debug_assertions))))]
    let _ = text;
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("mining-sentry-log-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn line_format() {
        let at = chrono::NaiveDate::from_ymd_opt(2026, 3, 4)
            .unwrap()
            .and_hms_milli_opt(5, 6, 7, 89)
            .unwrap();
        assert_eq!(
            format_line(&at, "WARN", "COM7 · SerialException"),
            "2026-03-04 05:06:07.089 WARN COM7 · SerialException\n"
        );
    }

    #[test]
    fn writes_lines_and_rotates() {
        let dir = scratch("rotate");
        let path = dir.join("mining_sentry.log");
        let log = Logger::open(&path);
        log.info("started");
        log.clone().warn("careful");
        log.error("failed");
        let text = fs::read_to_string(&path).unwrap();
        let lines: Vec<&str> = text.lines().collect();
        assert_eq!(lines.len(), 3);
        assert!(lines[0].ends_with(" INFO started"), "{}", lines[0]);
        assert!(lines[1].ends_with(" WARN careful"), "{}", lines[1]);
        assert!(lines[2].ends_with(" ERROR failed"), "{}", lines[2]);
        assert_eq!(lines[0].len(), "2026-03-04 05:06:07.089 INFO started".len());

        // Above the limit at open: moved to .1, a new file started.
        drop(log);
        fs::write(&path, vec![b'x'; LOG_LIMIT_BYTES as usize + 1]).unwrap();
        let log = Logger::open(&path);
        assert_eq!(
            fs::metadata(rotated_path(&path)).unwrap().len(),
            LOG_LIMIT_BYTES + 1
        );
        log.info("fresh");
        assert!(
            fs::read_to_string(&path)
                .unwrap()
                .ends_with(" INFO fresh\n")
        );

        // Growing above the limit while writing: the next line starts a new file.
        let big = "y".repeat(1024 * 1024);
        for _ in 0..6 {
            log.info(&big);
        }
        log.info("after");
        let current = fs::read_to_string(&path).unwrap();
        assert!(current.ends_with(" INFO after\n"));
        assert!(fs::metadata(&path).unwrap().len() < LOG_LIMIT_BYTES);
        assert!(fs::metadata(rotated_path(&path)).unwrap().len() > LOG_LIMIT_BYTES);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_failed_rotation_is_retried_after_another_limit() {
        let dir = scratch("retry");
        let path = dir.join("mining_sentry.log");
        // A non-empty folder named like the rotated file: the move to `.1` fails.
        let blocker = rotated_path(&path);
        fs::create_dir_all(blocker.join("inside")).unwrap();
        fs::write(&path, vec![b'x'; LOG_LIMIT_BYTES as usize + 1]).unwrap();
        let log = Logger::open(&path);
        log.info("kept");
        assert!(fs::read_to_string(&path).unwrap().ends_with(" INFO kept\n"));

        // The way is clear again, but the file has not grown another limit: no new attempt.
        fs::remove_dir_all(&blocker).unwrap();
        log.info("still here");
        assert!(!blocker.exists());
        assert!(fs::metadata(&path).unwrap().len() > LOG_LIMIT_BYTES);

        // Another limit written: the next line moves the file to `.1`.
        let big = "y".repeat(1024 * 1024);
        for _ in 0..6 {
            log.info(&big);
        }
        log.info("after");
        assert!(blocker.is_file());
        assert!(
            fs::read_to_string(&path)
                .unwrap()
                .ends_with(" INFO after\n")
        );
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn the_panic_line_does_not_wait_for_a_held_lock() {
        let dir = scratch("held");
        let path = dir.join("mining_sentry.log");
        let log = Logger::open(&path);
        {
            let _held = log.lock();
            // Would wait forever with a blocking lock on this thread.
            log.try_error("dropped");
        }
        log.try_error("written");
        let text = fs::read_to_string(&path).unwrap();
        assert!(!text.contains("dropped"));
        assert!(text.ends_with(" ERROR written\n"));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_log_that_cannot_be_written_drops_lines() {
        let dir = scratch("unwritable");
        // The log's path is a folder: nothing can be opened, and writing must not panic.
        let path = dir.join("mining_sentry.log");
        fs::create_dir_all(&path).unwrap();
        let log = Logger::open(&path);
        log.error("dropped");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn crash_message_names_the_log() {
        let text = crash_message(
            "panic: boom at src/main.rs:3",
            Path::new("C:\\MS\\data\\mining_sentry.log"),
        );
        assert!(text.starts_with(
            "Mining Sentry stopped unexpectedly. Details are in C:\\MS\\data\\mining_sentry.log."
        ));
        assert!(text.ends_with("panic: boom at src/main.rs:3"));
    }
}
