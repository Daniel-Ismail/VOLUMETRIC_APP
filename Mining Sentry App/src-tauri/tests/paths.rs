//! The data folder and its fall-backs, the WebView2 environment and the command-line arguments.

use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};

use clap::Parser;
use mining_sentry_core::settings::{Settings, SpeedMode};
use mining_sentry_lib::args::Args;
use mining_sentry_lib::paths::{AppPaths, prepare_webview_environment};

/// A new empty folder under the system temp folder, unique to this test run.
fn scratch(name: &str) -> PathBuf {
    static NEXT: AtomicUsize = AtomicUsize::new(0);
    let dir = std::env::temp_dir().join(format!(
        "mining-sentry-test-{}-{}-{}",
        std::process::id(),
        NEXT.fetch_add(1, Ordering::SeqCst),
        name
    ));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    dir
}

#[test]
fn data_folder_beside_the_exe() {
    let root = scratch("beside");
    let exe_dir = root.join("Mining Sentry");
    fs::create_dir_all(&exe_dir).unwrap();
    let local = root.join("local");
    let temp = root.join("temp");

    let paths = AppPaths::resolve(&exe_dir, Some(&local), &temp);
    assert_eq!(paths.exe_dir, exe_dir);
    assert_eq!(paths.data_dir, exe_dir.join("data"));
    assert!(!paths.fallback);
    assert_eq!(paths.exports_dir, exe_dir.join("exports"));
    assert!(paths.data_dir.is_dir());
    // The probe file is gone again.
    assert!(fs::read_dir(&paths.data_dir).unwrap().all(|e| {
        !e.unwrap()
            .file_name()
            .to_string_lossy()
            .starts_with(".write-test")
    }));
    assert!(!local.exists());

    assert_eq!(
        paths.db_path(),
        exe_dir.join("data").join("mining_sentry.db")
    );
    assert_eq!(
        paths.settings_path(),
        exe_dir.join("data").join("settings.json")
    );
    assert_eq!(
        paths.window_path(),
        exe_dir.join("data").join("window.json")
    );
    assert_eq!(
        paths.log_path(),
        exe_dir.join("data").join("mining_sentry.log")
    );
    assert_eq!(
        paths.recordings_dir(),
        exe_dir.join("data").join("recordings")
    );
    assert_eq!(
        paths.webview_data_dir(),
        exe_dir.join("data").join("webview")
    );
    fs::remove_dir_all(&root).unwrap();
}

#[test]
fn falls_back_when_data_cannot_be_a_folder() {
    let root = scratch("fallback");
    let exe_dir = root.join("exe");
    fs::create_dir_all(&exe_dir).unwrap();
    // A regular file named `data` stops the folder being created beside the exe.
    fs::write(exe_dir.join("data"), b"not a folder").unwrap();
    let local = root.join("local");
    let temp = root.join("temp");

    let paths = AppPaths::resolve(&exe_dir, Some(&local), &temp);
    assert_eq!(paths.data_dir, local.join("MiningSentry"));
    assert!(paths.fallback);
    assert!(paths.data_dir.is_dir());
    // The exe folder itself is still writable, so the exports stay beside the exe.
    assert_eq!(paths.exports_dir, exe_dir.join("exports"));
    assert_eq!(
        paths.settings_path(),
        local.join("MiningSentry").join("settings.json")
    );

    // No local application data folder: the temp folder takes its place.
    let paths = AppPaths::resolve(&exe_dir, None, &temp);
    assert_eq!(paths.data_dir, temp.join("MiningSentry"));
    assert!(paths.fallback);

    // A local application data folder that cannot hold a folder either.
    let blocked = root.join("blocked");
    fs::write(&blocked, b"file").unwrap();
    let paths = AppPaths::resolve(&exe_dir, Some(&blocked), &temp);
    assert_eq!(paths.data_dir, temp.join("MiningSentry"));
    assert!(paths.fallback);
    fs::remove_dir_all(&root).unwrap();
}

#[test]
fn exports_follow_the_data_folder_when_the_exe_folder_is_not_writable() {
    let root = scratch("exports");
    // An exe folder that does not exist and cannot be created (its parent is a file).
    fs::write(root.join("file"), b"file").unwrap();
    let exe_dir = root.join("file").join("exe");
    let local = root.join("local");
    let paths = AppPaths::resolve(&exe_dir, Some(&local), &root.join("temp"));
    assert!(paths.fallback);
    assert_eq!(paths.data_dir, local.join("MiningSentry"));
    assert_eq!(
        paths.exports_dir,
        local.join("MiningSentry").join("exports")
    );
    fs::remove_dir_all(&root).unwrap();
}

#[test]
fn webview_environment() {
    let root = scratch("webview");
    let exe_dir = root.join("exe");
    let data_dir = root.join("data");
    fs::create_dir_all(&exe_dir).unwrap();

    assert!(!prepare_webview_environment(&exe_dir, &data_dir));
    assert_eq!(
        std::env::var_os("WEBVIEW2_USER_DATA_FOLDER").map(PathBuf::from),
        Some(data_dir.join("webview"))
    );
    assert_eq!(std::env::var_os("WEBVIEW2_BROWSER_EXECUTABLE_FOLDER"), None);

    fs::create_dir_all(exe_dir.join("WebView2")).unwrap();
    fs::write(exe_dir.join("WebView2").join("msedgewebview2.exe"), b"").unwrap();
    assert!(prepare_webview_environment(&exe_dir, &data_dir));
    assert_eq!(
        std::env::var_os("WEBVIEW2_BROWSER_EXECUTABLE_FOLDER").map(PathBuf::from),
        Some(exe_dir.join("WebView2"))
    );
    assert_eq!(
        std::env::var_os("WEBVIEW2_USER_DATA_FOLDER").map(PathBuf::from),
        Some(data_dir.join("webview"))
    );
    fs::remove_dir_all(&root).unwrap();
}

