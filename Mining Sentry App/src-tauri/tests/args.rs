//! The start arguments that choose the source, and the baud rate the app tells.

use std::fs;

use clap::Parser;
use mining_sentry_core::settings::Settings;
use mining_sentry_lib::app_state::AppState;
use mining_sentry_lib::args::Args;
use mining_sentry_lib::engine::{EngineEvent, EngineHandle};
use mining_sentry_lib::logging::Logger;
use mining_sentry_lib::paths::AppPaths;
use mining_sentry_lib::sources::SourceKind;
use mining_sentry_lib::store::StoreHandle;

fn args(given: &[&str]) -> Args {
    Args::try_parse_from([&["MiningSentry"], given].concat()).unwrap()
}

/// Starts the app's state with `args`, its folders in a scratch folder, hands it to `check`,
/// then stops the engine and removes the folder.
fn with_state(name: &str, args: &Args, check: impl FnOnce(&AppState)) {
    let dir =
        std::env::temp_dir().join(format!("mining-sentry-args-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(dir.join("data")).unwrap();
    let paths = AppPaths {
        exe_dir: dir.clone(),
        data_dir: dir.join("data"),
        exports_dir: dir.join("exports"),
        fallback: false,
    };
    let log = Logger::open(&paths.log_path());
    let store = StoreHandle::disabled();
    let engine = EngineHandle::start(
        Settings::default(),
        args,
        paths.clone(),
        store.clone(),
        log.clone(),
        None,
    );
    let app = AppState::new(engine, paths, log, args.baud, false, store, args.sensors);
    check(&app);
    app.engine.stop();
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn port_demo_means_demo() {
    for port in ["demo", "DEMO", "Demo", " demo "] {
        let args = args(&["--port", port]);
        assert!(args.is_demo(), "{port:?}");
        assert_eq!(args.port(), None, "{port:?}");
    }
    let named = args(&["--port", "COM7"]);
    assert!(!named.is_demo());
    assert_eq!(named.port(), Some("COM7"));
    let none = args(&[]);
    assert!(!none.is_demo());
    assert_eq!(none.port(), None);
    let demo = args(&["--demo", "--port", "COM7"]);
    assert!(demo.is_demo());
    assert_eq!(demo.port(), Some("COM7"));
}

#[test]
fn port_demo_starts_the_simulated_belt() {
    with_state("demo", &args(&["--port", "demo"]), |app| {
        let limit = std::time::Duration::from_secs(5);
        let events = app.engine.events();
        let kind = loop {
            match events.recv_timeout(limit).expect("no source within 5 s") {
                EngineEvent::SourceChanged(kind) => break kind,
                _ => continue,
            }
        };
        assert!(matches!(kind, SourceKind::Demo));
    });
}

#[test]
fn app_info_carries_the_baud() {
    with_state("baud", &args(&["--demo", "--baud", "115200"]), |app| {
        assert_eq!(app.app_info().baud, 115200);
    });
    with_state("baud-default", &args(&["--demo"]), |app| {
        assert_eq!(app.app_info().baud, 921600);
    });
}
