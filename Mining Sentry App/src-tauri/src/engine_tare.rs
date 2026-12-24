//! The tare: the test that measures the empty belt, its log lines, and the edits of the
//! tare by hand, each saved to the settings file.

use chrono::NaiveDateTime;
use mining_sentry_core::tare::{TareTest, TestMode};
use mining_sentry_core::units::length_text;

use crate::engine::{Engine, TARE_LOG_LINES, TareRun};
use crate::sources::SourceKind;

impl Engine {
    /// A line for the tare terminal, stamped with the time.
    pub(crate) fn tare_line(&mut self, msg: &str, wall: NaiveDateTime) {
        self.tare_text(format!("{}  {msg}", wall.format("%H:%M:%S")));
    }

    /// A line for the tare terminal as it is, without a time stamp (the settings file's
    /// messages, as the viewer appends them).
    pub(crate) fn tare_text(&mut self, line: String) {
        if self.tare_log.len() == TARE_LOG_LINES {
            self.tare_log.pop_front();
        }
        self.tare_log.push_back(line);
    }

    /// Ends a tare test that is due: the lines per sensor and the result go to the terminal.
    pub(crate) fn tare_check(&mut self, now: f64, wall: NaiveDateTime) {
        let Some(test) = &self.pipe.tare_test else {
            return;
        };
        if !test.done(now) {
            return;
        }
        let lines = self.tare_summary_lines(test);
        let before = self.pipe.tare.clone();
        let Some(result) = self.pipe.tare_check(now) else {
            return;
        };
        self.tare_run = None;
        self.set_empty(false);
        let changed = self.pipe.tare != before;
        if changed {
            for line in &lines {
                self.tare_line(line, wall);
            }
            self.tare_saved();
        }
        self.tare_line(&result, wall);
        self.event("tare", &result, wall);
        let tone = if changed { "ok" } else { "warn" };
        self.toast(&result, tone);
    }

    /// The viewer's tare log line per sensor of a finished test.
    fn tare_summary_lines(&self, test: &TareTest) -> Vec<String> {
        let unit = self.settings.units;
        let u = unit.name();
        let dec = unit.spec().dec + 1;
        test.summary()
            .iter()
            .map(|s| {
                let res = s.res;
                if s.frames < mining_sentry_core::tare::MIN_FRAMES {
                    let old = self
                        .pipe
                        .tare
                        .for_resolution(res)
                        .zones
                        .iter()
                        .any(Option::is_some);
                    let what = if old { "kept the old tare" } else { "not set" };
                    return format!("{res}x{res} S{}: no frames · {what}", s.sensor + 1);
                }
                let avg = s
                    .mean_mm
                    .map_or("—".to_string(), |m| length_text(m, unit, None));
                let sd = s
                    .sigma_mm
                    .map_or("—".to_string(), |m| length_text(m, unit, Some(dec)));
                let unset = if s.unset > 0 {
                    format!(" · {} zones unset", s.unset)
                } else {
                    String::new()
                };
                format!(
                    "{res}x{res} S{} avg {avg} {u} · σ {sd} · {} frames · {} dropped{unset}",
                    s.sensor + 1,
                    s.frames,
                    s.dropped
                )
            })
            .collect()
    }

    /// The tare changed: into the settings file.
    pub(crate) fn tare_saved(&mut self) {
        self.settings.tare = self.pipe.tare.to_json();
        self.settings.tare_on = self.pipe.tare_on;
        self.save_settings();
    }

    /// The simulated belt runs empty during a tare test.
    pub(crate) fn set_empty(&self, on: bool) {
        if let (Some(reader), Some(SourceKind::Demo)) = (&self.reader, self.kind) {
            reader.set_empty(on);
        }
    }

    /// Starts a tare test; frames still waiting belong to the time before it.
    pub(crate) fn tare_start(&mut self, mode: TestMode, now: f64, wall: NaiveDateTime) -> String {
        self.drain_reader(now);
        self.pipe.tare_start(mode, now);
        self.tare_run = Some(TareRun { mode, t0: now });
        self.set_empty(true);
        let what = match mode {
            TestMode::Seconds(s) => {
                self.settings.tare_duration = s;
                self.settings.tare_duration_mode =
                    mining_sentry_core::settings::DurationMode::Seconds;
                format!("{s} s")
            }
            TestMode::Frames(k) => {
                self.settings.tare_duration = f64::from(k);
                self.settings.tare_duration_mode =
                    mining_sentry_core::settings::DurationMode::Frames;
                format!("{k} frames per sensor")
            }
        };
        self.save_settings();
        let text = format!("> TARE TEST {what} · keep the belt EMPTY");
        self.tare_line(&text, wall);
        text
    }

    /// Sets one zone's tare; the reply is the terminal line.
    pub(crate) fn tare_edit(&mut self, sensor: usize, zone: usize, mm: Option<f32>) -> String {
        let res = self.pipe.res;
        if sensor >= self.pipe.n || zone >= res * res {
            return "! no such zone".into();
        }
        let unit = self.settings.units;
        let u = unit.name();
        let (r, c) = (zone / res + 1, zone % res + 1);
        if let Some(v) = mm
            && !(10.0..=10000.0).contains(&v)
        {
            let fmt = |mm: f64| mining_sentry_core::status::fmt_in(mm, unit);
            return format!(
                "! '{}' is not a distance ({}..{} {u})",
                fmt(f64::from(v)),
                fmt(10.0),
                fmt(10000.0)
            );
        }
        self.pipe.tare_edit(sensor, zone, mm);
        self.tare_saved();
        let val = match mm {
            None => "not set (belt height)".to_string(),
            Some(v) => format!("{} {u}", length_text(f64::from(v), unit, None)),
        };
        format!("S{} R{r} C{c} = {val}", sensor + 1)
    }
}
