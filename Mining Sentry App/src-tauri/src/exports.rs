//! Files written to the export folder: CSV tables as the viewer's Python `csv` module writes
//! them (comma, CRLF, UTF-8 without BOM, quotes only where needed), Excel workbooks and
//! pictures, and the engine's export actions that write them (the export window, the spike statistics, the
//! volume history, the picture of the window).

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use chrono::NaiveDateTime;
use mining_sentry_core::export::{
    Cell, LiveState, Period, PeriodFigures, Sheet, SheetContext, export_period, sheets, spike_csv,
    stamp_name, volume_csv, window_lines,
};
use mining_sentry_core::flow::fmt_hms;
use mining_sentry_core::status::belt_state;
use mining_sentry_core::workbook::workbook_bytes;
use serde_json::{Value, json};

use crate::engine::Engine;
use crate::engine_data::commas;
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

/// The rows of a CSV table of `sheet`: its header, then its cells as text.
fn text_rows(sheet: &Sheet) -> Vec<Vec<String>> {
    std::iter::once(sheet.header.clone())
        .chain(
            sheet
                .rows
                .iter()
                .map(|row| row.iter().map(Cell::text).collect()),
        )
        .collect()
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

impl Engine {
    /// The export window's figures for `period`: its two lines, title, label, whether the
    /// running minute is in it, and the recording line.
    pub(crate) fn export_data(&self, period: &str, wall: NaiveDateTime) -> Value {
        let period = parse_period(period).unwrap_or(Period::Reset);
        let f = self.period_figures(period, wall);
        let (line1, line2) = window_lines(&f, self.settings.units, self.settings.time_base);
        let recording = match &self.rec {
            Some(r) => {
                let bytes: u64 = r
                    .files
                    .iter()
                    .map(|p| std::fs::metadata(p).map_or(0, |m| m.len()))
                    .sum();
                format!(
                    "●  {}  ·  {} frames  ·  {}  ·  {:.1} MB",
                    r.rec.name,
                    commas(r.rec.frames),
                    fmt_hms(r.rec.duration_s(wall)),
                    bytes as f64 / 1e6
                )
            }
            None => "off".to_string(),
        };
        json!({
            "period": period.key(),
            "title": f.title,
            "label": f.label,
            "line1": line1,
            "line2": line2,
            "running": f.running,
            "recording": recording,
            "recording_on": self.rec.is_some(),
            "export_dir": self.paths.exports_dir.display().to_string(),
        })
    }

    fn period_figures(&self, period: Period, wall: NaiveDateTime) -> PeriodFigures {
        let p = &self.pipe;
        export_period(
            period,
            &self.vlog,
            &p.integrator,
            p.density_kgm3,
            p.track.max_mm,
            p.track.wobble_mm,
            wall,
        )
    }

    /// The five sheets of `period` with the belt as it is `now`.
    fn period_sheets(&self, period: Period, now: f64, wall: NaiveDateTime) -> Vec<Sheet> {
        let p = &self.pipe;
        let s = &self.settings;
        let f = self.period_figures(period, wall);
        let st = belt_state(p, now, s.units, s.time_base, wall);
        let figures = self.live_figures(now);
        let live = LiveState {
            speed_used_mms: p.speed.used(),
            measured_mms: figures.measured_mms,
            direction: st.direction.value.clone(),
            direction_sub: st.direction.sub.clone(),
            offset_mm: figures.offset_mm.unwrap_or(f64::NAN),
        };
        let ctx = SheetContext {
            n: p.n,
            res: p.res,
            mesh: self.mesh,
            link: self.link.text.clone(),
            settings_file: self.paths.settings_path().display().to_string(),
            volume_log: self.paths.db_path().display().to_string(),
            export_dir: self.paths.exports_dir.display().to_string(),
        };
        sheets(
            &f,
            s,
            &p.filter_settings,
            &ctx,
            s.units,
            s.time_base,
            p.density_kgm3,
            Some(&live),
            wall,
        )
    }

    /// Writes the five sheets of `period` as CSV files to the export folder.
    pub(crate) fn export_csv(
        &mut self,
        period: &str,
        now: f64,
        wall: NaiveDateTime,
    ) -> Result<Vec<String>, String> {
        let period = known_period(period)?;
        let dir = export_dir_ready(&self.paths).map_err(|e| format!("could not save: {e}"))?;
        let base = stamp_name(
            &format!("mining_sentry_{}", period.file_part()),
            wall,
            "csv",
        );
        let base = base.trim_end_matches(".csv");
        let mut files = Vec::new();
        for sheet in self.period_sheets(period, now, wall) {
            let path = dir.join(format!("{base}_{}.csv", sheet.name));
            write_csv(&path, &text_rows(&sheet)).map_err(|e| format!("could not save: {e}"))?;
            files.push(path.display().to_string());
        }
        self.event("export", &format!("{base}_*.csv"), wall);
        Ok(files)
    }

    /// Writes the five sheets of `period` as one Excel workbook to the export folder.
    pub(crate) fn export_workbook(
        &mut self,
        period: &str,
        now: f64,
        wall: NaiveDateTime,
    ) -> Result<String, String> {
        let period = known_period(period)?;
        let bytes = workbook_bytes(&self.period_sheets(period, now, wall))
            .map_err(|e| format!("could not save: {e}"))?;
        let name = stamp_name(&format!("workbook_{}", period.file_part()), wall, "xlsx");
        self.save_in_exports(&name, wall, |path| fs::write(path, &bytes))
    }

    /// Writes the spike statistics to the export folder.
    pub(crate) fn export_spike_csv(&mut self, wall: NaiveDateTime) -> Result<String, String> {
        let p = &self.pipe;
        let fs = &p.filter_settings;
        let rows = spike_csv(
            p.filter.stats(),
            self.stats_since,
            wall,
            p.geo.h_mm,
            fs.on,
            fs.max_height_mm,
            fs.spike_mm,
            fs.confirm,
            p.n,
        );
        let name = wall.format("spike_stats_%Y%m%d_%H%M%S.csv").to_string();
        let result = self.save_in_exports(&name, wall, |path| write_csv(path, &rows));
        self.spike_note = match &result {
            Ok(_) => format!("saved {}", self.folder_and(&name)),
            Err(e) => e.clone(),
        };
        result
    }

    /// Writes the minutes of the volume history to the export folder.
    pub(crate) fn export_volume_csv(&mut self, wall: NaiveDateTime) -> Result<String, String> {
        let lines = volume_csv(&self.vlog);
        let name = wall.format("volume_log_%Y%m%d_%H%M%S.csv").to_string();
        let result = self.save_in_exports(&name, wall, |path| write_lines(path, &lines));
        self.dash_note = match &result {
            Ok(_) => format!("saved {name}"),
            Err(e) => e.clone(),
        };
        result
    }

    /// Saves a PNG picture of the window in the export folder.
    pub(crate) fn save_png(
        &mut self,
        bytes: &[u8],
        now: f64,
        wall: NaiveDateTime,
    ) -> Result<String, String> {
        let name = wall.format("tof_snapshot_%Y%m%d_%H%M%S.png").to_string();
        let result = self.save_in_exports(&name, wall, |path| std::fs::write(path, bytes));
        match &result {
            Ok(_) => {
                let text = format!("saved {}", self.folder_and(&name));
                self.flash(&text, 4.0, now);
            }
            Err(e) => {
                let text: String = format!("could not save the snapshot: {e}")
                    .chars()
                    .take(80)
                    .collect();
                self.flash(&text, 6.0, now);
            }
        }
        result
    }

    /// `exports/name` with the platform's separator.
    fn folder_and(&self, name: &str) -> String {
        let folder = self
            .paths
            .exports_dir
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();
        Path::new(&folder).join(name).display().to_string()
    }

    /// Runs `write` on `name` in the export folder, an event when it is written; the reply is
    /// the path or the error.
    fn save_in_exports(
        &mut self,
        name: &str,
        wall: NaiveDateTime,
        write: impl FnOnce(&Path) -> std::io::Result<()>,
    ) -> Result<String, String> {
        let dir = export_dir_ready(&self.paths).map_err(|e| format!("could not save: {e}"))?;
        let path = dir.join(name);
        write(&path).map_err(|e| format!("could not save: {e}"))?;
        self.event("export", name, wall);
        Ok(path.display().to_string())
    }
}

/// The period of its key.
fn parse_period(key: &str) -> Option<Period> {
    [
        Period::Reset,
        Period::Hour,
        Period::Today,
        Period::Day24,
        Period::All,
    ]
    .into_iter()
    .find(|p| p.key() == key)
}

/// The period of its key, or the refusal of an export.
fn known_period(key: &str) -> Result<Period, String> {
    parse_period(key).ok_or_else(|| format!("no such period: {key}"))
}
