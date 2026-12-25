//! The read-only reader behind the data page: the check of a query, and the rows, count, totals
//! and CSV export of the view it describes.
//!
//! Every tab but the seconds is a base `SELECT` over the store's tables, which a query wraps with
//! a time range, filters and an order. The seconds are millions of rows in two tables, so they
//! have statements of their own ([`SecondsView`]). Column names come only from [`columns`] and
//! every value is a bound parameter, so nothing of a request reaches the SQL text.

use std::cmp::Ordering;
use std::fs;
use std::panic::resume_unwind;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};
use std::thread;

use chrono::NaiveDateTime;
use rusqlite::types::{Value as SqlValue, ValueRef};
use rusqlite::{Connection, OpenFlags, OptionalExtension, params_from_iter};
use serde::Serialize;
use serde_json::Value;

pub use crate::data_columns::{Agg, Column, Kind, Measure, Tab, columns};
use crate::store::BUSY_TIMEOUT;

/// Rows of a page when the query names no limit.
pub const LIMIT_DEFAULT: u32 = 500;
/// Most rows of a page.
pub const LIMIT_MAX: u32 = 1000;
/// Text layout of `from` and `to` in a query.
const QUERY_TIME_FORMAT: &str = "%Y-%m-%dT%H:%M:%S";
/// Connections that stay open between the reads: those of the totals of three sensors.
const IDLE_MAX: usize = 4;
/// Parts of the time range that are searched side by side for a page.
const SORT_PARTS: i64 = 4;
/// The figures of a sensor in a second: the column of `sensor_seconds` and what its key on the
/// page starts with.
const SENSOR_FIGURES: [(&str, &str); 4] = [
    ("vol_mm3", "vol"),
    ("peak_mm", "peak"),
    ("blocked", "blocked"),
    ("rate_hz", "rate"),
];

/// The comparison of a filter.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Op {
    Min,
    Max,
    Contains,
    In,
}

impl Op {
    fn parse(key: &str) -> Option<Op> {
        match key {
            "min" => Some(Op::Min),
            "max" => Some(Op::Max),
            "contains" => Some(Op::Contains),
            "in" => Some(Op::In),
            _ => None,
        }
    }
}

/// A condition on one column.
#[derive(Debug, Clone, PartialEq)]
pub struct Filter {
    pub column: String,
    pub op: Op,
    pub value: Value,
}

/// What the data page asks for.
#[derive(Debug, Clone, PartialEq)]
pub struct Query {
    pub tab: Tab,
    /// Start of the time range, inclusive.
    pub from: Option<NaiveDateTime>,
    /// End of the time range, exclusive; a minute, hour or day it falls within is included.
    pub to: Option<NaiveDateTime>,
    /// Column and whether it is descending; by the first column, ascending, when None.
    pub sort: Option<(String, bool)>,
    pub filters: Vec<Filter>,
    pub offset: u32,
    pub limit: u32,
}

impl Query {
    /// Reads and checks a query: `{tab, from?, to?, sort?: [column, "asc"|"desc"],
    /// filters?: [{column, op, value}], offset?, limit?}`. The error names the item refused.
    pub fn from_json(v: &Value, sensors: usize) -> Result<Query, String> {
        let name = text_of(&v["tab"], "tab")?;
        let tab = Tab::parse(name).ok_or_else(|| format!("unknown tab \"{name}\""))?;
        let cols = columns(tab, sensors);
        let filters = match &v["filters"] {
            Value::Null => Vec::new(),
            Value::Array(items) => items
                .iter()
                .map(|item| filter_of(item, &cols, tab))
                .collect::<Result<_, _>>()?,
            other => return Err(format!("filters is not a list: {other}")),
        };
        let from = time_of(&v["from"], "from")?;
        let to = time_of(&v["to"], "to")?;
        if let (Some(from), Some(to)) = (from, to)
            && to < from
        {
            let [to, from] = [to, from].map(|t| t.format(QUERY_TIME_FORMAT));
            return Err(format!("to is before from: {to} < {from}"));
        }
        Ok(Query {
            tab,
            from,
            to,
            sort: sort_of(&v["sort"], &cols, tab)?,
            filters,
            offset: whole_number(&v["offset"], "offset", 0)?,
            limit: whole_number(&v["limit"], "limit", LIMIT_DEFAULT)?.clamp(1, LIMIT_MAX),
        })
    }
}

