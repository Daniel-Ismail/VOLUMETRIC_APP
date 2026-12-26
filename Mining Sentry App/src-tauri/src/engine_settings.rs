//! Settings patches from the interface: each key checked as the settings file is read, the
//! pipeline following every value that changed, the file saved once.

use chrono::NaiveDateTime;
use mining_sentry_core::filter::FilterSettings;
use serde_json::{Map, Value};

use crate::engine::{Engine, FLASH_MODE_S, SettingsReply};

/// The settings-file keys a patch never changes: the tare has its own commands, the start of
/// the total follows its resets, the moment of the daily reset follows its changes, and the
/// version is the file's.
const PROTECTED_KEYS: [&str; 4] = [
    "tare",
    "total_since",
    "daily_reset_since",
    "settings_version",
];

impl Engine {
    /// Gives the pipeline and the simulated belt a new belt height and spacing; false when the
    /// pipeline refuses them.
    pub(crate) fn apply_geometry(&mut self, h_mm: f64, spacing_mm: f64) -> bool {
        self.pipe.set_geometry(h_mm, spacing_mm);
        let geo = &self.pipe.geo;
        if (geo.h_mm, geo.spacing_mm) != (h_mm, spacing_mm) {
            return false;
        }
        if let Some(demo) = &self.demo_geo
            && !demo.set(self.pipe.n, self.pipe.res, h_mm, spacing_mm)
        {
            self.log
                .warn("the simulated belt cannot take this geometry; it keeps the old one");
        }
        true
    }

    /// Takes the keys of `patch` (see [`Engine::take_patch`]), saves the file once with an
    /// event (when anything changed) and returns the settings with the rejected keys.
    pub(crate) fn settings_patch(
        &mut self,
        patch: &Value,
        now: f64,
        wall: NaiveDateTime,
    ) -> SettingsReply {
        let before = self.settings.clone();
        let rejected = self.take_patch(patch, now, wall);
        if self.settings != before {
            self.save_settings();
            let taken: Vec<&str> = patch
                .as_object()
                .into_iter()
                .flat_map(Map::keys)
                .map(String::as_str)
                .filter(|key| !rejected.iter().any(|r| r == key))
                .collect();
            self.event("settings", &taken.join(", "), wall);
        }
        SettingsReply {
            settings: self.settings.to_json(),
            rejected,
        }
    }

    /// Takes the keys of `patch` one by one, each as the settings file is read; a key whose
    /// value is not taken in full is rejected and leaves its stored value as it was. The
    /// [`PROTECTED_KEYS`] are always rejected. Then follows every value that changed as its own
    /// command does. Returns the rejected keys; saving is the caller's.
    pub(crate) fn take_patch(
        &mut self,
        patch: &Value,
        now: f64,
        wall: NaiveDateTime,
    ) -> Vec<String> {
        let before = self.settings.clone();
        let mut next = before.clone();
        let mut rejected = Vec::new();
        for (key, value) in patch.as_object().into_iter().flatten() {
            if PROTECTED_KEYS.contains(&key.as_str()) {
                rejected.push(key.clone());
                continue;
            }
            let mut one = Map::new();
            one.insert(key.clone(), value.clone());
            let mut trial = next.clone();
            if trial.apply_patch(&Value::Object(one)).is_empty() {
                next = trial;
            } else {
                rejected.push(key.clone());
            }
        }
        if (next.belt_height_mm, next.spacing_mm) != (before.belt_height_mm, before.spacing_mm)
            && !self.apply_geometry(next.belt_height_mm, next.spacing_mm)
        {
            next.belt_height_mm = before.belt_height_mm;
            next.spacing_mm = before.spacing_mm;
            for key in ["belt_height", "spacing"] {
                if patch.get(key).is_some() && !rejected.iter().any(|k| k == key) {
                    rejected.push(key.to_string());
                }
            }
        }
        if next.speed_mms != before.speed_mms {
            self.pipe.set_speed(next.speed_mms);
        }
        if next.speed_mode != before.speed_mode {
            let text = self.pipe.set_speed_mode(next.speed_mode, now);
            self.flash(text, FLASH_MODE_S, now);
        }
        if next.density_kgm3 != before.density_kgm3 {
            self.pipe.set_density(next.density_kgm3);
        }
        if (next.fill_mode, next.fill_around) != (before.fill_mode, before.fill_around) {
            let mut fs: FilterSettings = self.pipe.filter_settings;
            fs.fill = next.fill_mode;
            fs.around = next.fill_around;
            self.pipe.set_filter(fs);
        }
        if (next.track_max_mm, next.track_wobble_mm, next.track_ref_mm)
            != (
                before.track_max_mm,
                before.track_wobble_mm,
                before.track_ref_mm,
            )
        {
            let tr = &mut self.pipe.track;
            tr.max_mm = next.track_max_mm;
            tr.wobble_mm = next.track_wobble_mm;
            tr.ref_mm = next.track_ref_mm;
            tr.classify();
        }
        if next.avg_samples != before.avg_samples {
            self.pipe.set_avg_samples(next.avg_samples as usize);
        }
        if next.tare_on != before.tare_on {
            self.pipe.set_tare_on(next.tare_on);
        }
        if next.daily_reset != before.daily_reset {
            // Its first run is the next occurrence of the time, never the change itself.
            next.daily_reset_since = Some(wall);
        }
        self.settings = next;
        rejected
    }
}
