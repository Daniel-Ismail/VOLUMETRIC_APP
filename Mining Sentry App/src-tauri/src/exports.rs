//! Files written to the export folder: CSV tables as the viewer's Python `csv` module writes
//! them (comma, CRLF, UTF-8 without BOM, quotes only where needed) and pictures.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use crate::paths::AppPaths;

/// The export folder, created if needed.
pub fn export_dir_ready(paths: &AppPaths) -> io::Result<PathBuf> {
    fs::create_dir_all(&paths.exports_dir)?;
    Ok(paths.exports_dir.clone())
}

/// The bytes of a CSV table: each row a line ending in CRLF, an empty row an empty line.
pub fn csv_bytes(rows: &[Vec<String>]) -> io::Result<Vec<u8>> {
    let mut out = Vec::new();
    for row in rows {
        if row.is_empty() {
            // The csv crate writes `""` for a record without fields; Python writes nothing.
            out.extend(b"\r\n");
            continue;
        }
        let mut w = csv::WriterBuilder::new()
            .terminator(csv::Terminator::CRLF)
            .from_writer(Vec::new());
        w.write_record(row).map_err(io::Error::other)?;
        out.extend(
            w.into_inner()
                .map_err(|e| io::Error::other(e.to_string()))?,
        );
    }
    Ok(out)
}

/// Writes `rows` to `path` as a CSV table.
pub fn write_csv(path: &Path, rows: &[Vec<String>]) -> io::Result<()> {
    fs::write(path, csv_bytes(rows)?)
}

/// Writes ready-made lines to `path`, each ending in CRLF.
pub fn write_lines(path: &Path, lines: &[String]) -> io::Result<()> {
    let mut out = Vec::new();
    for line in lines {
        out.extend(line.as_bytes());
        out.extend(b"\r\n");
    }
    fs::write(path, out)
}