fn text_of<'a>(v: &'a Value, what: &str) -> Result<&'a str, String> {
    v.as_str()
        .ok_or_else(|| format!("{what} is not a text: {v}"))
}

fn time_of(v: &Value, what: &str) -> Result<Option<NaiveDateTime>, String> {
    if v.is_null() {
        return Ok(None);
    }
    NaiveDateTime::parse_from_str(text_of(v, what)?, QUERY_TIME_FORMAT)
        .map(Some)
        .map_err(|e| format!("{what} is not a time: {v}: {e}"))
}

fn whole_number(v: &Value, what: &str, default: u32) -> Result<u32, String> {
    if v.is_null() {
        return Ok(default);
    }
    v.as_u64()
        .and_then(|n| u32::try_from(n).ok())
        .ok_or_else(|| format!("{what} is not a whole number: {v}"))
}

fn sort_of(v: &Value, cols: &[Column], tab: Tab) -> Result<Option<(String, bool)>, String> {
    if v.is_null() {
        return Ok(None);
    }
    let Some([key, direction]) = v.as_array().map(Vec::as_slice) else {
        return Err(format!("sort is not a column and a direction: {v}"));
    };
    let col = find(cols, tab, text_of(key, "sort column")?)?;
    let descending = match text_of(direction, "sort direction")? {
        "asc" => false,
        "desc" => true,
        other => return Err(format!("unknown sort direction \"{other}\"")),
    };
    Ok(Some((col.key.clone(), descending)))
}

fn filter_of(v: &Value, cols: &[Column], tab: Tab) -> Result<Filter, String> {
    let col = find(cols, tab, text_of(&v["column"], "filter column")?)?;
    let op = text_of(&v["op"], "filter op")?;
    let filter = Filter {
        column: col.key.clone(),
        op: Op::parse(op).ok_or_else(|| format!("unknown op \"{op}\""))?,
        value: v["value"].clone(),
    };
    condition(col, &sql_name(col), &filter)?;
    Ok(filter)
}

/// The column `key` of the catalogue.
fn find<'a>(cols: &'a [Column], tab: Tab, key: &str) -> Result<&'a Column, String> {
    cols.iter()
        .find(|c| c.key == key)
        .ok_or_else(|| format!("no column \"{key}\" on tab \"{}\"", tab.key()))
}

/// The SQL condition of `filter` on `col`, which the statement calls `name`, with the values it
/// binds.
fn condition(col: &Column, name: &str, filter: &Filter) -> Result<(String, Vec<SqlValue>), String> {
    let misfit = || {
        format!(
            "the filter value does not fit \"{}\": {}",
            col.key, filter.value
        )
    };
    Ok(match filter.op {
        Op::Min => (format!("{name} >= ?"), vec![bound(col, &filter.value)?]),
        Op::Max => (format!("{name} <= ?"), vec![bound(col, &filter.value)?]),
        Op::Contains => {
            let part = filter.value.as_str().ok_or_else(misfit)?;
            let part = part
                .replace('\\', "\\\\")
                .replace('%', "\\%")
                .replace('_', "\\_");
            (
                format!("{name} LIKE ? ESCAPE '\\'"),
                vec![SqlValue::Text(format!("%{part}%"))],
            )
        }
        Op::In => {
            let values = filter.value.as_array().ok_or_else(misfit)?;
            let marks = vec!["?"; values.len()].join(", ");
            (
                format!("{name} IN ({marks})"),
                values
                    .iter()
                    .map(|v| bound(col, v))
                    .collect::<Result<_, _>>()?,
            )
        }
    })
}

/// `v` as a parameter compared with `col`: texts for times and texts, numbers for the rest.
fn bound(col: &Column, v: &Value) -> Result<SqlValue, String> {
    let value = match col.kind {
        Kind::Time | Kind::Text => v.as_str().map(|s| SqlValue::Text(s.to_string())),
        Kind::Number | Kind::Count | Kind::Flag => v
            .as_i64()
            .map(SqlValue::Integer)
            .or_else(|| v.as_f64().map(SqlValue::Real)),
    };
    value.ok_or_else(|| format!("the filter value does not fit \"{}\": {v}", col.key))
}

fn sql_name(col: &Column) -> String {
    format!("v.\"{}\"", col.key)
}

