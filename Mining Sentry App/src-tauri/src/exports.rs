//! Files written to the export folder: CSV tables as the viewer's Python `csv` module writes
//! them (comma, CRLF, UTF-8 without BOM, quotes only where needed), Excel workbooks, the
//! report page and pictures, and the engine's export actions that write them (the export
//! window, the spike statistics, the volume history, the picture of the window).

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use chrono::NaiveDateTime;
use mining_sentry_core::export::{
    Cell, LiveState, Period, PeriodFigures, Sheet, SheetContext, export_period, sheets, spike_csv,
    stamp_name, volume_csv, window_lines,
};
use mining_sentry_core::flow::fmt_hms;
use mining_sentry_core::history::VolumeLog;
use mining_sentry_core::report::{
    ReportInput, ReportStatus, render_report, report_bucket, report_svg,
};
use mining_sentry_core::status::{BeltState, belt_state};
use mining_sentry_core::units::length_text;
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

/// Writes `files`, a path in the export folder and its bytes each, all or none: every file
/// under a temporary name first, and only when all are written under its own. After an error
/// the files that were there before are still there.
fn write_together(files: &[(&Path, &[u8])]) -> io::Result<()> {
    let part = |path: &Path| {
        let mut name = path.as_os_str().to_owned();
        name.push(".part");
        PathBuf::from(name)
    };
    let mut put = Vec::new();
    let mut write = || {
        for (path, bytes) in files {
            if let Some(dir) = path.parent() {
                fs::create_dir_all(dir)?;
            }
            fs::write(part(path), bytes)?;
        }
        for (path, _) in files {
            let new = !path.exists();
            fs::rename(part(path), path)?;
            if new {
                put.push(*path);
            }
        }
        Ok(())
    };
    let result = write();
    if result.is_err() {
        for path in files.iter().map(|(path, _)| part(path)) {
            let _ = fs::remove_file(path);
        }
        for path in put {
            let _ = fs::remove_file(path);
        }
    }
    result
}

/// A workbook the engine has composed, for [`write_workbook`] to build and write.
#[derive(Debug, Clone, PartialEq)]
pub struct WorkbookJob {
    pub sheets: Vec<Sheet>,
    pub path: PathBuf,
}

/// Builds the workbook of `job` and writes it; its path. A long period takes a while: not for
/// the engine's thread.
pub fn write_workbook(job: &WorkbookJob) -> Result<String, String> {
    let bytes = workbook_bytes(&job.sheets).map_err(|e| format!("could not save: {e}"))?;
    write_together(&[(&job.path, &bytes)]).map_err(|e| format!("could not save: {e}"))?;
    Ok(job.path.display().to_string())
}

/// A report the engine has composed, for [`write_report`] to render and write.
#[derive(Debug, Clone, PartialEq)]
pub struct ReportJob {
    /// The page.
    pub svg: String,
    pub pdf: PathBuf,
    pub png: PathBuf,
}

