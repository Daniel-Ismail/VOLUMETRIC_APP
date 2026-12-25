//! The window's place in `data/window.json`: read at the start, used when it still fits a
//! connected monitor, and written while the window is moved or resized and at the exit.
//!
//! All figures are physical pixels. The place kept is always that of the normal window; that
//! it was maximised is a flag beside it.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

use crate::settings_file::write_json;

/// The record is written at most this often while the window changes.
pub const SAVE_INTERVAL: Duration = Duration::from_secs(2);
/// The smallest window (px), as in `tauri.conf.json`.
const MIN_SIZE: (u32, u32) = (1280, 720);
/// The strip at the top of the window that holds the title bar (px), by which it is dragged.
const TITLE_STRIP: u32 = 40;
/// This much of the strip's width (px) must lie on one monitor.
const TITLE_WIDTH_MIN: i64 = 100;
/// And this much of its height (px): half the strip, as snapping and rounding can put the top of
/// a window a little above the monitor.
const TITLE_HEIGHT_MIN: i64 = 20;

/// Where the normal window is: its outer position, its inner size (px), and whether it is
/// maximised from there.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct WindowRecord {
    pub x: i32,
    pub y: i32,
    pub w: u32,
    pub h: u32,
    pub maximised: bool,
}

/// The record in the file at `path`; None when the file is missing or is not a record.
pub fn load(path: &Path) -> Option<WindowRecord> {
    serde_json::from_slice(&fs::read(path).ok()?).ok()
}

/// Writes the record to the file at `path`, atomically as the settings file.
pub fn save(path: &Path, r: &WindowRecord) -> io::Result<()> {
    write_json(path, r)
}

/// The window is not below its smallest size, and its title bar can be grabbed: of its top
/// 40 px, 100 px of the width and 20 px of the height lie on one of `monitors` (x, y, width,
/// height).
pub fn fits(r: &WindowRecord, monitors: &[(i32, i32, u32, u32)]) -> bool {
    let shared = |a: i32, a_len: u32, b: i32, b_len: u32| {
        let (a, b) = (i64::from(a), i64::from(b));
        (a + i64::from(a_len)).min(b + i64::from(b_len)) - a.max(b)
    };
    r.w >= MIN_SIZE.0
        && r.h >= MIN_SIZE.1
        && monitors.iter().any(|&(x, y, w, h)| {
            shared(r.x, r.w, x, w) >= TITLE_WIDTH_MIN
                && shared(r.y, TITLE_STRIP, y, h) >= TITLE_HEIGHT_MIN
        })
}

/// `r` for these monitors: a window larger than every one of them (from another screen) is cut
/// to the size of the largest, though not below the smallest window, and lies within it as far
/// as it can, its title bar in any case. Any other record stays as it is.
pub fn fitted(r: WindowRecord, monitors: &[(i32, i32, u32, u32)]) -> WindowRecord {
    let area = |&(_, _, w, h): &(i32, i32, u32, u32)| u64::from(w) * u64::from(h);
    let Some(&largest) = monitors.iter().max_by_key(|m| area(m)) else {
        return r;
    };
    if monitors.iter().any(|&(_, _, w, h)| r.w <= w && r.h <= h) {
        return r;
    }
    let (x, y, w, h) = largest;
    let cut = |len: u32, room: u32, least: u32| if len > room { room.max(least) } else { len };
    let within = |at: i32, len: u32, start: i32, room: u32| {
        let last = start.saturating_add_unsigned(room.saturating_sub(len));
        at.clamp(start, last)
    };
    let (new_w, new_h) = (cut(r.w, w, MIN_SIZE.0), cut(r.h, h, MIN_SIZE.1));
    WindowRecord {
        x: within(r.x, new_w, x, w),
        y: within(r.y, new_h, y, h),
        w: new_w,
        h: new_h,
        maximised: r.maximised,
    }
}

/// Follows the window and keeps its record on the disk.
#[derive(Debug)]
pub struct WindowTracker {
    path: PathBuf,
    /// The place of the normal window (its flag is never set).
    place: Option<WindowRecord>,
    /// The normal place before `place`.
    before: Option<WindowRecord>,
    maximised: bool,
    /// The record that needs no write: what the file holds, or the default place the window
    /// started at.
    saved: Option<WindowRecord>,
    /// The last write, or the last try.
    tried_at: Option<Instant>,
}

impl WindowTracker {
    /// A tracker for the file at `path` that starts from `start`, the record in it. Without one
    /// the window is at its default place: the first place seen counts as saved, so the file
    /// stays as it is until the window is moved or resized.
    pub fn new(path: PathBuf, start: Option<WindowRecord>) -> WindowTracker {
        WindowTracker {
            path,
            place: start.map(normal),
            before: None,
            maximised: start.is_some_and(|r| r.maximised),
            saved: start,
            tried_at: None,
        }
    }

    /// Takes the window as it is after a move or a resize. A window without a size (a minimised
    /// one) is left out. The place of a maximised window is not taken either; Windows tells
    /// its new position before the state, so a normal place equal to the maximised one gives
    /// way to the one before.
    pub fn seen(&mut self, now: WindowRecord) {
        if now.w == 0 || now.h == 0 {
            return;
        }
        let place = Some(normal(now));
        if now.maximised {
            if self.place == place {
                self.place = self.before;
            }
        } else if self.place != place {
            if self.place.is_none() {
                self.saved = place;
            }
            self.before = self.place;
            self.place = place;
        }
        self.maximised = now.maximised;
    }

    /// The record to keep; None before the normal window was seen.
    pub fn record(&self) -> Option<WindowRecord> {
        self.place.map(|place| WindowRecord {
            maximised: self.maximised,
            ..place
        })
    }

    /// Writes the record when it changed and the last write is [`SAVE_INTERVAL`] ago; true when
    /// it was written.
    pub fn save_due(&mut self, now: Instant) -> io::Result<bool> {
        let waiting = self
            .tried_at
            .is_some_and(|t| now.saturating_duration_since(t) < SAVE_INTERVAL);
        if waiting || self.record() == self.saved {
            return Ok(false);
        }
        self.tried_at = Some(now);
        self.save_now()?;
        Ok(true)
    }

    /// Writes the record at once when it changed.
    pub fn save_now(&mut self) -> io::Result<()> {
        if let Some(record) = self.record()
            && Some(record) != self.saved
        {
            save(&self.path, &record)?;
            self.saved = Some(record);
        }
        Ok(())
    }
}

/// `r` without the maximised flag.
fn normal(r: WindowRecord) -> WindowRecord {
    WindowRecord {
        maximised: false,
        ..r
    }
}