/// The bounds of the query's time range as comparisons with the values they bind.
fn time_bounds(q: &Query) -> Vec<(&'static str, SqlValue)> {
    [(">=", q.from), ("<", q.to.map(|t| q.tab.range_end(t)))]
        .into_iter()
        .filter_map(|(op, bound)| {
            let text = bound?.format(q.tab.time_format()).to_string();
            Some((op, SqlValue::Text(text)))
        })
        .collect()
}

/// The base `SELECT` of a tab other than the seconds. Events and warnings carry their row number
/// as `row_key`, which is not a column of the page.
fn base(tab: Tab) -> String {
    match tab {
        Tab::Seconds => unreachable!("the seconds have a view of their own"),
        Tab::Minutes => "SELECT minute, vol_m3, mass_t, speed_mms, live_s, centre_mm, wander_mm, \
                         warn_s FROM minutes"
            .to_string(),
        Tab::Hours => grouped_minutes("substr(minute, 1, 13) || ':00'", "hour"),
        Tab::Days => grouped_minutes("substr(minute, 1, 10)", "day"),
        Tab::Events => "SELECT rowid AS row_key, t, kind, text FROM events".to_string(),
        Tab::Warnings => "SELECT id AS row_key, began, ended, \
             strftime('%s', COALESCE(ended, datetime('now','localtime'))) - strftime('%s', began) \
             AS duration_s, key, text FROM warnings"
            .to_string(),
        Tab::Recordings => {
            "SELECT id, started, stopped, title, frames, path FROM recordings".to_string()
        }
    }
}

fn grouped_minutes(group: &str, name: &str) -> String {
    format!(
        "SELECT {group} AS {name}, SUM(vol_m3) AS vol_m3, SUM(mass_t) AS mass_t, \
         AVG(speed_mms) AS speed_mms, SUM(live_s) AS live_s, AVG(centre_mm) AS centre_mm, \
         MAX(wander_mm) AS wander_mm, SUM(warn_s) AS warn_s FROM minutes GROUP BY {group}"
    )
}

/// The total over the view of `col`, which the statement calls `name`.
fn total(col: &Column, name: &str) -> String {
    match col.agg {
        Agg::None => "NULL".to_string(),
        Agg::Sum => format!("SUM({name})"),
        Agg::Mean => format!("AVG({name})"),
        Agg::Max => format!("MAX({name})"),
        Agg::Count if col.kind == Kind::Text => format!("COUNT(NULLIF({name}, ''))"),
        Agg::Count => format!("COUNT({name})"),
    }
}

/// A checked query of a tab other than the seconds as SQL: everything but the select list and
/// the paging.
struct View {
    columns: Vec<Column>,
    /// `FROM (<base>) v` with the time range and the filters.
    source: String,
    order: String,
    params: Vec<SqlValue>,
}

impl View {
    fn new(q: &Query, sensors: usize) -> Result<View, String> {
        let columns = columns(q.tab, sensors);
        let mut conditions = Vec::new();
        let mut params = Vec::new();
        if let Some(col) = columns.iter().find(|c| c.kind == Kind::Time) {
            for (op, bound) in time_bounds(q) {
                conditions.push(format!("{} {op} ?", sql_name(col)));
                params.push(bound);
            }
        }
        for filter in &q.filters {
            let col = find(&columns, q.tab, &filter.column)?;
            let (sql, values) = condition(col, &sql_name(col), filter)?;
            conditions.push(sql);
            params.extend(values);
        }
        let mut source = format!("FROM ({}) v", base(q.tab));
        source += &where_all(&conditions);
        // Rows that sort alike follow a column without repeats, so that the pages of a view
        // neither repeat nor miss a row.
        let first = sql_name(&columns[0]);
        let unique = match q.tab {
            Tab::Events | Tab::Warnings => "v.row_key",
            _ => &first,
        };
        let (key, descending) = match &q.sort {
            Some((key, descending)) => (sql_name(find(&columns, q.tab, key)?), *descending),
            None => (first.clone(), false),
        };
        let direction = if descending { "DESC" } else { "ASC" };
        let order = format!("ORDER BY {key} {direction}, {unique} {direction}");
        Ok(View {
            columns,
            source,
            order,
            params,
        })
    }

    /// The statement that reads every row of the view in its order.
    fn rows_sql(&self) -> String {
        let names: Vec<String> = self.columns.iter().map(sql_name).collect();
        format!("SELECT {} {} {}", names.join(", "), self.source, self.order)
    }