#[test]
fn args_apply() {
    let args = Args::parse_from(["MiningSentry", "--height", "900", "--speed", "120 m/min"]);
    let mut s = Settings {
        belt_height_mm: 1200.0,
        spacing_mm: 250.0,
        speed_mode: SpeedMode::Board,
        ..Settings::default()
    };
    args.apply_to(&mut s).unwrap();
    assert_eq!(s.belt_height_mm, 900.0);
    assert_eq!(
        s.spacing_mm, 250.0,
        "an absent --width keeps the saved value"
    );
    assert_eq!(s.speed_mms, 2000.0);
    assert_eq!(s.speed_mode, SpeedMode::Manual);

    let args = Args::parse_from(["MiningSentry", "--speed", "board"]);
    let mut s = Settings {
        speed_mms: 1500.0,
        ..Settings::default()
    };
    args.apply_to(&mut s).unwrap();
    assert_eq!(s.speed_mode, SpeedMode::Board);
    assert_eq!(s.speed_mms, 1500.0, "board keeps the typed speed");
    assert_eq!(s.belt_height_mm, 800.0);

    let args = Args::parse_from(["MiningSentry", "--mesh", "20"]);
    assert_eq!(args.mesh, 8);
    let args = Args::parse_from(["MiningSentry", "--mesh", "0"]);
    assert_eq!(args.mesh, 1);
    let args = Args::parse_from(["MiningSentry", "--mesh", "-3"]);
    assert_eq!(args.mesh, 1);

    // Nothing given: the viewer's defaults and nothing overrides the settings file.
    let args = Args::parse_from(["MiningSentry"]);
    assert_eq!(args.port, None);
    assert_eq!(args.baud, 921600);
    assert!(!args.demo);
    assert_eq!(args.height, None);
    assert_eq!(args.width, None);
    assert_eq!(args.sensors, 3);
    assert_eq!(args.mesh, 4);
    assert_eq!(args.speed, None);
    assert_eq!(args.replay, None);
    let mut s = Settings {
        belt_height_mm: 1234.0,
        ..Settings::default()
    };
    let before = s.clone();
    args.apply_to(&mut s).unwrap();
    assert_eq!(s, before);

    let args = Args::parse_from([
        "MiningSentry",
        "--port",
        "COM7",
        "--baud",
        "115200",
        "--demo",
        "--width",
        "320",
        "--sensors",
        "4",
        "--replay",
        "exports/recording_frames.csv",
    ]);
    assert_eq!(args.port.as_deref(), Some("COM7"));
    assert_eq!(args.baud, 115200);
    assert!(args.demo);
    assert_eq!(args.sensors, 4);
    assert_eq!(
        args.replay,
        Some(PathBuf::from("exports/recording_frames.csv"))
    );
    let mut s = Settings::default();
    args.apply_to(&mut s).unwrap();
    assert_eq!(s.spacing_mm, 320.0);

    // A speed the viewer's parser refuses stops at the command line.
    assert!(Args::try_parse_from(["MiningSentry", "--speed", "fast"]).is_err());
}

#[test]
fn args_errors_repeats_and_abbreviations() {
    // A speed the viewer refuses: an error whose text names the speed.
    let err = Args::try_parse_from(["MiningSentry", "--speed", "120mpm"]).unwrap_err();
    assert!(err.to_string().contains("120mpm"), "{err}");
    let line = mining_sentry_lib::argument_error_text(&err);
    assert!(!line.contains('\n') && !line.contains('\x1b'), "{line:?}");
    assert!(
        line.starts_with("error: invalid value '120mpm' for '--speed <SPEED>'"),
        "{line}"
    );

    // A repeated option: the last one wins, as with argparse.
    let args = Args::try_parse_from(["MiningSentry", "--port", "COM7", "--port", "COM8"]).unwrap();
    assert_eq!(args.port.as_deref(), Some("COM8"));
    let args = Args::try_parse_from(["MiningSentry", "--demo", "--demo"]).unwrap();
    assert!(args.demo);

    // Unambiguous abbreviations, as with argparse.
    let args = Args::try_parse_from(["MiningSentry", "--dem"]).unwrap();
    assert!(args.demo);
    let args = Args::try_parse_from(["MiningSentry", "--hei", "900"]).unwrap();
    assert_eq!(args.height, Some(900.0));
}

#[test]
fn height_and_width_stay_in_the_settings_ranges() {
    for bad in ["1e-310", "nan", "-5", "20", "10001", "inf", "tall"] {
        let err = Args::try_parse_from(["MiningSentry", "--height", bad]).unwrap_err();
        let line = mining_sentry_lib::argument_error_text(&err);
        assert!(
            line.contains("belt height: 50 .. 10000 mm"),
            "{bad}: {line}"
        );
    }
    for good in ["800", "10000", "50"] {
        let args = Args::try_parse_from(["MiningSentry", "--height", good]).unwrap();
        assert_eq!(args.height, Some(good.parse().unwrap()));
    }
    for bad in ["-1", "nan", "10001", "1e-310x"] {
        let err = Args::try_parse_from(["MiningSentry", "--width", bad]).unwrap_err();
        let line = mining_sentry_lib::argument_error_text(&err);
        assert!(line.contains("spacing: 0 .. 10000 mm"), "{bad}: {line}");
    }
    for good in ["0", "300", "10000"] {
        let args = Args::try_parse_from(["MiningSentry", "--width", good]).unwrap();
        assert_eq!(args.width, Some(good.parse().unwrap()));
    }
}