/// Renders the page of `job` and writes its files; their paths, the PDF first. After an error
/// neither file is left, except those an earlier report has written. Rendering a long period takes a while: not for the engine's thread.
pub fn write_report(job: &ReportJob) -> Result<Vec<String>, String> {
    let report = render_report(&job.svg).map_err(|e| format!("could not save: {e}"))?;
    write_together(&[(&job.pdf, &report.pdf), (&job.png, &report.png)])
        .map_err(|e| format!("could not save: {e}"))?;
    Ok([&job.pdf, &job.png]
        .map(|path| path.display().to_string())
        .to_vec())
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

    /// What the sheets and the report show that the settings do not hold.
    fn sheet_context(&self) -> SheetContext {
        SheetContext {
            n: self.pipe.n,
            res: self.pipe.res,
            mesh: self.mesh,
            link: self.link.text.clone(),
            settings_file: self.paths.settings_path().display().to_string(),
            volume_log: self.paths.db_path().display().to_string(),
            export_dir: self.paths.exports_dir.display().to_string(),
        }
    }

    /// The status rows of the report, from the belt figures `st`.
    fn report_status(&self, st: &BeltState) -> ReportStatus {
        let p = &self.pipe;
        let unit = self.settings.units;
        let u = unit.name();
        let len = |mm: f64| length_text(mm, unit, None);
        ReportStatus {
            speed_row: self.speed_row(st),
            direction_row: without_symbols(&format!(
                "{}  ·  {}",
                st.direction.value, st.direction.sub
            )),
            centre_row: self.centre_row(),
            limits_row: format!(
                "wander {}  ·  wobble {} {u}  ·  reference {} {u} from the sensor row",
                len(p.track.max_mm),
                len(p.track.wobble_mm),
                len(p.track.ref_mm)
            ),
            total_row: format!(
                "{} {} since {}  ·  {} live",
                st.total.value,
                st.total.unit,
                p.integrator.total_since.format("%H:%M"),
                fmt_hms(p.integrator.total_live_s)
            ),
            source_row: self.link.text.clone(),
            log_row: self.log_row(),
        }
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
        sheets(
            &f,
            s,
            &p.filter_settings,
            &self.sheet_context(),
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

    /// The five sheets of `period` as they are `now` and the workbook to write them to in the
    /// export folder. The caller writes it and says so with `WorkbookWritten`.
    pub(crate) fn export_workbook(
        &self,
        period: &str,
        now: f64,
        wall: NaiveDateTime,
    ) -> Result<WorkbookJob, String> {
        let period = known_period(period)?;
        let name = stamp_name(&format!("workbook_{}", period.file_part()), wall, "xlsx");
        Ok(WorkbookJob {
            sheets: self.period_sheets(period, now, wall),
            path: self.paths.exports_dir.join(name),
        })
    }

    /// An event for the workbook at `path`, now that it is written.
    pub(crate) fn workbook_written(&mut self, path: &Path, wall: NaiveDateTime) {
        let name = path.file_name().unwrap_or_default().to_string_lossy();
        self.event("export", &name, wall);
    }

    /// The throughput report of `period`: the page as it is `now` and the files to write in the
    /// export folder. The caller writes them and says so with `ReportWritten`.
    pub(crate) fn export_report(
        &self,
        period: &str,
        now: f64,
        wall: NaiveDateTime,
    ) -> Result<ReportJob, String> {
        let period = known_period(period)?;
        let p = &self.pipe;
        let s = &self.settings;
        let f = self.period_figures(period, wall);
        let t0 = f.t0.unwrap_or(f.t1);
        let bucket = report_bucket(t0, f.t1);
        // The period's minutes, the running one included, bucketed as the volume log buckets.
        let period_log = VolumeLog {
            rows: f.rows.clone(),
            version: 0,
        };
        let st = belt_state(p, now, s.units, s.time_base, wall);
        let svg = report_svg(&ReportInput {
            figures: &f,
            buckets: &period_log.bucket_rows(t0, f.t1, bucket),
            bucket,
            settings: s,
            ctx: &self.sheet_context(),
            density: p.density_kgm3,
            speed_used_mms: p.speed.used(),
            unit: s.units,
            tb: s.time_base,
            now: wall,
            status: self.report_status(&st),
        });
        let prefix = format!("report_{}", period.file_part());
        let path = |ext| self.paths.exports_dir.join(stamp_name(&prefix, wall, ext));
        Ok(ReportJob {
            svg,
            pdf: path("pdf"),
            png: path("png"),
        })
    }

    /// An event for the report whose PDF is `pdf`, now that both its files are written.
    pub(crate) fn report_written(&mut self, pdf: &Path, wall: NaiveDateTime) {
        let base = pdf.file_stem().unwrap_or_default().to_string_lossy();
        self.event("export", &format!("{base}.*"), wall);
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

/// `text` without the direction symbols, which the report's font does not have.
fn without_symbols(text: &str) -> String {
    ["▲ ", "▼ ", "■ "]
        .iter()
        .fold(text.to_string(), |t, symbol| t.replace(symbol, ""))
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

#[cfg(test)]
mod tests {
    use chrono::NaiveDate;
    use clap::Parser;
    use mining_sentry_core::settings::Settings;

    use super::*;
    use crate::args::Args;
    use crate::logging::Logger;
    use crate::store::StoreHandle;

    #[test]
    fn the_report_has_no_direction_symbols() {
        assert_eq!(
            without_symbols("▲ FORWARD  ·  along the belt"),
            "FORWARD  ·  along the belt"
        );
        assert_eq!(without_symbols("■ STOPPED"), "STOPPED");
        assert_eq!(without_symbols("▼ REVERSE"), "REVERSE");
    }

    #[test]
    fn the_status_rows_of_an_idle_engine() {
        let dir = std::env::temp_dir().join(format!("mining-sentry-status-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let paths = AppPaths {
            exe_dir: dir.clone(),
            data_dir: dir.join("data"),
            exports_dir: dir.join("exports"),
            fallback: false,
        };
        let engine = Engine::new(
            Settings::default(),
            &Args::try_parse_from(["MiningSentry"]).unwrap(),
            paths,
            StoreHandle::disabled(),
            Logger::open(&dir.join("test.log")),
            None,
        );
        let wall = NaiveDate::from_ymd_opt(2026, 12, 24)
            .unwrap()
            .and_hms_opt(10, 0, 0)
            .unwrap();
        let s = &engine.settings;
        let st = belt_state(&engine.pipe, 10.0, s.units, s.time_base, wall);
        let since = engine.pipe.integrator.total_since.format("%H:%M");
        assert_eq!(
            engine.report_status(&st),
            ReportStatus {
                speed_row: "MANUAL  ·  — mm/h  ·  measured —".to_string(),
                direction_row: "—  ·  no moving load seen".to_string(),
                centre_row: "no load".to_string(),
                limits_row: "wander 50  ·  wobble 30 mm  ·  reference 0 mm from the sensor row"
                    .to_string(),
                total_row: format!("0 L since {since}  ·  0:00:00 live"),
                source_row: engine.link.text.clone(),
                log_row: "0 minutes  ·  mining_sentry.db".to_string(),
            }
        );
        drop(engine);
        let _ = fs::remove_dir_all(&dir);
    }
}