    /// The statement that totals every column over the view.
    fn totals_sql(&self) -> String {
        let list: Vec<String> = self
            .columns
            .iter()
            .map(|c| total(c, &sql_name(c)))
            .collect();
        format!("SELECT {} {}", list.join(", "), self.source)
    }
}

/// ` WHERE` with every one of `conditions`; nothing without one.
fn where_all(conditions: &[String]) -> String {
    if conditions.is_empty() {
        String::new()
    } else {
        format!(" WHERE {}", conditions.join(" AND "))
    }
}

/// Where a column of the seconds is stored: `seconds` (`s` in a statement), or the rows of a
/// sensor in `sensor_seconds` (`a1` for S1, and so on).
#[derive(Clone)]
struct Place {
    sensor: Option<usize>,
    /// The column as a statement calls it.
    name: String,
}

impl Place {
    fn of(col: &Column, sensors: usize) -> Place {
        for k in 1..=sensors {
            for (stored, shown) in SENSOR_FIGURES {
                if col.key == format!("{shown}_s{k}") {
                    return Place {
                        sensor: Some(k),
                        name: format!("a{k}.{stored}"),
                    };
                }
            }
        }
        Place {
            sensor: None,
            name: format!("s.{}", col.key),
        }
    }
}

/// A checked query of the seconds as SQL. A month holds millions of them and three times as many
/// rows of the sensors, so no statement here reads more than it needs: the keys of the rows come
/// first, from the tables that the filters and the sort name, and the figures are read for the
/// keys of the page only; each total is added up from the table that holds its column.
#[derive(Clone)]
struct SecondsView {
    columns: Vec<Column>,
    /// Where each of the columns is.
    places: Vec<Place>,
    sensors: usize,
    /// The sensors with a filter on one of their columns.
    filtered: Vec<usize>,
    /// A filter is on a column of the seconds themselves.
    own_filter: bool,
    /// The time range holds so many of the rows that a pass over the table of the sensors is
    /// faster than the way through its index, for a read that does not need them in order.
    scan: bool,
    bounds: Vec<(&'static str, SqlValue)>,
    /// The conditions of the filters and the values they bind.
    conditions: Vec<String>,
    values: Vec<SqlValue>,
    /// The place of the column the rows are sorted by, and whether it is descending.
    sort: (usize, bool),
}

impl SecondsView {
    fn new(q: &Query, sensors: usize) -> Result<SecondsView, String> {
        let columns = columns(q.tab, sensors);
        let places: Vec<Place> = columns.iter().map(|c| Place::of(c, sensors)).collect();
        let place = |key: &str| {
            let col = find(&columns, q.tab, key)?;
            Ok::<_, String>(columns.iter().position(|c| c == col).unwrap_or(0))
        };
        let mut filtered = Vec::new();
        let mut own_filter = false;
        let mut conditions = Vec::new();
        let mut values = Vec::new();
        for filter in &q.filters {
            let i = place(&filter.column)?;
            match places[i].sensor {
                Some(k) => filtered.push(k),
                None => own_filter = true,
            }
            let (sql, bound) = condition(&columns[i], &places[i].name, filter)?;
            conditions.push(sql);
            values.extend(bound);
        }
        filtered.sort_unstable();
        filtered.dedup();
        let sort = match &q.sort {
            Some((key, descending)) => (place(key)?, *descending),
            None => (0, false),
        };
        Ok(SecondsView {
            columns,
            places,
            sensors,
            filtered,
            own_filter,
            scan: false,
            bounds: time_bounds(q),
            conditions,
            values,
            sort,
        })
    }

    fn params(&self) -> impl Iterator<Item = &SqlValue> {
        self.bounds.iter().map(|(_, t)| t).chain(&self.values)
    }

    /// The time of a second in [`SecondsView::source`]. A filter on a sensor passes over the
    /// seconds without a row of it, so the search starts from the rows of that sensor: their
    /// table is read once, and only what passes is looked up in the others.
    fn time(&self) -> String {
        match self.filtered.first() {
            Some(k) => format!("a{k}.t"),
            None => "s.t".to_string(),
        }
    }

    /// The conditions that keep `time` within the time range.
    fn within(&self, time: &str) -> Vec<String> {
        self.bounds
            .iter()
            .map(|(op, _)| format!("{time} {op} ?"))
            .collect()
    }

