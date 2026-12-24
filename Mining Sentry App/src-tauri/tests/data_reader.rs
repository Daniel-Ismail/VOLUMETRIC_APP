//! The read-only reader behind the data page: columns, paging, filters, totals and the CSV export.

use std::fs;
use std::path::PathBuf;

use chrono::{Duration, NaiveDate, NaiveDateTime};
use mining_sentry_core::flow::MinuteRow;
use mining_sentry_lib::data_reader::{Agg, DataReader, Filter, Kind, Op, Query, Tab, columns};
use mining_sentry_lib::store::{RecordingRow, SecondRow, SensorSecondRow, Store, StoreMsg};
use serde_json::{Value, json};

const SENSORS: usize = 3;
const SECONDS: u32 = 1200;

fn at(month: u32, d: u32, h: u32, m: u32, s: u32) -> NaiveDateTime {
    NaiveDate::from_ymd_opt(2026, month, d)
        .unwrap()
        .and_hms_opt(h, m, s)
        .unwrap()
}

fn second_msgs(i: u32) -> [StoreMsg; 2] {
    let t = at(12, 23, 10, 0, 0) + Duration::seconds(i64::from(i));
    let x = f64::from(i);
    [
        StoreMsg::Second(SecondRow {
            t_wall: t,
            flow_mm3s: x,
            speed_mms: 1500.0,
            vol_mm3: x,
            live: i.is_multiple_of(2),
            centre_mm: None,
            peak_mm: Some(f64::from(i % 400)),
            mean_mm: Some(40.0),
            occ_pct: Some(55.0),
            load_mm3: Some(2.0 * x),
            warn: if i.is_multiple_of(10) { "wander" } else { "" }.to_string(),
        }),
        StoreMsg::SensorSeconds(
            (0..SENSORS as u8)
                .map(|k| SensorSecondRow {
                    t_wall: t,
                    sensor: k + 1,
                    vol_mm3: Some(10.0 * x + f64::from(k)),
                    peak_mm: Some(f64::from(k)),
                    blocked: u32::from(k),
                    rate_hz: 14.5,
                })
                .collect(),
        ),
    ]
}

/// Minute `m` of an hour: the speed is 1000 + m, the wander m and one second in it had a warning.
fn minute_msg(d: u32, h: u32, m: u32) -> StoreMsg {
    StoreMsg::Minute {
        row: MinuteRow {
            minute: at(12, d, h, m, 0),
            vol_m3: 0.5,
            live_s: 60.0,
            mass_t: Some(1.5),
            speed_mms: 1000.0 + f64::from(m),
            centre_mm: Some(-2.0),
            wander_mm: Some(f64::from(m)),
        },
        warn_s: 1,
    }
}

fn warning(key: &str, began: NaiveDateTime, ended: Option<NaiveDateTime>) -> Vec<StoreMsg> {
    let mut msgs = vec![StoreMsg::WarningBegin {
        key: key.to_string(),
        text: format!("{key} text"),
        began,
    }];
    msgs.extend(ended.map(|ended| StoreMsg::WarningEnd {
        key: key.to_string(),
        ended,
    }));
    msgs
}

/// A folder with the test database, removed at the end of the test.
struct Fixture {
    dir: PathBuf,
    reader: DataReader,
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.dir);
    }
}

