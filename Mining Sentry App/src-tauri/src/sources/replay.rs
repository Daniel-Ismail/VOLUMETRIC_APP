//! The replay of a recording (viewer `ReplaySource`): the frames file played at its own pace,
//! as if the board were sending it.

use std::io;
use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use crossbeam_channel::Sender;
use mining_sentry_core::parser::{Event, Frame};
use mining_sentry_core::recording::{
    finished_text, parse_replay_header, parse_replay_row, replay_title, replay_wait,
};

use super::{Clock, ReaderMsg, Source, SourceKind, link, send, wait};

/// The reason shown for a file that is not the frames file of a recording.
const NOT_A_RECORDING: &str = "not a recording";

/// The frames file of a recording.
pub struct ReplaySource {
    path: PathBuf,
}

impl ReplaySource {
    pub fn new(path: impl Into<PathBuf>) -> ReplaySource {
        ReplaySource { path: path.into() }
    }
}

/// The operating system's reason as the viewer shows it (C `strerror` wording, without
/// Rust's "(os error N)").
fn os_error_text(e: &io::Error) -> String {
    match e.kind() {
        io::ErrorKind::NotFound => "No such file or directory".into(),
        io::ErrorKind::PermissionDenied => "Permission denied".into(),
        _ => {
            let text = e.to_string();
            match text.rfind(" (os error ") {
                Some(i) => text[..i].to_string(),
                None => text,
            }
        }
    }
}

/// The console lines the board would have sent for `frame`.
fn frame_lines(frame: &Frame) -> Vec<String> {
    let res = usize::from(frame.res).max(1);
    let mut lines = Vec::with_capacity(res + 2);
    lines.push(" SENSOR MATRIX ".to_string());
    lines.push(format!("Sensor {} results:", frame.sensor));
    for row in frame.values.chunks(res) {
        lines.push(row.iter().map(|v| format!("{:5} ", *v as i64)).collect());
    }
    lines
}

/// How a replay ended.
enum End {
    Played(u64),
    Failed(String),
    Stopped,
}

impl ReplaySource {
    fn play(&self, tx: &Sender<ReaderMsg>, stop: &AtomicBool) -> End {
        let bytes = match std::fs::read(&self.path) {
            Ok(b) => b,
            Err(e) => return End::Failed(os_error_text(&e)),
        };
        let mut lines = bytes.split(|&b| b == b'\n');
        // Strict UTF-8, as the viewer opens the file: a byte that is not UTF-8 ends the replay.
        let header = lines.next().map(std::str::from_utf8);
        match header {
            Some(Ok(h)) if parse_replay_header(h).is_some() => {}
            _ => return End::Failed(NOT_A_RECORDING.into()),
        }
        let mut prev = None;
        let mut count = 0u64;
        for line in lines {
            if stop.load(Ordering::Relaxed) {
                return End::Stopped;
            }
            let Ok(line) = std::str::from_utf8(line) else {
                return End::Failed(NOT_A_RECORDING.into());
            };
            let Some((t, frame)) = parse_replay_row(line) else {
                continue;
            };
            if wait(stop, replay_wait(prev, t)) {
                return End::Stopped;
            }
            prev = Some(t);
            for text in frame_lines(&frame) {
                if !send(tx, ReaderMsg::Raw(text)) {
                    return End::Stopped;
                }
            }
            if !send(tx, ReaderMsg::Event(Event::Frame(frame), Clock::now())) {
                return End::Stopped;
            }
            count += 1;
        }
        if stop.load(Ordering::Relaxed) {
            End::Stopped
        } else {
            End::Played(count)
        }
    }
}

impl Source for ReplaySource {
    fn kind(&self) -> SourceKind {
        SourceKind::Replay
    }

    fn run(self: Box<Self>, tx: Sender<ReaderMsg>, stop: Arc<AtomicBool>, _empty: Arc<AtomicBool>) {
        let title = replay_title(&self.path.to_string_lossy());
        if !send(
            &tx,
            link(format!("REPLAY \u{b7} {title}"), true, false, true),
        ) {
            return;
        }
        match self.play(&tx, &stop) {
            End::Played(count) => {
                send(&tx, ReaderMsg::Finished);
                send(&tx, link(finished_text(count), true, false, true));
            }
            End::Failed(why) => {
                send(
                    &tx,
                    link(
                        format!("REPLAY \u{b7} {why} \u{b7} {title}"),
                        false,
                        false,
                        true,
                    ),
                );
                send(&tx, ReaderMsg::Finished);
            }
            // The viewer ends a stopped replay without a word.
            End::Stopped => {}
        }
    }
}