    /// The seconds of the view, as `s`, beside their rows of the filtered sensors and of
    /// `sensor`, which are null where a second has none. Without `seconds` the table of that
    /// name is left out: the store writes and trims the rows of the sensors together with their
    /// second, so theirs tell as much. Binds [`SecondsView::params`].
    fn source(&self, sensor: Option<usize>, seconds: bool) -> String {
        let first = self.filtered.first().copied();
        let first = if seconds { first } else { first.or(sensor) };
        let mut conditions = Vec::new();
        let mut time = "s.t".to_string();
        let mut from = "FROM seconds s".to_string();
        if let Some(k) = first {
            conditions.push(format!("a{k}.sensor = {k}"));
            time = format!("a{k}.t");
            let scan = if self.scan { " NOT INDEXED" } else { "" };
            from = format!("FROM sensor_seconds a{k}{scan}");
            if seconds {
                from += &format!(" CROSS JOIN seconds s ON s.t = {time}");
            }
        }
        for k in self.filtered.iter().skip(1) {
            from += &format!(" CROSS{}", join_sensor(*k, &time));
        }
        if let Some(k) = sensor.filter(|k| first != Some(*k) && !self.filtered.contains(k)) {
            from += &format!(" LEFT{}", join_sensor(k, &time));
        }
        conditions.extend(self.within(&time));
        conditions.extend_from_slice(&self.conditions);
        from + &where_all(&conditions)
    }

    /// The statement that finds the row numbers of the seconds in the order of the view, each
    /// with the value it is sorted by; null in the order of the time, which the parts of a view
    /// are in already.
    fn keys_sql(&self) -> String {
        let (i, descending) = self.sort;
        let direction = if descending { "DESC" } else { "ASC" };
        // Seconds that sort alike follow their time, which has no repeats, so that the pages
        // neither repeat nor miss a row.
        let mut order = format!("{} {direction}", self.time());
        let mut value = "NULL";
        if i != 0 {
            value = &self.places[i].name;
            order = format!("{value} {direction}, {order}");
        }
        let source = self.source(self.places[i].sensor, true);
        format!("SELECT s.rowid, {value} {source} ORDER BY {order}")
    }

    /// The statement that reads every column of the second with a row number.
    fn row_sql(&self) -> String {
        let names: Vec<&str> = self.places.iter().map(|p| p.name.as_str()).collect();
        let joins: String = (1..=self.sensors)
            .map(|k| format!(" LEFT{}", join_sensor(k, "s.t")))
            .collect();
        format!(
            "SELECT {} FROM seconds s{joins} WHERE s.rowid = ?",
            names.join(", ")
        )
    }

    /// The statement that totals the columns of `sensor`, or those of the seconds for None, in
    /// their order.
    fn totals_sql(&self, sensor: Option<usize>) -> String {
        let list: Vec<String> = self
            .columns
            .iter()
            .zip(&self.places)
            .filter(|(_, place)| place.sensor == sensor)
            .map(|(col, place)| total(col, &place.name))
            .collect();
        let source = self.source(sensor, sensor.is_none() || self.own_filter);
        format!("SELECT {} {source}", list.join(", "))
    }
}

/// The join of the row of sensor `k` at `time`.
fn join_sensor(k: usize, time: &str) -> String {
    format!(" JOIN sensor_seconds a{k} ON a{k}.t = {time} AND a{k}.sensor = {k}")
}

/// The order of two values of a column of the seconds, as the database sorts them.
fn compare(a: &SqlValue, b: &SqlValue) -> Ordering {
    let number = |v: &SqlValue| match v {
        SqlValue::Integer(n) => Some(*n as f64),
        SqlValue::Real(x) => Some(*x),
        _ => None,
    };
    match (a, b) {
        (SqlValue::Text(a), SqlValue::Text(b)) => a.cmp(b),
        // Null before every number, and a number before every text.
        _ => (matches!(a, SqlValue::Text(_)), number(a))
            .partial_cmp(&(matches!(b, SqlValue::Text(_)), number(b)))
            .unwrap_or(Ordering::Equal),
    }
}

fn json_row(row: &rusqlite::Row<'_>, len: usize) -> rusqlite::Result<Vec<Value>> {
    (0..len)
        .map(|i| {
            Ok(match row.get_ref(i)? {
                ValueRef::Null | ValueRef::Blob(_) => Value::Null,
                ValueRef::Integer(n) => Value::from(n),
                ValueRef::Real(x) => Value::from(x),
                ValueRef::Text(s) => Value::from(String::from_utf8_lossy(s)),
            })
        })
        .collect()
}

/// A value as a CSV field; empty for null.
fn csv_field(v: &Value) -> String {
    match v {
        Value::Null => String::new(),
        Value::String(s) => s.clone(),
        v => match (v.as_i64(), v.as_f64()) {
            (Some(n), _) => n.to_string(),
            (None, Some(x)) => x.to_string(),
            (None, None) => v.to_string(),
        },
    }
}

/// One page of a view.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Page {
    pub columns: Vec<Column>,
    /// One value per column, in the stored units.
    pub rows: Vec<Vec<Value>>,
}