impl Fixture {
    fn new(name: &str) -> Fixture {
        let dir = std::env::temp_dir().join(format!(
            "mining-sentry-data-reader-{name}-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("mining_sentry.db");
        let mut batch: Vec<StoreMsg> = (0..SECONDS).flat_map(second_msgs).collect();
        for h in [10, 11] {
            batch.extend((0..60).map(|m| minute_msg(23, h, m)));
        }
        batch.extend((0..10).map(|m| minute_msg(24, 0, m)));
        // All in the same second: only the order of writing tells them apart.
        batch.extend((0..5).map(|i| StoreMsg::Event {
            t: at(12, 23, 10, 0, 0),
            kind: "info".to_string(),
            text: format!("event {i}"),
        }));
        // Early in the year, so the open span lies in the past of any clock running this.
        let day = |s| at(1, 5, 9, 0, s);
        batch.extend(warning("wander", day(0), Some(day(30))));
        batch.extend(warning("blocked", day(10), Some(day(15))));
        batch.extend(warning("spill", day(20), None));
        batch.extend([1, 2].map(|id| {
            StoreMsg::RecordingStart(RecordingRow {
                id,
                started: at(12, 23, 10, id as u32, 0),
                stopped: (id == 1).then(|| at(12, 23, 10, 1, 30)),
                title: format!("Recording {id}"),
                path: format!("exports/recording_{id}.csv"),
                frames: 100 * id as u64,
            })
        }));
        Store::open(&path).unwrap().apply(&batch).unwrap();
        let reader = DataReader::open(&path, SENSORS).unwrap();
        Fixture { dir, reader }
    }

    fn rows(&self, query: Value) -> Vec<Vec<Value>> {
        self.reader.query(&parse(query)).unwrap().rows
    }

    fn count(&self, query: Value) -> u64 {
        self.reader.count(&parse(query)).unwrap()
    }

    /// The total of column `key`.
    fn total(&self, query: Value, key: &str) -> Value {
        let q = parse(query);
        self.reader.totals(&q).unwrap()[index(q.tab, key)].clone()
    }
}

fn parse(query: Value) -> Query {
    Query::from_json(&query, SENSORS).unwrap()
}

fn refusal(query: Value) -> String {
    Query::from_json(&query, SENSORS).unwrap_err()
}

fn index(tab: Tab, key: &str) -> usize {
    columns(tab, SENSORS)
        .iter()
        .position(|c| c.key == key)
        .unwrap()
}

#[test]
fn seconds_page_has_the_sensor_columns() {
    let f = Fixture::new("seconds");
    let cols = columns(Tab::Seconds, SENSORS);
    let keys: Vec<&str> = cols.iter().map(|c| c.key.as_str()).collect();
    assert_eq!(keys.len(), 23);
    assert_eq!(
        keys[18..],
        ["vol_s3", "peak_s3", "blocked_s3", "rate_s3", "warn"]
    );
    assert_eq!(
        serde_json::to_value(&cols[10]).unwrap(),
        json!({"key": "vol_s1", "title": "On belt S1", "kind": "number", "measure": "mm3", "agg": "mean"})
    );

    let page = f
        .reader
        .query(&parse(json!({"tab": "seconds", "limit": 500, "offset": 0})))
        .unwrap();
    assert_eq!(page.columns, cols);
    assert_eq!(page.rows.len(), 500);
    assert_eq!(page.rows[0][0], "2026-12-23 10:00:00");
    assert_eq!(page.rows[0][10], 0.0);
    // Second 7: counted, on belt, live, no centre, the figures of S3, no warning.
    let row = &page.rows[7];
    assert_eq!(row[1], 7.0);
    assert_eq!(row[2], 14.0);
    assert_eq!(row[5], 0);
    assert_eq!(row[6], Value::Null);
    assert_eq!(
        row[18..],
        [json!(72.0), json!(2.0), json!(2), json!(14.5), json!("")]
    );

    let desc = f.rows(json!({"tab": "seconds", "sort": ["t", "desc"]}));
    assert_eq!(desc[0][0], "2026-12-23 10:19:59");
    let last = f.rows(json!({"tab": "seconds", "offset": 1000}));
    assert_eq!(last.len(), 200);
    assert_eq!(last[0][0], "2026-12-23 10:16:40");
}

#[test]
fn filters_count_and_totals() {
    let f = Fixture::new("filters");
    let peak =
        json!({"tab": "seconds", "filters": [{"column": "peak_mm", "op": "min", "value": 200}]});
    assert_eq!(f.count(peak.clone()), 600);
    assert_eq!(
        f.total(peak, "vol_mm3"),
        f64::from((0..SECONDS).filter(|i| i % 400 >= 200).sum::<u32>())
    );
    assert_eq!(
        f.count(
            json!({"tab": "seconds", "filters": [{"column": "peak_s3", "op": "max", "value": 1}]})
        ),
        0
    );
    let warn = json!({"tab": "seconds", "filters": [{"column": "warn", "op": "contains", "value": "wan"}]});
    assert_eq!(f.count(warn), 120);
    let minute =
        json!({"tab": "seconds", "from": "2026-12-23T10:10:00", "to": "2026-12-23T10:11:00"});
    assert_eq!(f.count(minute.clone()), 60);
    let rows = f.rows(minute);
    assert_eq!(rows[0][0], "2026-12-23 10:10:00");
    assert_eq!(rows[59][0], "2026-12-23 10:10:59");

    // The totals look at every row, whatever the page.
    let all = json!({"tab": "seconds", "offset": 100, "limit": 1, "sort": ["t", "desc"]});
    assert_eq!(f.count(all.clone()), 1200);
    let totals = f.reader.totals(&parse(all.clone())).unwrap();
    assert_eq!(totals.len(), 23);
    assert_eq!(totals[0], Value::Null);
    assert_eq!(
        f.total(all.clone(), "vol_mm3"),
        f64::from((0..SECONDS).sum::<u32>())
    );
    assert_eq!(f.total(all.clone(), "load_mm3"), 1199.0);
    assert_eq!(f.total(all.clone(), "live"), 600);
    assert_eq!(f.total(all.clone(), "peak_mm"), 399.0);
    assert_eq!(f.total(all, "warn"), 120);
}

#[test]
fn hours_and_days_aggregate_minutes() {
    let f = Fixture::new("hours");
    let hours = f.rows(json!({"tab": "hours"}));
    let figures = |rows: &[Vec<Value>], tab, key| -> Vec<Value> {
        rows.iter().map(|r| r[index(tab, key)].clone()).collect()
    };
    assert_eq!(
        figures(&hours, Tab::Hours, "hour"),
        ["2026-12-23 10:00", "2026-12-23 11:00", "2026-12-24 00:00"]
    );
    assert_eq!(figures(&hours, Tab::Hours, "vol_m3"), [30.0, 30.0, 5.0]);
    assert_eq!(figures(&hours, Tab::Hours, "mass_t"), [90.0, 90.0, 15.0]);
    assert_eq!(
        figures(&hours, Tab::Hours, "speed_mms"),
        [1029.5, 1029.5, 1004.5]
    );
    assert_eq!(
        figures(&hours, Tab::Hours, "live_s"),
        [3600.0, 3600.0, 600.0]
    );
    assert_eq!(figures(&hours, Tab::Hours, "centre_mm"), [-2.0, -2.0, -2.0]);
    assert_eq!(figures(&hours, Tab::Hours, "wander_mm"), [59.0, 59.0, 9.0]);
    assert_eq!(figures(&hours, Tab::Hours, "warn_s"), [60, 60, 10]);

    let days = f.rows(json!({"tab": "days"}));
    assert_eq!(
        figures(&days, Tab::Days, "day"),
        ["2026-12-23", "2026-12-24"]
    );
    assert_eq!(figures(&days, Tab::Days, "vol_m3"), [60.0, 5.0]);
    assert_eq!(figures(&days, Tab::Days, "warn_s"), [120, 10]);
    for (tab, first) in [("days", "2026-12-24"), ("hours", "2026-12-24 00:00")] {
        let later = f.rows(json!({"tab": tab, "from": "2026-12-24T00:00:00"}));
        assert_eq!(later.len(), 1);
        assert_eq!(later[0][0], first);
    }

    // A range that starts or ends within a unit takes the whole of it; an aligned end does not
    // take the unit it starts.
    let first_column = |tab: &str, from: &str, to: &str| -> Vec<Value> {
        f.rows(json!({"tab": tab, "from": from, "to": to}))
            .into_iter()
            .map(|r| r[0].clone())
            .collect()
    };
    assert_eq!(
        first_column("hours", "2026-12-23T10:30:00", "2026-12-23T11:30:00"),
        ["2026-12-23 10:00", "2026-12-23 11:00"]
    );
    assert_eq!(
        first_column("hours", "2026-12-23T10:30:00", "2026-12-23T11:00:00"),
        ["2026-12-23 10:00"]
    );
    assert_eq!(
        first_column("days", "2026-12-23T12:00:00", "2026-12-24T00:05:00"),
        ["2026-12-23", "2026-12-24"]
    );
    assert_eq!(
        first_column("days", "2026-12-23T12:00:00", "2026-12-24T00:00:00"),
        ["2026-12-23"]
    );
    assert_eq!(
        first_column("minutes", "2026-12-23T11:00:30", "2026-12-23T11:01:01"),
        ["2026-12-23 11:00", "2026-12-23 11:01"]
    );

    // The minutes themselves.
    let range =
        json!({"tab": "minutes", "from": "2026-12-23T11:00:00", "to": "2026-12-23T11:05:00"});
    let minutes = f.rows(range.clone());
    assert_eq!(minutes.len(), 5);
    assert_eq!(minutes[0][0], "2026-12-23 11:00");
    assert_eq!(f.total(range, "vol_m3"), 2.5);
}

#[test]
fn warnings_events_and_recordings_tabs() {
    let f = Fixture::new("tabs");
    let warnings = f.rows(json!({"tab": "warnings", "sort": ["began", "desc"]}));
    assert_eq!(warnings.len(), 3);
    assert_eq!(warnings[0][0], "2026-01-05 09:00:20");
    assert_eq!(warnings[0][1], Value::Null);
    assert!(warnings[0][2].as_i64().unwrap() > 0, "{:?}", warnings[0]);
    assert_eq!(
        warnings[2],
        [
            json!("2026-01-05 09:00:00"),
            json!("2026-01-05 09:00:30"),
            json!(30),
            json!("wander"),
            json!("wander text")
        ]
    );

    let events = f.rows(json!({"tab": "events"}));
    assert_eq!(events.len(), 5);
    assert_eq!(events[4], ["2026-12-23 10:00:00", "info", "event 4"]);
    // Rows that sort alike keep one order, so the pages neither repeat nor miss any.
    let paged: Vec<Value> = (0..5)
        .flat_map(|i| {
            f.rows(json!({"tab": "events", "sort": ["kind", "asc"], "limit": 1, "offset": i}))
        })
        .map(|r| r[2].clone())
        .collect();
    assert_eq!(
        paged,
        ["event 0", "event 1", "event 2", "event 3", "event 4"]
    );

    let recordings = f.rows(json!({"tab": "recordings"}));
    assert_eq!(recordings.len(), 2);
    assert_eq!(
        recordings[0],
        [
            json!(1),
            json!("2026-12-23 10:01:00"),
            json!("2026-12-23 10:01:30"),
            json!("Recording 1"),
            json!(100),
            json!("exports/recording_1.csv")
        ]
    );
    assert_eq!(recordings[1][2], Value::Null);
    // The time range looks at the start, not at the number in the first column.
    let later = f.rows(json!({"tab": "recordings", "from": "2026-12-23T10:02:00"}));
    assert_eq!(later.len(), 1);
    assert_eq!(later[0][0], 2);
}

#[test]
fn csv_export_writes_every_row() {
    let f = Fixture::new("csv");
    let path = f.dir.join("seconds.csv");
    // A longer file is replaced, not written over.
    fs::write(&path, "old\r\n".repeat(100_000)).unwrap();
    let q = parse(json!({"tab": "seconds", "limit": 500, "offset": 20}));
    assert_eq!(f.reader.export_csv(&q, &path).unwrap(), 1200);
    let text = fs::read_to_string(&path).unwrap();
    assert_eq!(text.matches("\r\n").count(), 1201);
    assert_eq!(text.matches('\n').count(), 1201);
    assert!(text.starts_with("t,vol_mm3,load_mm3,"), "{}", &text[..60]);
    let lines: Vec<&str> = text.lines().collect();
    // The missing centre is an empty field.
    assert_eq!(
        lines[1],
        "2026-12-23 10:00:00,0,0,0,1500,1,,0,40,55,0,0,0,14.5,1,1,1,14.5,2,2,2,14.5,wander"
    );
    assert!(lines[501].starts_with("2026-12-23 10:08:20,500,1000,"));
    assert!(lines[1200].starts_with("2026-12-23 10:19:59,1199,2398,"));

    // The filters and the order are those of the view.
    let q = parse(json!({"tab": "warnings", "sort": ["began", "desc"],
        "filters": [{"column": "key", "op": "in", "value": ["wander", "blocked"]}]}));
    assert_eq!(f.reader.export_csv(&q, &path).unwrap(), 2);
    assert_eq!(
        fs::read_to_string(&path).unwrap(),
        "began,ended,duration_s,key,text\r\n\
         2026-01-05 09:00:10,2026-01-05 09:00:15,5,blocked,blocked text\r\n\
         2026-01-05 09:00:00,2026-01-05 09:00:30,30,wander,wander text\r\n"
    );
    assert!(
        f.reader
            .export_csv(&q, &f.dir.join("none").join("x.csv"))
            .is_err()
    );
}

#[test]
fn the_csv_header_names_the_unit_of_every_measured_column() {
    let f = Fixture::new("csv-header");
    let path = f.dir.join("header.csv");
    let header = |tab: &str| {
        let q = parse(json!({"tab": tab}));
        f.reader.export_csv(&q, &path).unwrap();
        let text = fs::read_to_string(&path).unwrap();
        text.lines().next().unwrap().to_string()
    };
    assert_eq!(
        header("seconds"),
        "t,vol_mm3,load_mm3,flow_mm3s,speed_mms,live,centre_mm,peak_mm,mean_mm,occ_pct,\
         vol_s1_mm3,peak_s1_mm,blocked_s1,rate_s1_hz,\
         vol_s2_mm3,peak_s2_mm,blocked_s2,rate_s2_hz,\
         vol_s3_mm3,peak_s3_mm,blocked_s3,rate_s3_hz,warn"
    );
    assert_eq!(
        header("minutes"),
        "minute,vol_m3,mass_t,speed_mms,live_s,centre_mm,wander_mm,warn_s"
    );
    assert_eq!(header("warnings"), "began,ended,duration_s,key,text");
    // The keys of the columns stay as they are.
    let keys: Vec<String> = columns(Tab::Seconds, 1)
        .into_iter()
        .map(|c| c.key)
        .collect();
    assert_eq!(
        keys[10..],
        ["vol_s1", "peak_s1", "blocked_s1", "rate_s1", "warn"]
    );
}

#[test]
fn a_failed_export_keeps_the_previous_file() {
    let f = Fixture::new("failed-export");
    let path = f.dir.join("days.csv");
    let tmp = f.dir.join("days.csv.tmp");
    let q = parse(json!({"tab": "days"}));
    assert_eq!(f.reader.export_csv(&q, &path).unwrap(), 2);
    let before = fs::read_to_string(&path).unwrap();
    assert!(!tmp.exists());

    // Warning seconds whose sum overflows fail while the rows are read.
    rusqlite::Connection::open(f.dir.join("mining_sentry.db"))
        .unwrap()
        .execute("UPDATE minutes SET warn_s = 9223372036854775807", [])
        .unwrap();
    let error = f.reader.export_csv(&q, &path).unwrap_err();
    assert!(error.contains("overflow"), "{error}");
    assert_eq!(fs::read_to_string(&path).unwrap(), before);
    assert!(!tmp.exists());

    // Nor is anything left when the finished file cannot take its name.
    let taken = f.dir.join("taken.csv");
    fs::create_dir(&taken).unwrap();
    let q = parse(json!({"tab": "events"}));
    assert!(f.reader.export_csv(&q, &taken).is_err());
    assert!(!f.dir.join("taken.csv.tmp").exists());
}

#[test]
fn a_reversed_time_range_is_refused() {
    let range = |from: &str, to: &str| json!({"tab": "seconds", "from": from, "to": to});
    let error = refusal(range("2026-12-24T00:00:00", "2026-12-23T10:00:00"));
    assert_eq!(
        error,
        "to is before from: 2026-12-23T10:00:00 < 2026-12-24T00:00:00"
    );
    // An empty range is no error.
    parse(range("2026-12-24T00:00:00", "2026-12-24T00:00:00"));
}

#[test]
fn unknown_columns_are_refused() {
    assert_eq!(
        refusal(json!({"tab": "seconds", "sort": ["drop table", "asc"]})),
        r#"no column "drop table" on tab "seconds""#
    );
    let filter = |column: &str, op: &str, value: Value| json!({"tab": "seconds", "filters": [{"column": column, "op": op, "value": value}]});
    assert_eq!(
        refusal(filter("nope", "min", json!(1))),
        r#"no column "nope" on tab "seconds""#
    );
    // There is no fourth sensor.
    assert!(refusal(filter("vol_s4", "min", json!(1))).contains("vol_s4"));
    assert_eq!(
        refusal(filter("t", "like", json!("x"))),
        r#"unknown op "like""#
    );
    assert_eq!(refusal(json!({"tab": "secret"})), r#"unknown tab "secret""#);
    assert!(refusal(json!({"tab": "seconds", "sort": ["t", "up"]})).contains("up"));
    assert!(refusal(json!({"tab": "seconds", "from": "yesterday"})).contains("yesterday"));
    assert!(refusal(json!({"tab": "seconds", "to": "2026-12-23"})).contains("2026-12-23"));
    // A value that does not fit its column would compare as nonsense.
    assert!(refusal(filter("peak_mm", "min", json!("200"))).contains("peak_mm"));
    assert!(refusal(filter("warn", "in", json!("wander"))).contains("warn"));

    assert_eq!(parse(json!({"tab": "seconds", "limit": 5000})).limit, 1000);
    assert_eq!(parse(json!({"tab": "seconds", "limit": 0})).limit, 1);
    let q = parse(json!({"tab": "seconds"}));
    assert_eq!((q.offset, q.limit), (0, 500));

    // A query built without the check is refused by the reader as well.
    let f = Fixture::new("refused");
    let sorted = Query {
        sort: Some(("nope".to_string(), true)),
        ..q.clone()
    };
    assert!(f.reader.query(&sorted).is_err());
    let filtered = Query {
        filters: vec![Filter {
            column: "nope".to_string(),
            op: Op::Min,
            value: json!(1),
        }],
        ..q
    };
    assert!(f.reader.count(&filtered).is_err());
    assert!(f.reader.totals(&filtered).is_err());
    let csv = f.dir.join("refused.csv");
    assert!(f.reader.export_csv(&filtered, &csv).is_err());
    assert!(!csv.exists());
}

#[test]
fn values_are_bound_not_spliced() {
    let f = Fixture::new("bound");
    let contains = |tab: &str, column: &str, value: &str| {
        f.rows(
            json!({"tab": tab, "filters": [{"column": column, "op": "contains", "value": value}]}),
        )
        .len()
    };
    assert_eq!(contains("seconds", "warn", "' OR 1=1 --"), 0);
    // The wildcards of LIKE stand for themselves.
    for wildcard in ["%", "_", "\\"] {
        assert_eq!(contains("events", "text", wildcard), 0);
    }
    let keys = |keys: Value| -> Vec<Value> {
        f.rows(
            json!({"tab": "warnings", "filters": [{"column": "key", "op": "in", "value": keys}]}),
        )
        .into_iter()
        .map(|r| r[3].clone())
        .collect()
    };
    assert_eq!(keys(json!(["wander", "spill"])), ["wander", "spill"]);
    assert!(keys(json!([])).is_empty());
}

#[test]
fn the_reader_is_read_only() {
    let f = Fixture::new("read-only");
    assert!(
        f.reader
            .conn()
            .execute("INSERT INTO events(t, kind, text) VALUES ('x','y','z')", [])
            .is_err()
    );
    assert_eq!(f.count(json!({"tab": "events"})), 5);
    let missing = f.dir.join("missing.db");
    assert!(DataReader::open(&missing, SENSORS).is_err());
    assert!(!missing.exists());
}

#[test]
fn every_tab_names_its_columns() {
    for (key, tab, expected) in [
        (
            "minutes",
            Tab::Minutes,
            "minute,vol_m3,mass_t,speed_mms,live_s,centre_mm,wander_mm,warn_s",
        ),
        (
            "hours",
            Tab::Hours,
            "hour,vol_m3,mass_t,speed_mms,live_s,centre_mm,wander_mm,warn_s",
        ),
        (
            "days",
            Tab::Days,
            "day,vol_m3,mass_t,speed_mms,live_s,centre_mm,wander_mm,warn_s",
        ),
        ("events", Tab::Events, "t,kind,text"),
        ("warnings", Tab::Warnings, "began,ended,duration_s,key,text"),
        (
            "recordings",
            Tab::Recordings,
            "id,started,stopped,title,frames,path",
        ),
        (
            "seconds",
            Tab::Seconds,
            "t,vol_mm3,load_mm3,flow_mm3s,speed_mms,live,centre_mm,peak_mm,mean_mm,occ_pct,warn",
        ),
    ] {
        assert_eq!(Tab::parse(key), Some(tab));
        assert_eq!(tab.key(), key);
        let cols = columns(tab, 0);
        let keys: Vec<&str> = cols.iter().map(|c| c.key.as_str()).collect();
        assert_eq!(keys.join(","), expected);
        assert!(
            cols.iter()
                .all(|c| c.kind != Kind::Time || c.agg == Agg::None)
        );
    }
}
