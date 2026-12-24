//! The column catalogue of the data page: its tabs and, for each, the columns with their titles,
//! kinds, stored units and totals.

use chrono::{NaiveDateTime, TimeDelta, Timelike};
use serde::Serialize;

use crate::store::{MINUTE_FORMAT, TIME_FORMAT};

/// A tab of the data page.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Tab {
    Seconds,
    Minutes,
    Hours,
    Days,
    Events,
    Warnings,
    Recordings,
}

impl Tab {
    pub fn parse(key: &str) -> Option<Tab> {
        [
            Tab::Seconds,
            Tab::Minutes,
            Tab::Hours,
            Tab::Days,
            Tab::Events,
            Tab::Warnings,
            Tab::Recordings,
        ]
        .into_iter()
        .find(|tab| tab.key() == key)
    }

    pub fn key(self) -> &'static str {
        match self {
            Tab::Seconds => "seconds",
            Tab::Minutes => "minutes",
            Tab::Hours => "hours",
            Tab::Days => "days",
            Tab::Events => "events",
            Tab::Warnings => "warnings",
            Tab::Recordings => "recordings",
        }
    }

    /// Text layout of the tab's times; a time range is compared at this granularity.
    pub(crate) fn time_format(self) -> &'static str {
        match self {
            Tab::Minutes => MINUTE_FORMAT,
            Tab::Hours => "%Y-%m-%d %H:00",
            Tab::Days => "%Y-%m-%d",
            Tab::Seconds | Tab::Events | Tab::Warnings | Tab::Recordings => TIME_FORMAT,
        }
    }

    /// The exclusive end of a time range that reaches up to `to`: the next start of the tab's
    /// unit when `to` lies within one, so that a partial last minute, hour or day is included.
    pub(crate) fn range_end(self, to: NaiveDateTime) -> NaiveDateTime {
        let unit = match self {
            Tab::Minutes => 60,
            Tab::Hours => 3600,
            Tab::Days => 86_400,
            Tab::Seconds | Tab::Events | Tab::Warnings | Tab::Recordings => return to,
        };
        let into = to.num_seconds_from_midnight() % unit;
        if into == 0 {
            return to;
        }
        to.checked_add_signed(TimeDelta::seconds(i64::from(unit - into)))
            .unwrap_or(to)
    }
}

/// What the values of a column are.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Time,
    Number,
    Count,
    Text,
    /// 0 or 1.
    Flag,
}

/// The stored unit of a column.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Measure {
    None,
    Mm3,
    Mm3s,
    M3,
    T,
    Mms,
    Mm,
    Pct,
    Hz,
    S,
}

/// How a column is totalled.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Agg {
    None,
    Sum,
    Mean,
    Max,
    /// Values present; for text those that are not empty.
    Count,
}

/// A column of a tab.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Column {
    pub key: String,
    pub title: String,
    pub kind: Kind,
    pub measure: Measure,
    pub agg: Agg,
}

impl Column {
    /// The column's name in a CSV file: its key, with the stored unit behind it unless the key
    /// ends with it already.
    pub fn csv_name(&self) -> String {
        let unit = match self.measure {
            Measure::None => return self.key.clone(),
            Measure::Mm3 => "_mm3",
            Measure::Mm3s => "_mm3s",
            Measure::M3 => "_m3",
            Measure::T => "_t",
            Measure::Mms => "_mms",
            Measure::Mm => "_mm",
            Measure::Pct => "_pct",
            Measure::Hz => "_hz",
            Measure::S => "_s",
        };
        if self.key.ends_with(unit) {
            self.key.clone()
        } else {
            format!("{}{unit}", self.key)
        }
    }
}

fn column(
    key: impl Into<String>,
    title: impl Into<String>,
    kind: Kind,
    measure: Measure,
    agg: Agg,
) -> Column {
    Column {
        key: key.into(),
        title: title.into(),
        kind,
        measure,
        agg,
    }
}