/// The reader of the store's database. Each statement has a read-only connection to itself, so
/// one that takes long (an export, the totals of a month) keeps no other waiting.
#[derive(Debug)]
pub struct DataReader {
    path: PathBuf,
    sensors: usize,
    /// The connections no statement uses, at most [`IDLE_MAX`]; locked only to take one or to
    /// put it back.
    idle: Mutex<Vec<Connection>>,
}

impl DataReader {
    /// Opens the database at `path`, which must exist, for a frame with `sensors` sensors.
    pub fn open(path: &Path, sensors: usize) -> rusqlite::Result<DataReader> {
        Ok(DataReader {
            path: path.to_path_buf(),
            sensors,
            idle: Mutex::new(vec![connect(path)?]),
        })
    }

    /// Calls `f` with a connection that is its own meanwhile: an idle one, or a new one.
    #[doc(hidden)]
    pub fn read<T, E: From<rusqlite::Error>>(
        &self,
        f: impl FnOnce(&Connection) -> Result<T, E>,
    ) -> Result<T, E> {
        let idle = || self.idle.lock().unwrap_or_else(PoisonError::into_inner);
        let taken = idle().pop();
        let conn = match taken {
            Some(conn) => conn,
            None => connect(&self.path)?,
        };
        let result = f(&conn);
        let mut idle = idle();
        if idle.len() < IDLE_MAX {
            idle.push(conn);
        }
        result
    }

    fn view(&self, q: &Query) -> rusqlite::Result<View> {
        View::new(q, self.sensors).map_err(refused)
    }

    fn seconds_view(&self, q: &Query) -> rusqlite::Result<SecondsView> {
        SecondsView::new(q, self.sensors).map_err(refused)
    }

    /// The view of `q` for a read of all its rows in any order.
    fn whole_view(&self, q: &Query) -> rusqlite::Result<SecondsView> {
        let mut view = self.seconds_view(q)?;
        let range = where_all(&view.within("s.t"));
        let sql = format!(
            "SELECT 3 * (SELECT COUNT(*) FROM seconds s{range}) > (SELECT COUNT(*) FROM seconds)"
        );
        let bounds = params_from_iter(view.bounds.iter().map(|(_, t)| t));
        view.scan = self.read(|conn| conn.query_row(&sql, bounds, |r| r.get(0)))?;
        Ok(view)
    }

    /// The page of the view at the query's offset, at most its limit long.
    pub fn query(&self, q: &Query) -> rusqlite::Result<Page> {
        let mut rows = Vec::new();
        let paging = Some([q.limit, q.offset]);
        if q.tab == Tab::Seconds {
            let view = self.seconds_view(q)?;
            if view.sort.0 != 0 || !view.filtered.is_empty() {
                return self.page_of_parts(view, q);
            }
        }
        self.read(|conn| {
            self.each_row(conn, q, paging, |row| {
                rows.push(row);
                Ok::<_, rusqlite::Error>(())
            })
        })?;
        Ok(Page {
            columns: columns(q.tab, self.sensors),
            rows,
        })
    }

