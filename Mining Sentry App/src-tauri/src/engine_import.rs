//! Import of the Python viewer's files: its settings with the tare, and its volume history.

use std::collections::BTreeSet;
use std::fs;
use std::path::Path;

use chrono::NaiveDateTime;
use mining_sentry_core::flow::MinuteRow;
use mining_sentry_core::viewer_files::{minutes_from_viewer_csv, settings_patch_from_viewer};
use serde_json::Value;

use crate::engine::Engine;
use crate::sources::SourceKind;

/// A volume log the engine has read for an import, for the caller to store its minutes.
#[derive(Debug, Clone, PartialEq)]
pub struct HistoryImport {
    /// The file.
    pub name: String,
    /// The minutes to store.
    pub rows: Vec<MinuteRow>,
    /// What they add to the total since a start: volume (m³) and counted seconds.
    total: Option<(NaiveDateTime, f64, f64)>,
    /// The start of the volume history when the file was read.
    vlog_starts: u64,
    /// The answer once they are stored.
    reply: String,
}

/// The name of the file at `path` and its text.
fn read_file(path: &str) -> Result<(String, String), String> {
    let path = Path::new(path);
    let name = path.file_name().map_or_else(
        || path.display().to_string(),
        |n| n.to_string_lossy().into_owned(),
    );
    match fs::read_to_string(path) {
        Ok(text) => Ok((name, text)),
        Err(e) => Err(format!("could not read {name}: {e}")),
    }
}

impl Engine {
    /// Takes over the settings and the tare of the viewer's settings file at `path`: every
    /// value checked and followed as a settings patch, the tare per resolution where it is of
    /// this number of sensors. What is not taken stays as it was and is told in the log, a
    /// tare also in the tare terminal. The file is saved once; the reply counts the settings
    /// taken and names the resolutions of the tare, taken or not.
    pub(crate) fn import_viewer_settings(
        &mut self,
        path: &str,
        now: f64,
        wall: NaiveDateTime,
    ) -> Result<String, String> {
        let (name, text) = read_file(path)?;
        let mut patch =
            settings_patch_from_viewer(&text).map_err(|error| format!("{name}: {error}"))?;
        let (tare, count) = match patch.as_object_mut() {
            Some(keys) => (keys.remove("tare").unwrap_or(Value::Null), keys.len()),
            None => (Value::Null, 0),
        };

        let before = self.settings.clone();
        let rejected = self.take_patch(&patch, now, wall);
        if !rejected.is_empty() {
            self.log
                .warn(&format!("{name}: not taken: {}", rejected.join(", ")));
        }
        let mut reply = format!("took {} settings", count - rejected.len());
        let taken = self.pipe.tare_take(&tare);
        for res in &taken {
            reply.push_str(&format!(" · tare {res}x{res}"));
        }
        if !taken.is_empty() {
            self.settings.tare = self.pipe.tare.to_json();
        }
        let n = self.pipe.n;
        for key in tare.as_object().into_iter().flat_map(|t| t.keys()) {
            if key.trim().parse().is_ok_and(|res| taken.contains(&res)) {
                continue;
            }
            reply.push_str(&format!(
                " · tare {key}x{key} skipped: does not fit {n} sensors"
            ));
            let line = format!("! tare {key}x{key} of {name} skipped: does not fit {n} sensors");
            self.log.warn(&line);
            self.tare_line(&line, wall);
        }
        if self.settings != before {
            self.save_settings();
        }
        self.event("settings", &format!("imported {name} · {reply}"), wall);
        Ok(reply)
    }

    /// Reads the viewer's volume log at `path` for an import: its minutes that are not stored
    /// yet. The caller stores them and says so with `HistoryStored`.
    pub(crate) fn import_viewer_history(
        &self,
        path: &str,
        wall: NaiveDateTime,
    ) -> Result<HistoryImport, String> {
        let (name, text) = read_file(path)?;
        let (mut rows, skipped) = minutes_from_viewer_csv(&text, wall);
        if rows.is_empty() && skipped.malformed > 0 && skipped.future == 0 {
            return Err(format!("{name}: not a volume history"));
        }
        let found = rows.len();
        // The minutes go to the database whatever the source: they are real ones.
        let Some(db) = self.db.as_ref().filter(|_| self.store_serial.is_enabled()) else {
            return Err("the database is not open: nothing is imported".into());
        };
        if let Some(first) = rows.first() {
            let mut held: BTreeSet<NaiveDateTime> = db
                .load_minutes(first.minute)
                .map_err(|e| format!("could not read the volume history: {e}"))?
                .iter()
                .map(|r| r.minute)
                .collect();
            if !self.simulated() {
                // The last ones may still be on their way to the database.
                held.extend(self.vlog.rows.iter().map(|r| r.minute));
            }
            rows.retain(|r| !held.contains(&r.minute));
        }
        let total = match self.settings.total_since {
            Some(since) if !rows.is_empty() && !self.simulated() => {
                let (m3, live_s) = db
                    .sum_change(since, &rows)
                    .map_err(|e| format!("could not read the total: {e}"))?;
                Some((since, m3, live_s))
            }
            _ => None,
        };
        let reply = format!(
            "added {} minutes · {} already stored · {skipped}",
            rows.len(),
            found - rows.len()
        );
        Ok(HistoryImport {
            name,
            rows,
            total,
            vlog_starts: self.vlog_starts,
            reply,
        })
    }

    /// Takes the minutes of `import`, now that they are in the database, into the volume history
    /// and the counted total, unless a simulated source runs. The total is then the one the next
    /// connect reads from the database.
    pub(crate) fn history_stored(&mut self, import: HistoryImport, wall: NaiveDateTime) -> String {
        if !import.rows.is_empty() && !self.simulated() {
            if import.vlog_starts != self.vlog_starts {
                // A connect in between read the database, with or without the minutes.
                self.reset_history(SourceKind::Serial, wall);
                self.restore_total(Some(SourceKind::Serial), wall);
            } else {
                if let Some((since, m3, live_s)) = import.total
                    && self.settings.total_since == Some(since)
                {
                    let it = &mut self.pipe.integrator;
                    let before = it.total_mm3;
                    it.restore(before + m3 * 1e9, it.total_live_s + live_s, since);
                    // No second's row carries the imported volume.
                    self.last_total_mm3 += it.total_mm3 - before;
                }
                self.vlog.load(import.rows, wall);
            }
        }
        let text = format!("imported {} · {}", import.name, import.reply);
        self.event("settings", &text, wall);
        import.reply
    }
}