fn time(key: &str, title: &str) -> Column {
    column(key, title, Kind::Time, Measure::None, Agg::None)
}

fn text(key: &str, title: &str) -> Column {
    column(key, title, Kind::Text, Measure::None, Agg::None)
}

fn number(key: impl Into<String>, title: impl Into<String>, measure: Measure, agg: Agg) -> Column {
    column(key, title, Kind::Number, measure, agg)
}

/// The columns of `tab` in their order, for a frame with `sensors` sensors.
pub fn columns(tab: Tab, sensors: usize) -> Vec<Column> {
    match tab {
        Tab::Seconds => second_columns(sensors),
        Tab::Minutes => minute_columns(time("minute", "Minute")),
        Tab::Hours => minute_columns(time("hour", "Hour")),
        Tab::Days => minute_columns(time("day", "Day")),
        Tab::Events => vec![
            time("t", "Time"),
            text("kind", "Kind"),
            text("text", "Text"),
        ],
        Tab::Warnings => vec![
            time("began", "Began"),
            time("ended", "Ended"),
            number("duration_s", "Duration", Measure::S, Agg::Max),
            text("key", "Key"),
            text("text", "Text"),
        ],
        Tab::Recordings => vec![
            column("id", "Id", Kind::Count, Measure::None, Agg::None),
            time("started", "Started"),
            time("stopped", "Stopped"),
            text("title", "Title"),
            column("frames", "Frames", Kind::Count, Measure::None, Agg::Sum),
            text("path", "File"),
        ],
    }
}

fn second_columns(sensors: usize) -> Vec<Column> {
    let mut cols = vec![
        time("t", "Time"),
        number("vol_mm3", "Counted", Measure::Mm3, Agg::Sum),
        number("load_mm3", "On belt", Measure::Mm3, Agg::Mean),
        number("flow_mm3s", "Flow", Measure::Mm3s, Agg::Mean),
        number("speed_mms", "Belt speed", Measure::Mms, Agg::Mean),
        column("live", "Live", Kind::Flag, Measure::None, Agg::Sum),
        number("centre_mm", "Centre", Measure::Mm, Agg::Mean),
        number("peak_mm", "Peak", Measure::Mm, Agg::Max),
        number("mean_mm", "Mean", Measure::Mm, Agg::Mean),
        number("occ_pct", "Occupied", Measure::Pct, Agg::Mean),
    ];
    for k in 1..=sensors {
        cols.extend([
            number(
                format!("vol_s{k}"),
                format!("On belt S{k}"),
                Measure::Mm3,
                Agg::Mean,
            ),
            number(
                format!("peak_s{k}"),
                format!("Peak S{k}"),
                Measure::Mm,
                Agg::Max,
            ),
            column(
                format!("blocked_s{k}"),
                format!("Blocked S{k}"),
                Kind::Count,
                Measure::None,
                Agg::Max,
            ),
            number(
                format!("rate_s{k}"),
                format!("Rate S{k}"),
                Measure::Hz,
                Agg::Mean,
            ),
        ]);
    }
    cols.push(column(
        "warn",
        "Warnings",
        Kind::Text,
        Measure::None,
        Agg::Count,
    ));
    cols
}

/// The figures of the minutes behind the time column of a tab.
fn minute_columns(first: Column) -> Vec<Column> {
    vec![
        first,
        number("vol_m3", "Volume", Measure::M3, Agg::Sum),
        number("mass_t", "Mass", Measure::T, Agg::Sum),
        number("speed_mms", "Belt speed", Measure::Mms, Agg::Mean),
        number("live_s", "Live s", Measure::S, Agg::Sum),
        number("centre_mm", "Centre", Measure::Mm, Agg::Mean),
        number("wander_mm", "Wander", Measure::Mm, Agg::Max),
        column("warn_s", "Warnings", Kind::Count, Measure::S, Agg::Sum),
    ]
}