    /// The page of the seconds that are sorted by another column than the time or filtered by a
    /// figure of a sensor. Many rows have to be looked at for it, so the time range is cut into
    /// parts of as many seconds each, which are searched side by side and merged.
    fn page_of_parts(&self, view: SecondsView, q: &Query) -> rusqlite::Result<Page> {
        let descending = view.sort.1;
        let mut parts = self.time_parts(&view)?;
        if descending {
            parts.reverse();
        }
        let last = u64::from(q.offset) + u64::from(q.limit);
        let keys_of = |part: SecondsView| {
            self.read(|conn| {
                conn.prepare(&format!("{} LIMIT {last}", part.keys_sql()))?
                    .query_map(params_from_iter(part.params()), |r| {
                        Ok((r.get(0)?, r.get(1)?))
                    })?
                    .collect::<rusqlite::Result<Vec<(i64, SqlValue)>>>()
            })
        };
        let mut keys = thread::scope(|scope| {
            let parts: Vec<_> = parts
                .into_iter()
                .map(|part| scope.spawn(move || keys_of(part)))
                .collect();
            parts
                .into_iter()
                .map(|part| part.join().unwrap_or_else(|e| resume_unwind(e)))
                .collect::<rusqlite::Result<Vec<_>>>()
        })?
        .concat();
        // The parts follow one another in time and the sort is stable, so that rows that sort
        // alike stay in the order of their time.
        keys.sort_by(|(_, a), (_, b)| {
            let order = compare(a, b);
            if descending { order.reverse() } else { order }
        });
        let page = keys.iter().skip(q.offset as usize).take(q.limit as usize);
        let rows = self.read(|conn| {
            let mut row = conn.prepare(&view.row_sql())?;
            // A second that was trimmed since is left out.
            page.filter_map(|(key, _)| {
                row.query_row([key], |r| json_row(r, view.columns.len()))
                    .optional()
                    .transpose()
            })
            .collect::<rusqlite::Result<_>>()
        })?;
        Ok(Page {
            columns: view.columns,
            rows,
        })
    }

    /// `view` cut into at most [`SORT_PARTS`] by time, in the order of the time.
    fn time_parts(&self, view: &SecondsView) -> rusqlite::Result<Vec<SecondsView>> {
        let source = format!("FROM seconds s{}", where_all(&view.within("s.t")));
        let bounds = || params_from_iter(view.bounds.iter().map(|(_, t)| t));
        let cuts = self.read(|conn| {
            let sql = format!("SELECT COUNT(*) {source}");
            let n: i64 = conn.query_row(&sql, bounds(), |r| r.get(0))?;
            (1..SORT_PARTS)
                .map(|i| {
                    let at = n * i / SORT_PARTS;
                    let sql = format!("SELECT s.t {source} ORDER BY s.t LIMIT 1 OFFSET {at}");
                    conn.query_row(&sql, bounds(), |r| r.get(0)).optional()
                })
                .collect::<rusqlite::Result<Vec<Option<SqlValue>>>>()
        })?;
        let mut parts = vec![view.clone()];
        for cut in cuts.into_iter().flatten() {
            let mut next = view.clone();
            next.bounds.push((">=", cut.clone()));
            if let Some(part) = parts.last_mut() {
                part.bounds.push(("<", cut));
            }
            parts.push(next);
        }
        Ok(parts)
    }

    /// Hands every row of the view to `take`, in its order; those of a page for `paging` (limit
    /// and offset).
    fn each_row<E: From<rusqlite::Error>>(
        &self,
        conn: &Connection,
        q: &Query,
        paging: Option<[u32; 2]>,
        mut take: impl FnMut(Vec<Value>) -> Result<(), E>,
    ) -> Result<(), E> {
        let page = if paging.is_some() {
            " LIMIT ? OFFSET ?"
        } else {
            ""
        };
        let paging = paging.map(|p| p.map(|n| SqlValue::Integer(i64::from(n))));
        let paging = paging.iter().flatten();
        if q.tab != Tab::Seconds {
            let view = self.view(q)?;
            let mut stmt = conn.prepare(&format!("{}{page}", view.rows_sql()))?;
            let mut rows = stmt.query(params_from_iter(view.params.iter().chain(paging)))?;
            while let Some(row) = rows.next()? {
                take(json_row(row, view.columns.len())?)?;
            }
            return Ok(());
        }
        let view = self.seconds_view(q)?;
        let mut keys = conn.prepare(&format!("{}{page}", view.keys_sql()))?;
        let mut row = conn.prepare(&view.row_sql())?;
        // The rows are read while the keys are: both see the database as it was at the first.
        let mut keys = keys.query(params_from_iter(view.params().chain(paging)))?;
        while let Some(key) = keys.next()? {
            let key: i64 = key.get(0)?;
            take(row.query_row([key], |r| json_row(r, view.columns.len()))?)?;
        }
        Ok(())
    }

    /// The number of rows of the whole view.
    pub fn count(&self, q: &Query) -> rusqlite::Result<u64> {
        let (source, params) = if q.tab == Tab::Seconds {
            let view = self.whole_view(q)?;
            (view.source(None, true), view.params().cloned().collect())
        } else {
            let view = self.view(q)?;
            (view.source, view.params)
        };
        let sql = format!("SELECT COUNT(*) {source}");
        let n: i64 =
            self.read(|conn| conn.query_row(&sql, params_from_iter(&params), |r| r.get(0)))?;
        Ok(u64::try_from(n).unwrap_or(0))
    }

