//! Recording: the frames as they arrive and a row of key figures a second, into two CSV
//! files in the recordings folder, with the recording's row in the store.

use std::fs::File;
use std::io::{BufWriter, ErrorKind};
use std::path::{Path, PathBuf};

use chrono::NaiveDateTime;
use mining_sentry_core::parser::Frame;
use mining_sentry_core::recording::{KpiRowInput, Recorder, frames_header, kpi_header};

use crate::engine::Engine;
use crate::store::{RecordingRow, StoreMsg};

/// A recording in progress: the counters and its two open files.
pub(crate) struct Recording {
    pub(crate) rec: Recorder,
    frames: csv::Writer<BufWriter<File>>,
    kpi: csv::Writer<BufWriter<File>>,
    pub(crate) files: [PathBuf; 2],
    id: i64,
}

impl Engine {
    pub(crate) fn record_frame(&mut self, frame: &Frame, t: f64, wall: NaiveDateTime) {
        let Some(r) = &mut self.rec else {
            return;
        };
        let row = r.rec.frame_row(frame, t, wall);
        let mut result = r.frames.write_record(&row).map_err(|e| e.to_string());
        if result.is_ok() && r.rec.flush_due(t) {
            result = flush(r).map_err(|e| e.to_string());
        }
        if let Err(e) = result {
            self.recording_failed(&e, wall);
        }
    }

    pub(crate) fn record_kpis(&mut self, now: f64, wall: NaiveDateTime) {
        if self.rec.is_none() {
            return;
        }
        let live = self.live_figures(now);
        let p = &self.pipe;
        let m = &p.motion;
        let fresh_m = m.fresh(now);
        let input = KpiRowInput {
            peak_mm: p.kpis.peak_mm,
            mean_mm: p.kpis.mean_mm,
            occ_pct: p.kpis.occ_pct,
            vol_mm3: p.kpis.vol_mm3,
            flow_mm3s: live.flow_mm3s,
            total_mm3: p.integrator.total_mm3,
            speed_used: p.speed.used(),
            speed_meas: live.measured_mms,
            direction: if fresh_m {
                m.label().to_string()
            } else {
                String::new()
            },
            centre_mm: live.offset_mm,
            track_state: p.track.state.name().to_string(),
            paused: p.paused,
            fresh: p.fresh,
        };
        let Some(r) = self.rec.as_mut() else {
            return;
        };
        let row = r.rec.kpi_row(&input, now, wall);
        let result = r.kpi.write_record(&row).map_err(|e| e.to_string());
        let result = result.and_then(|_| flush(r).map_err(|e| e.to_string()));
        if let Err(e) = result {
            self.recording_failed(&e, wall);
        }
    }

    /// A write failed: the recording ends itself.
    fn recording_failed(&mut self, error: &str, wall: NaiveDateTime) {
        self.log.error(&format!("recording stopped: {error}"));
        let _ = self.stop_recording(wall);
        self.toast(&format!("recording stopped: {error}"), "bad");
    }

    /// Starts a recording in the recordings folder; with one running, its frames file.
    pub(crate) fn start_recording(
        &mut self,
        now: f64,
        wall: NaiveDateTime,
    ) -> Result<String, String> {
        if let Some(r) = &self.rec {
            return Ok(r.files[0].display().to_string());
        }
        let fail = |e: &dyn std::fmt::Display| format!("could not start the recording: {e}");
        let dir = self.paths.recordings_dir();
        std::fs::create_dir_all(&dir).map_err(|e| fail(&e))?;
        let rec = Recorder::new(wall, now);
        let names = rec.file_names();
        let files = [dir.join(&names[0]), dir.join(&names[1])];
        let open = |path: &PathBuf, header: Vec<String>| -> Result<_, String> {
            let file = File::create(path).map_err(|e| fail(&e))?;
            let mut w = csv::WriterBuilder::new()
                .terminator(csv::Terminator::CRLF)
                .from_writer(BufWriter::new(file));
            w.write_record(&header).map_err(|e| fail(&e))?;
            w.flush().map_err(|e| fail(&e))?;
            Ok(w)
        };
        let frames = open(&files[0], frames_header())?;
        let kpi = open(&files[1], kpi_header())?;
        let id = self.recording_id();
        self.store.send(StoreMsg::RecordingStart(RecordingRow {
            id,
            started: wall,
            stopped: None,
            title: rec.name.clone(),
            path: files[0].display().to_string(),
            frames: 0,
        }));
        self.log
            .info(&format!("recording started: {}", files[0].display()));
        self.event("recording", &names[0], wall);
        let path = files[0].display().to_string();
        self.rec = Some(Recording {
            rec,
            frames,
            kpi,
            files,
            id,
        });
        Ok(path)
    }

    /// The id of a new recording: past those in the database and those of this run.
    fn recording_id(&mut self) -> i64 {
        let db_next = self
            .db
            .as_ref()
            .and_then(|db| db.next_recording_id().ok())
            .unwrap_or(1);
        let id = db_next.max(self.next_rec_id);
        self.next_rec_id = id + 1;
        id
    }

    /// Stops the recording: both files flushed and closed; the reply names them.
    pub(crate) fn stop_recording(&mut self, wall: NaiveDateTime) -> Result<String, String> {
        let Some(mut r) = self.rec.take() else {
            return Err("no recording is running".into());
        };
        let flushed = flush(&mut r);
        self.store.send(StoreMsg::RecordingStop {
            id: r.id,
            stopped: wall,
            frames: r.rec.frames,
        });
        let names = r.rec.file_names();
        self.log.info(&format!(
            "recording stopped: {} frames, {}",
            r.rec.frames,
            r.files[0].display()
        ));
        let text = format!("recording stopped · {} frames", r.rec.frames);
        self.event("recording", &text, wall);
        flushed.map_err(|e| format!("could not save the recording: {e}"))?;
        Ok(format!("recording saved  ·  {}  +  {}", names[0], names[1]))
    }

    /// Deletes the finished recording `id`: its frames file, the key figures beside it and
    /// its row. A file already gone is not an error; one that cannot be deleted keeps the row.
    pub(crate) fn delete_recording(
        &mut self,
        id: i64,
        wall: NaiveDateTime,
    ) -> Result<String, String> {
        if self.rec.as_ref().is_some_and(|r| r.id == id) {
            return Err("the recording is still running".into());
        }
        let rows = match &self.db {
            Some(db) => db
                .recordings()
                .map_err(|e| format!("could not read the recordings: {e}"))?,
            None => Vec::new(),
        };
        let row = rows
            .into_iter()
            .find(|r| r.id == id)
            .ok_or_else(|| format!("no recording {id}"))?;
        let twin = row.path.strip_suffix("_frames.csv");
        let twin = twin.map(|stem| format!("{stem}_kpi.csv"));
        for path in std::iter::once(row.path).chain(twin) {
            remove_file(Path::new(&path))
                .map_err(|e| format!("could not delete the recording: {e}"))?;
        }
        // Recordings are only listed for the serial port, whatever the source is now.
        self.store_serial.send(StoreMsg::RecordingDelete(id));
        let text = format!("recording {id} deleted");
        self.log.info(&text);
        self.event("recording", &text, wall);
        Ok(text)
    }
}

/// Deletes the file at `path`; none there is fine.
fn remove_file(path: &Path) -> std::io::Result<()> {
    match std::fs::remove_file(path) {
        Err(e) if e.kind() != ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}

/// Writes both files of a recording through to the disk cache.
fn flush(r: &mut Recording) -> std::io::Result<()> {
    r.frames.flush()?;
    r.kpi.flush()
}
