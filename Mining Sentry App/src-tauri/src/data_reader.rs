//! The read-only reader behind the data page: the check of a query, and the rows, count, totals
//! and CSV export of the view it describes.
//!
//! Every tab is a base `SELECT` over the store's tables. A query wraps it with a time range,
//! filters and an order; column names come only from [`columns`] and every value is a bound
//! parameter, so nothing of a request reaches the SQL text.

use std::fs;
use std::path::{Path, PathBuf};

use chrono::NaiveDateTime;
use rusqlite::types::{Value as SqlValue, ValueRef};
use rusqlite::{Connection, OpenFlags, params_from_iter};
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
    condition(col, &filter)?;
    Ok(filter)
}

/// The column `key` of the catalogue.
fn find<'a>(cols: &'a [Column], tab: Tab, key: &str) -> Result<&'a Column, String> {
    cols.iter()
        .find(|c| c.key == key)
        .ok_or_else(|| format!("no column \"{key}\" on tab \"{}\"", tab.key()))
}

/// The SQL condition of `filter` on `col`, with the values it binds.
fn condition(col: &Column, filter: &Filter) -> Result<(String, Vec<SqlValue>), String> {
    let name = sql_name(col);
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

/// The base `SELECT` of a tab. Events and warnings carry their row number as `row_key`, which
/// is not a column of the page.
fn base(tab: Tab, sensors: usize) -> String {
    match tab {
        Tab::Seconds => {
            let mut sql = "SELECT s.t, s.vol_mm3, s.load_mm3, s.flow_mm3s, s.speed_mms, s.live, \
                           s.centre_mm, s.peak_mm, s.mean_mm, s.occ_pct, s.warn"
                .to_string();
            for k in 1..=sensors {
                for (stored, shown) in [
                    ("vol_mm3", "vol"),
                    ("peak_mm", "peak"),
                    ("blocked", "blocked"),
                    ("rate_hz", "rate"),
                ] {
                    sql += &format!(
                        ", (SELECT ss.{stored} FROM sensor_seconds ss \
                         WHERE ss.t = s.t AND ss.sensor = {k}) AS {shown}_s{k}"
                    );
                }
            }
            sql + " FROM seconds s"
        }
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

/// The total of a column over the view.
fn total(col: &Column) -> String {
    let name = sql_name(col);
    match col.agg {
        Agg::None => "NULL".to_string(),
        Agg::Sum => format!("SUM({name})"),
        Agg::Mean => format!("AVG({name})"),
        Agg::Max => format!("MAX({name})"),
        Agg::Count if col.kind == Kind::Text => format!("COUNT(NULLIF({name}, ''))"),
        Agg::Count => format!("COUNT({name})"),
    }
}

/// A checked query as SQL: everything but the select list and the paging.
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
            for (op, bound) in [(">=", q.from), ("<", q.to.map(|t| q.tab.range_end(t)))] {
                if let Some(t) = bound {
                    conditions.push(format!("{} {op} ?", sql_name(col)));
                    params.push(SqlValue::Text(t.format(q.tab.time_format()).to_string()));
                }
            }
        }
        for filter in &q.filters {
            let (sql, values) = condition(find(&columns, q.tab, &filter.column)?, filter)?;
            conditions.push(sql);
            params.extend(values);
        }
        let mut source = format!("FROM ({}) v", base(q.tab, sensors));
        if !conditions.is_empty() {
            source += &format!(" WHERE {}", conditions.join(" AND "));
        }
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

/// A read-only connection to the store's database.
#[derive(Debug)]
pub struct DataReader {
    conn: Connection,
    sensors: usize,
}

impl DataReader {
    /// Opens the database at `path`, which must exist, for a frame with `sensors` sensors.
    pub fn open(path: &Path, sensors: usize) -> rusqlite::Result<DataReader> {
        let conn = Connection::open_with_flags(
            path,
            OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
        )?;
        conn.busy_timeout(BUSY_TIMEOUT)?;
        Ok(DataReader { conn, sensors })
    }

    #[doc(hidden)]
    pub fn conn(&self) -> &Connection {
        &self.conn
    }

    fn view(&self, q: &Query) -> rusqlite::Result<View> {
        View::new(q, self.sensors).map_err(|e| rusqlite::Error::ToSqlConversionFailure(e.into()))
    }

    /// The page of the view at the query's offset, at most its limit long.
    pub fn query(&self, q: &Query) -> rusqlite::Result<Page> {
        let view = self.view(q)?;
        let paging = [q.limit, q.offset].map(|n| SqlValue::Integer(i64::from(n)));
        let rows = self
            .conn
            .prepare(&format!("{} LIMIT ? OFFSET ?", view.rows_sql()))?
            .query_map(params_from_iter(view.params.iter().chain(&paging)), |r| {
                json_row(r, view.columns.len())
            })?
            .collect::<rusqlite::Result<_>>()?;
        Ok(Page {
            columns: view.columns,
            rows,
        })
    }

    /// The number of rows of the whole view.
    pub fn count(&self, q: &Query) -> rusqlite::Result<u64> {
        let view = self.view(q)?;
        let n: i64 = self.conn.query_row(
            &format!("SELECT COUNT(*) {}", view.source),
            params_from_iter(&view.params),
            |r| r.get(0),
        )?;
        Ok(u64::try_from(n).unwrap_or(0))
    }

    /// The total of each column over the whole view, null for a column without one.
    pub fn totals(&self, q: &Query) -> rusqlite::Result<Vec<Value>> {
        let view = self.view(q)?;
        let list: Vec<String> = view.columns.iter().map(total).collect();
        self.conn.query_row(
            &format!("SELECT {} {}", list.join(", "), view.source),
            params_from_iter(&view.params),
            |r| json_row(r, view.columns.len()),
        )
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
        let db = |e: rusqlite::Error| format!("could not read the data: {e}");
        let file = |e: csv::Error| format!("could not write {}: {e}", path.display());
        let view = self.view(q).map_err(db)?;
        let mut stmt = self.conn.prepare(&view.rows_sql()).map_err(db)?;
        let mut out = csv::WriterBuilder::new()
            .terminator(csv::Terminator::CRLF)
            .from_path(path)
            .map_err(file)?;
        out.write_record(view.columns.iter().map(Column::csv_name))
            .map_err(file)?;
        let mut written = 0;
        let mut rows = stmt.query(params_from_iter(&view.params)).map_err(db)?;
        while let Some(row) = rows.next().map_err(db)? {
            let values = json_row(row, view.columns.len()).map_err(db)?;
            out.write_record(values.iter().map(csv_field))
                .map_err(file)?;
            written += 1;
        }
        out.flush().map_err(|e| file(e.into()))?;
        Ok(written)
    }
}