    /// The total of each column over the whole view, null for a column without one.
    pub fn totals(&self, q: &Query) -> rusqlite::Result<Vec<Value>> {
        if q.tab == Tab::Seconds {
            return self.seconds_totals(&self.whole_view(q)?);
        }
        let view = self.view(q)?;
        self.read(|conn| {
            conn.query_row(&view.totals_sql(), params_from_iter(&view.params), |r| {
                json_row(r, view.columns.len())
            })
        })
    }

    /// The totals of the seconds: one statement for their own columns and one for each sensor,
    /// side by side.
    fn seconds_totals(&self, view: &SecondsView) -> rusqlite::Result<Vec<Value>> {
        let part = |sensor| {
            let sql = view.totals_sql(sensor);
            let len = view.places.iter().filter(|p| p.sensor == sensor).count();
            self.read(|conn| {
                conn.query_row(&sql, params_from_iter(view.params()), |r| json_row(r, len))
            })
        };
        let parts = thread::scope(|scope| {
            let sensors: Vec<_> = (1..=view.sensors)
                .map(|k| scope.spawn(move || part(Some(k))))
                .collect();
            let mut parts = vec![part(None)];
            for sensor in sensors {
                parts.push(sensor.join().unwrap_or_else(|e| resume_unwind(e)));
            }
            parts.into_iter().collect::<rusqlite::Result<Vec<_>>>()
        })?;
        let mut parts: Vec<_> = parts.into_iter().map(Vec::into_iter).collect();
        Ok(view
            .places
            .iter()
            .map(|p| parts[p.sensor.unwrap_or(0)].next().unwrap_or_default())
            .collect())
    }

    /// Writes every row of the view, in its order, to the CSV file at `path` (created or
    /// replaced), whatever the query's offset and limit, under a header with the stored unit of
    /// every measured column (see [`Column::csv_name`]). Returns the number of rows. The rows
    /// go to `<path>.tmp`, which takes the name when all are written: an export that fails
    /// leaves the previous file as it was.
    pub fn export_csv(&self, q: &Query, path: &Path) -> Result<u64, String> {
        let mut tmp = path.as_os_str().to_owned();
        tmp.push(".tmp");
        let tmp = PathBuf::from(tmp);
        let written = self.write_rows(q, &tmp).and_then(|n| {
            fs::rename(&tmp, path)
                .map(|()| n)
                .map_err(|e| format!("could not write {}: {e}", path.display()))
        });
        if written.is_err() {
            let _ = fs::remove_file(&tmp);
        }
        written
    }

    /// Writes the rows of [`DataReader::export_csv`] to a new file at `path`.
    fn write_rows(&self, q: &Query, path: &Path) -> Result<u64, String> {
        let file = |e: csv::Error| format!("could not write {}: {e}", path.display());
        let mut out = csv::WriterBuilder::new()
            .terminator(csv::Terminator::CRLF)
            .from_path(path)
            .map_err(file)?;
        out.write_record(columns(q.tab, self.sensors).iter().map(Column::csv_name))
            .map_err(file)?;
        let mut written = 0;
        self.read(|conn| {
            self.each_row(conn, q, None, |row| {
                written += 1;
                out.write_record(row.iter().map(csv_field))
                    .map_err(|e| ExportError(file(e)))
            })
        })
        .map_err(|e| e.0)?;
        out.flush().map_err(|e| file(e.into()))?;
        Ok(written)
    }
}

/// Why an export failed, as it is told.
struct ExportError(String);

impl From<rusqlite::Error> for ExportError {
    fn from(e: rusqlite::Error) -> ExportError {
        ExportError(format!("could not read the data: {e}"))
    }
}

fn refused(e: String) -> rusqlite::Error {
    rusqlite::Error::ToSqlConversionFailure(e.into())
}

/// A read-only connection to the database at `path`. What it sorts stays in memory: a temporary
/// file would lie outside the data folder.
fn connect(path: &Path) -> rusqlite::Result<Connection> {
    let conn = Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )?;
    conn.busy_timeout(BUSY_TIMEOUT)?;
    conn.pragma_update(None, "temp_store", "MEMORY")?;
    Ok(conn)
}
