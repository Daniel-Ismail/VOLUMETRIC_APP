//! Measurement core of Mining Sentry.

pub mod demo;
pub mod export;
pub mod filter;
pub mod flow;
pub mod geometry;
pub mod history;
pub mod kpis;
pub mod motion;
pub mod parser;
pub mod pipeline;
pub mod recording;
pub mod report;
pub mod settings;
pub mod status;
pub mod tare;
pub mod track;
pub mod units;
pub mod viewer_files;
pub mod workbook;

/// Version of the core crate.
pub fn version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}
