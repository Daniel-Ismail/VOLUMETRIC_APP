// Hides the console window on Windows in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use clap::Parser;
use mining_sentry_lib::Startup;
use mining_sentry_lib::args::Args;
use mining_sentry_lib::logging::{Logger, install_panic_hook};
use mining_sentry_lib::paths::{AppPaths, prepare_webview_environment};

fn main() {
    let args = Args::parse();
    let paths = AppPaths::from_environment();
    let log = Logger::open(&paths.log_path());
    install_panic_hook(log.clone());
    log.info(&format!(
        "Mining Sentry {} started from {}",
        env!("CARGO_PKG_VERSION"),
        paths.exe_dir.display()
    ));
    if paths.fallback {
        log.warn(&format!(
            "data folder {} (data beside the exe cannot be written)",
            paths.data_dir.display()
        ));
    } else {
        log.info(&format!("data folder {}", paths.data_dir.display()));
    }
    // Before Tauri starts any thread or creates the window.
    let bundled_engine = prepare_webview_environment(&paths.exe_dir, &paths.data_dir);
    log.info(if bundled_engine {
        "WebView2 engine beside the exe"
    } else {
        "WebView2 engine installed on the system"
    });
    mining_sentry_lib::run(Startup::new(args, paths, log, bundled_engine));
}
