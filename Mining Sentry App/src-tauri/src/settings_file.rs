//! The settings file on disk: read with the viewer's rules (`_load_settings`), written
//! atomically in its layout (`_save_settings`: `json.dump(..., indent=1)` to a `.tmp` file, then
//! renamed over the real one).

use std::ffi::OsString;
use std::fs::{self, File};
use std::io::{self, BufWriter, ErrorKind, Write};
use std::path::{Path, PathBuf};

use mining_sentry_core::settings::Settings;
use serde::Serialize;
use serde_json::Value;

/// The settings in the file at `path`. A missing file gives the defaults and no message; a file
/// that cannot be read or does not parse gives the defaults and the tare-log line
/// `! could not read <file name>: <error>`. A file that parses is applied key by key, a bad
/// value leaving only that key at its default.
pub fn load_settings(path: &Path) -> (Settings, Option<String>) {
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let failed = |error: &dyn std::fmt::Display| {
        (
            Settings::default(),
            Some(format!("! could not read {name}: {error}")),
        )
    };
    match fs::read(path) {
        Err(e) if e.kind() == ErrorKind::NotFound => (Settings::default(), None),
        Err(e) => failed(&e),
        Ok(bytes) => match serde_json::from_slice::<Value>(&bytes) {
            Ok(value) => (Settings::from_json(Some(&value)), None),
            Err(e) => failed(&e),
        },
    }
}

/// `path` with `.tmp` appended to its file name.
fn tmp_path(path: &Path) -> PathBuf {
    let mut name = OsString::from(path.as_os_str());
    name.push(".tmp");
    PathBuf::from(name)
}

/// Writes the settings to the file at `path`, as [`write_json`] does.
pub fn save_settings(path: &Path, s: &Settings) -> io::Result<()> {
    write_json(path, &s.to_json())
}

/// Writes `value` to `<path>.tmp` with an indent of one space, flushes it to the disk and
/// renames it over `path`, so a power cut leaves either the old file or the new one.
pub(crate) fn write_json(path: &Path, value: &impl Serialize) -> io::Result<()> {
    let tmp = tmp_path(path);
    let result = (|| {
        let mut out = BufWriter::new(File::create(&tmp)?);
        let mut ser = serde_json::Serializer::with_formatter(
            &mut out,
            serde_json::ser::PrettyFormatter::with_indent(b" "),
        );
        value.serialize(&mut ser).map_err(io::Error::other)?;
        out.flush()?;
        out.get_ref().sync_all()?;
        drop(out);
        fs::rename(&tmp, path)
    })();
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    result
}
