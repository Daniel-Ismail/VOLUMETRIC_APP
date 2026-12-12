//! The reader thread and its sources: the simulated belt, the replay of a recording, the serial
//! port retry loop and the port list.

use std::fs;
use std::path::PathBuf;
use std::time::{Duration, Instant};

use mining_sentry_core::parser::Event;
use mining_sentry_core::recording::frames_header;
use mining_sentry_core::status::LinkState;
use mining_sentry_lib::sources::{
    DemoSource, PortEntry, Reader, ReaderMsg, ReplaySource, SerialSource, SourceKind,
    clean_description, pick_default,
};

/// A scratch folder, removed when the guard is dropped.
struct Scratch(PathBuf);

impl Scratch {
    fn join(&self, name: &str) -> PathBuf {
        self.0.join(name)
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn scratch(name: &str) -> Scratch {
    let dir = std::env::temp_dir().join(format!(
        "mining-sentry-sources-{name}-{}",
        std::process::id()
    ));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    Scratch(dir)
}

fn notes(msgs: &[ReaderMsg]) -> Vec<String> {
    msgs.iter()
        .filter_map(|m| match m {
            ReaderMsg::Note(n) => Some(n.clone()),
            _ => None,
        })
        .collect()
}

/// Every message the reader delivers until `until` returns true for the messages so far or the
/// time limit passes.
fn collect(
    reader: &Reader,
    limit: Duration,
    until: impl Fn(&[ReaderMsg]) -> bool,
) -> Vec<ReaderMsg> {
    let end = Instant::now() + limit;
    let mut out = Vec::new();
    while !until(&out) {
        let left = end.saturating_duration_since(Instant::now());
        if left.is_zero() {
            break;
        }
        if let Ok(msg) = reader
            .rx()
            .recv_timeout(left.min(Duration::from_millis(50)))
        {
            out.push(msg);
        }
    }
    out
}

fn links(msgs: &[ReaderMsg]) -> Vec<LinkState> {
    msgs.iter()
        .filter_map(|m| match m {
            ReaderMsg::Link(l) => Some(l.clone()),
            _ => None,
        })
        .collect()
}

fn stop_within(reader: Reader, limit: Duration) {
    let started = Instant::now();
    reader.stop();
    assert!(
        started.elapsed() <= limit,
        "stop took {:?}",
        started.elapsed()
    );
}

#[test]
fn demo_source_delivers_frames() {
    let reader = Reader::start(Box::new(DemoSource::new(3, 8, 800.0, 300.0)));
    assert_eq!(reader.kind(), SourceKind::Demo);
    let msgs = collect(&reader, Duration::from_millis(1200), |_| false);

    match msgs.first() {
        Some(ReaderMsg::Link(l)) => {
            assert_eq!(l.text, "DEMO \u{b7} simulated belt");
            assert!(l.ok && l.demo && !l.replay);
        }
        other => panic!("first message {other:?}"),
    }
    let times: Vec<f64> = msgs
        .iter()
        .filter_map(|m| match m {
            ReaderMsg::Event(Event::Frame(f), t) => {
                assert_eq!(f.res, 8);
                assert_eq!(f.values.len(), 64);
                assert!((1..=3).contains(&f.sensor));
                Some(*t)
            }
            _ => None,
        })
        .collect();
    assert!(times.len() >= 12, "{} frames", times.len());
    assert!(times.windows(2).all(|w| w[1] >= w[0]), "{times:?}");
    assert!(times.last().unwrap() > times.first().unwrap());
    let raw: Vec<&String> = msgs
        .iter()
        .filter_map(|m| match m {
            ReaderMsg::Raw(s) => Some(s),
            _ => None,
        })
        .collect();
    assert!(raw.iter().any(|s| s.as_str() == "Sensor 1 results:"));
    assert!(raw.iter().any(|s| s.as_str() == " SENSOR MATRIX "));
    assert!(raw.iter().all(|s| !s.trim().is_empty()));

    stop_within(reader, Duration::from_millis(1500));
}

#[test]
fn demo_source_hides_the_load_while_empty() {
    let reader = Reader::start(Box::new(DemoSource::new(3, 8, 800.0, 300.0)));
    reader.set_empty(true);
    // Skip the frames that may have been made before the flag was seen.
    let _ = collect(&reader, Duration::from_millis(300), |_| false);
    let msgs = collect(&reader, Duration::from_millis(1500), |_| false);
    stop_within(reader, Duration::from_millis(1500));
    let frames: Vec<_> = msgs
        .iter()
        .filter_map(|m| match m {
            ReaderMsg::Event(Event::Frame(f), _) => Some(f),
            _ => None,
        })
        .collect();
    assert!(frames.len() >= 12);
    // Only the trough (at most 45 mm) and the rare ghost zone: the median zone of every frame
    // sees the belt.
    for f in frames {
        let mut v = f.values.clone();
        v.sort_by(f32::total_cmp);
        assert!(v[v.len() / 2] > 800.0 - 45.0 - 15.0, "{v:?}");
    }
}

fn row(t: f64, sensor: u32, base: u32) -> String {
    let mut cells = vec![
        "2026-12-09 21:30:00.000".to_string(),
        format!("{t:.3}"),
        sensor.to_string(),
        "8".to_string(),
    ];
    cells.extend((0..64).map(|i| (base + i).to_string()));
    cells.join(",")
}

#[test]
fn replay_source_plays_a_recording() {
    let dir = scratch("replay");
    let path = dir.join("x_frames.csv");
    let mut text = frames_header().join(",") + "\n";
    for (i, t) in [0.0, 0.0, 0.0, 0.0667, 0.0667, 0.0667].iter().enumerate() {
        text += &row(*t, (i % 3) as u32 + 1, 100 * (i as u32 + 1));
        text += "\r\n";
    }
    fs::write(&path, text).unwrap();

    let reader = Reader::start(Box::new(ReplaySource::new(path)));
    assert_eq!(reader.kind(), SourceKind::Replay);
    let msgs = collect(&reader, Duration::from_secs(10), |m| {
        links(m).iter().any(|l| l.text.contains("finished"))
    });
    stop_within(reader, Duration::from_millis(1500));

    let ls = links(&msgs);
    assert_eq!(
        ls.first(),
        Some(&LinkState {
            text: "REPLAY \u{b7} x".into(),
            ok: true,
            demo: false,
            replay: true
        })
    );
    let frames: Vec<_> = msgs
        .iter()
        .filter_map(|m| match m {
            ReaderMsg::Event(Event::Frame(f), _) => Some(f.clone()),
            _ => None,
        })
        .collect();
    assert_eq!(frames.len(), 6);
    for (i, f) in frames.iter().enumerate() {
        assert_eq!(usize::from(f.sensor), i % 3 + 1);
        assert_eq!(f.res, 8);
        assert_eq!(f.values[0], 100.0 * (i as f32 + 1.0));
        assert_eq!(f.values[63], 100.0 * (i as f32 + 1.0) + 63.0);
    }
    let finished = msgs
        .iter()
        .position(|m| matches!(m, ReaderMsg::Finished))
        .expect("Finished");
    let last_frame = msgs
        .iter()
        .rposition(|m| matches!(m, ReaderMsg::Event(..)))
        .unwrap();
    assert!(finished > last_frame);
    let last = ls.last().unwrap();
    assert_eq!(last.text, "REPLAY \u{b7} finished \u{b7} 6 frames");
    assert!(last.ok && last.replay);

    // The raw-data panel shows replayed frames like live ones.
    let raw: Vec<&str> = msgs
        .iter()
        .filter_map(|m| match m {
            ReaderMsg::Raw(s) => Some(s.as_str()),
            _ => None,
        })
        .collect();
    assert_eq!(raw.iter().filter(|s| **s == " SENSOR MATRIX ").count(), 6);
    assert_eq!(raw[1], "Sensor 1 results:");
    assert_eq!(raw[2], "  100   101   102   103   104   105   106   107 ");
    assert_eq!(raw.len(), 6 * 10);
}

#[test]
fn replay_source_waits_between_frames() {
    let dir = scratch("pacing");
    let path = dir.join("y_frames.csv");
    let mut text = frames_header().join(",") + "\n";
    // A gap of 0.4 s, then a jump of 100 s shortened to 1 s, then a step back that plays at once.
    for t in [0.0, 0.4, 100.4, 50.0] {
        text += &row(t, 1, 500);
        text += "\n";
    }
    fs::write(&path, text).unwrap();
    let started = Instant::now();
    let reader = Reader::start(Box::new(ReplaySource::new(path)));
    let msgs = collect(&reader, Duration::from_secs(10), |m| {
        m.iter().any(|x| matches!(x, ReaderMsg::Finished))
    });
    let took = started.elapsed();
    stop_within(reader, Duration::from_millis(1500));
    let times: Vec<f64> = msgs
        .iter()
        .filter_map(|m| match m {
            ReaderMsg::Event(Event::Frame(_), t) => Some(*t),
            _ => None,
        })
        .collect();
    assert_eq!(times.len(), 4);
    assert!(times[1] - times[0] >= 0.39, "{times:?}");
    assert!(times[2] - times[1] >= 0.99, "{times:?}");
    assert!(took >= Duration::from_millis(1390));
    assert!(took < Duration::from_secs(8), "{took:?}");
}

#[test]
fn replay_source_reports_a_bad_file() {
    let dir = scratch("bad");

    let reader = Reader::start(Box::new(ReplaySource::new(
        dir.join("missing").join("x_frames.csv"),
    )));
    let msgs = collect(&reader, Duration::from_secs(5), |m| {
        m.iter().any(|x| matches!(x, ReaderMsg::Finished))
    });
    stop_within(reader, Duration::from_millis(1500));
    let last = links(&msgs).pop().unwrap();
    assert!(last.text.starts_with("REPLAY \u{b7} "), "{}", last.text);
    assert!(last.text.ends_with(" \u{b7} x"), "{}", last.text);
    assert!(!last.text.contains("os error"), "{}", last.text);
    assert!(last.text.len() > "REPLAY \u{b7}  \u{b7} x".len());
    assert!(!last.ok);
    assert!(!msgs.iter().any(|m| matches!(m, ReaderMsg::Event(..))));

    let path = dir.join("x_frames.csv");
    fs::write(&path, "a,b\n").unwrap();
    let reader = Reader::start(Box::new(ReplaySource::new(path.clone())));
    let msgs = collect(&reader, Duration::from_secs(5), |m| {
        m.iter().any(|x| matches!(x, ReaderMsg::Finished))
    });
    stop_within(reader, Duration::from_millis(1500));
    let last = links(&msgs).pop().unwrap();
    assert_eq!(last.text, "REPLAY \u{b7} not a recording \u{b7} x");
    assert!(!last.ok);

    // A byte that is not UTF-8 ends the replay as not a recording. Every complete line before
    // the bad byte is played (the viewer, decoding in chunks of about 8 KB, loses the whole
    // chunk that holds it).
    let mut bytes = (frames_header().join(",") + "\n" + &row(0.0, 1, 10) + "\n").into_bytes();
    bytes.extend(b"2026-12-09 21:30:00.000,0.100,2,8,\xff\n");
    bytes.extend((row(0.1, 3, 10) + "\n").as_bytes());
    fs::write(&path, bytes).unwrap();
    let reader = Reader::start(Box::new(ReplaySource::new(path)));
    let msgs = collect(&reader, Duration::from_secs(5), |m| {
        m.iter().any(|x| matches!(x, ReaderMsg::Finished))
    });
    stop_within(reader, Duration::from_millis(1500));
    let last = links(&msgs).pop().unwrap();
    assert_eq!(last.text, "REPLAY \u{b7} not a recording \u{b7} x");
    assert!(!last.ok);
    let frames = msgs
        .iter()
        .filter(|m| matches!(m, ReaderMsg::Event(..)))
        .count();
    assert_eq!(frames, 1);
}

#[test]
fn serial_source_retries_on_a_missing_port() {
    let port = "/dev/ttyMiningSentryNone";
    let started = Instant::now();
    let reader = Reader::start(Box::new(SerialSource::new(port, 921600)));
    assert_eq!(reader.kind(), SourceKind::Serial);
    let error = format!("{port} \u{b7} SerialException");
    let msgs = collect(&reader, Duration::from_millis(3500), |m| {
        links(m).iter().filter(|l| l.text == error).count() >= 3
    });
    let took = started.elapsed();
    stop_within(reader, Duration::from_millis(1500));

    let ls = links(&msgs);
    assert_eq!(ls[0].text, format!("{port} \u{b7} connecting"));
    assert!(!ls[0].ok);
    let errors: Vec<_> = ls[1..].iter().filter(|l| l.text == error).collect();
    assert!(errors.len() >= 3, "{ls:?}");
    assert!(errors.iter().all(|l| !l.ok && !l.demo && !l.replay));
    // One retry a second: the third error comes after about two seconds.
    assert!(took >= Duration::from_millis(1800), "{took:?}");

    // The reason reaches the log once, not once a second.
    let ns = notes(&msgs);
    assert_eq!(ns.len(), 1, "{ns:?}");
    let prefix = format!("{port}: could not open: ");
    assert!(ns[0].starts_with(&prefix), "{}", ns[0]);
    assert!(ns[0].len() > prefix.len(), "{}", ns[0]);
    #[cfg(unix)]
    assert!(ns[0].contains("No such file or directory"), "{}", ns[0]);
}

/// A port that opens and then vanishes: the error link, the reason in a note, and a reconnect
/// attempt a second later.
#[cfg(unix)]
#[test]
fn serial_source_notices_an_unplugged_port() {
    use std::ffi::CStr;

    let (mut master, mut slave) = (0, 0);
    let mut name = [0 as libc::c_char; 128];
    // SAFETY: openpty writes two descriptors and a NUL-terminated name shorter than the buffer.
    let r = unsafe {
        libc::openpty(
            &mut master,
            &mut slave,
            name.as_mut_ptr(),
            std::ptr::null(),
            std::ptr::null(),
        )
    };
    assert_eq!(r, 0, "openpty failed");
    // SAFETY: the name was written by openpty; the slave is not used by the test.
    let path = unsafe { CStr::from_ptr(name.as_ptr()) }
        .to_string_lossy()
        .into_owned();
    unsafe { libc::close(slave) };

    let reader = Reader::start(Box::new(SerialSource::new(path.clone(), 921600)));
    let open = format!("{path} \u{b7} 921600");
    let msgs = collect(&reader, Duration::from_secs(5), |m| {
        links(m).iter().any(|l| l.text == open)
    });
    assert!(
        links(&msgs).iter().any(|l| l.text == open && l.ok),
        "{msgs:?}"
    );

    // A frame written by the board arrives.
    let text = b"Sensor 1 results:\n1 2 3 4\n1 2 3 4\n1 2 3 4\n1 2 3 4\n";
    // SAFETY: writing a byte buffer to the master descriptor opened above.
    let written = unsafe { libc::write(master, text.as_ptr().cast(), text.len()) };
    assert_eq!(written, text.len() as isize);
    let msgs = collect(&reader, Duration::from_secs(5), |m| {
        m.iter()
            .any(|x| matches!(x, ReaderMsg::Event(Event::Frame(_), _)))
    });
    assert!(
        msgs.iter()
            .any(|x| matches!(x, ReaderMsg::Event(Event::Frame(f), _) if f.sensor == 1))
    );

    // Unplug: the error link within about 1.5 s, then the reconnect attempt a second later.
    unsafe { libc::close(master) };
    let error = format!("{path} \u{b7} SerialException");
    let is_error = |m: &ReaderMsg| matches!(m, ReaderMsg::Link(l) if l.text == error);
    let mut msgs = collect(&reader, Duration::from_millis(1500), |m| {
        m.iter().any(is_error)
    });
    assert!(msgs.iter().any(is_error), "{msgs:?}");
    msgs.extend(collect(&reader, Duration::from_secs(3), |m| {
        m.iter().any(is_error)
    }));
    stop_within(reader, Duration::from_millis(1500));
    let ls = links(&msgs);
    assert!(ls.iter().filter(|l| l.text == error).count() >= 2, "{ls:?}");
    assert!(!ls.iter().any(|l| l.ok), "{ls:?}");
    let ns = notes(&msgs);
    assert!(
        ns.iter()
            .any(|n| n.starts_with(&format!("{path}: read failed: "))),
        "{ns:?}"
    );
}

#[cfg(windows)]
#[test]
fn serial_source_windows_missing_com_port() {
    let reader = Reader::start(Box::new(SerialSource::new("COM250", 921600)));
    let error = "COM250 \u{b7} SerialException";
    let msgs = collect(&reader, Duration::from_millis(2500), |m| {
        links(m).iter().filter(|l| l.text == error).count() >= 2
    });
    stop_within(reader, Duration::from_millis(1500));
    assert!(links(&msgs).iter().filter(|l| l.text == error).count() >= 2);
}

fn entry(device: &str, description: &str) -> PortEntry {
    PortEntry {
        device: device.into(),
        description: description.into(),
    }
}

#[test]
fn port_descriptions() {
    assert_eq!(
        clean_description("COM3", Some("USB Serial Device (COM3)")),
        "USB Serial Device"
    );
    assert_eq!(clean_description("COM3", Some("n/a")), "");
    assert_eq!(clean_description("COM3", Some("COM3")), "");
    assert_eq!(clean_description("COM3", None), "");
    assert_eq!(
        clean_description("COM3", Some("  STLink (COM3) x ")),
        "STLink  x"
    );

    let ports = vec![
        entry("COM1", "Bluetooth link"),
        entry("COM4", "USB-SERIAL CH340"),
        entry("COM5", "Silicon Labs CP210x"),
    ];
    assert_eq!(pick_default(&ports).unwrap().device, "COM4");
    let ports = vec![entry("COM1", ""), entry("COM2", "st-link virtual port")];
    assert_eq!(pick_default(&ports).unwrap().device, "COM2");
    let ports = vec![entry("COM1", "Communications Port"), entry("COM2", "")];
    assert_eq!(pick_default(&ports).unwrap().device, "COM1");
    assert_eq!(pick_default(&[]), None);
}

#[test]
fn port_list_is_sorted() {
    let ports = mining_sentry_lib::sources::list_ports();
    assert!(ports.windows(2).all(|w| w[0].device <= w[1].device));
    for p in &ports {
        assert_ne!(p.description, p.device);
        assert_ne!(p.description, "n/a");
    }
}
