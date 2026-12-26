//! The Excel workbook of a period, read back from its zip archive.

use std::io::{Cursor, Read};

use chrono::{NaiveDate, NaiveDateTime};
use zip::ZipArchive;

use mining_sentry_core::export::{Cell, Period, Sheet, SheetContext, export_period, sheets};
use mining_sentry_core::filter::{FillMode, FilterSettings};
use mining_sentry_core::flow::{Integrator, MinuteRow};
use mining_sentry_core::history::VolumeLog;
use mining_sentry_core::settings::Settings;
use mining_sentry_core::units::{TimeBase, Unit};
use mining_sentry_core::workbook::workbook_bytes;

const NAMES: [&str; 5] = ["Summary", "Minutes", "Hours", "Days", "Settings"];

fn at(h: u32, m: u32, s: u32) -> NaiveDateTime {
    NaiveDate::from_ymd_opt(2026, 12, 10)
        .unwrap()
        .and_hms_opt(h, m, s)
        .unwrap()
}

/// The sheets of the last hour before 10:30:20 with the logged `rows`, in m per hour.
fn hour_sheets(rows: Vec<MinuteRow>) -> Vec<Sheet> {
    let now = at(10, 30, 20);
    let mut log = VolumeLog::new();
    log.load(rows, now);
    let idle = Integrator::new(at(8, 0, 0));
    let f = export_period(Period::Hour, &log, &idle, None, 50.0, 30.0, now);
    let filter = FilterSettings {
        on: true,
        max_height_mm: 680.0,
        spike_mm: 120.0,
        confirm: 3,
        fill: FillMode::Hold,
        around: 1,
    };
    let ctx = SheetContext {
        n: 3,
        res: 8,
        mesh: 4,
        link: "COM3 · 921600".to_string(),
        settings_file: r"C:\ms\data\settings.json".to_string(),
        volume_log: r"C:\ms\data\mining_sentry.db".to_string(),
        export_dir: r"C:\ms\exports".to_string(),
    };
    sheets(
        &f,
        &Settings::default(),
        &filter,
        &ctx,
        Unit::M,
        TimeBase::Hour,
        None,
        None,
        now,
    )
}

fn minute(minute: NaiveDateTime, vol_m3: f64) -> MinuteRow {
    MinuteRow {
        minute,
        vol_m3,
        live_s: 60.0,
        mass_t: None,
        speed_mms: 1000.0,
        centre_mm: Some(60.0),
        wander_mm: None,
    }
}

/// The text of one part of the workbook.
fn part(bytes: &[u8], name: &str) -> String {
    let mut archive = ZipArchive::new(Cursor::new(bytes)).unwrap();
    let mut text = String::new();
    archive
        .by_name(name)
        .unwrap()
        .read_to_string(&mut text)
        .unwrap();
    text
}

/// The XML of the sheets, in the workbook's order.
fn sheet_parts(bytes: &[u8]) -> Vec<String> {
    (1..=NAMES.len())
        .map(|i| part(bytes, &format!("xl/worksheets/sheet{i}.xml")))
        .collect()
}

/// The sheet names in the workbook's order.
fn sheet_names(bytes: &[u8]) -> Vec<String> {
    part(bytes, "xl/workbook.xml")
        .split("<sheet name=\"")
        .skip(1)
        .map(|rest| rest.split('"').next().unwrap().to_string())
        .collect()
}

/// The attributes and the content of the cell `at` ("B2"); None when it is not written.
fn cell<'a>(sheet: &'a str, at: &str) -> Option<(&'a str, &'a str)> {
    let start = sheet.find(&format!("<c r=\"{at}\""))?;
    let (attrs, rest) = sheet[start + 2..].split_once('>').unwrap();
    Some((attrs, rest.split("</c>").next().unwrap()))
}

/// The cell format a cell's attributes name, as its `<xf .../>` in the styles.
fn style(bytes: &[u8], attrs: &str) -> String {
    let index: usize = attrs.split(" s=\"").nth(1).unwrap()[..1].parse().unwrap();
    let styles = part(bytes, "xl/styles.xml");
    let formats = styles.split("<cellXfs").nth(1).unwrap();
    let xf = formats.split("<xf ").nth(index + 1).unwrap();
    xf.split('>').next().unwrap().to_string()
}

#[test]
fn workbook_has_five_sheets_with_typed_cells() {
    let tables = hour_sheets(vec![minute(at(10, 0, 0), 0.25), minute(at(10, 1, 0), 0.5)]);
    let bytes = workbook_bytes(&tables).unwrap();
    assert_eq!(sheet_names(&bytes), NAMES);

    for (xml, table) in sheet_parts(&bytes).iter().zip(&tables) {
        assert!(xml.contains("<pane ySplit=\"1\""), "{}", table.name);
        assert!(xml.contains("state=\"frozen\""), "{}", table.name);
        assert!(xml.contains("customWidth=\"1\""), "{}", table.name);
        let (attrs, _) = cell(xml, "A1").unwrap();
        assert!(style(&bytes, attrs).contains("fontId=\"1\""));
    }
    let styles = part(&bytes, "xl/styles.xml");
    assert!(styles.contains("formatCode=\"yyyy-mm-dd hh:mm\""));

    let minutes = part(&bytes, "xl/worksheets/sheet2.xml");
    // 2026-12-10 10:00 as days since 1899-12-30.
    let (attrs, value) = cell(&minutes, "A2").unwrap();
    let days: f64 = value
        .trim_start_matches("<v>")
        .trim_end_matches("</v>")
        .parse()
        .unwrap();
    assert!((days - (46366.0 + 10.0 / 24.0)).abs() < 1e-6, "{days}");
    assert!(style(&bytes, attrs).contains("numFmtId=\"164\""));
    // Numbers are written as numbers, without a type.
    assert_eq!(cell(&minutes, "B2"), Some((" r=\"B2\"", "<v>0.25</v>")));
    assert_eq!(cell(&minutes, "B3"), Some((" r=\"B3\"", "<v>0.5</v>")));
    // No mass without a density.
    assert_eq!(cell(&minutes, "C2"), None);
    // The wander flag is a text.
    assert!(cell(&minutes, "I2").unwrap().0.contains("t=\"s\""));
    assert!(!minutes.contains("<row r=\"4\""));
}

#[test]
fn an_empty_period_gives_headers_only() {
    let mut tables = hour_sheets(Vec::new());
    let bytes = workbook_bytes(&tables).unwrap();
    assert_eq!(sheet_names(&bytes), NAMES);
    let minutes = part(&bytes, "xl/worksheets/sheet2.xml");
    assert!(minutes.contains("<row r=\"1\""));
    assert!(!minutes.contains("<row r=\"2\""));
    let texts = part(&bytes, "xl/sharedStrings.xml");
    for word in ["NaN", "nan", "inf<"] {
        assert!(!texts.contains(word), "{word}");
        for xml in sheet_parts(&bytes) {
            assert!(!xml.contains(word), "{word}");
        }
    }

    // The summary, the settings and the period's empty hours and days are rows of their own
    // (as in the CSV files); sheets without any row are written with their header alone.
    for table in &mut tables {
        table.rows.clear();
    }
    let bytes = workbook_bytes(&tables).unwrap();
    assert_eq!(sheet_names(&bytes), NAMES);
    for xml in sheet_parts(&bytes) {
        assert!(xml.contains("<row r=\"1\""));
        assert!(!xml.contains("<row r=\"2\""));
    }
}

#[test]
fn odd_cells_and_long_names() {
    let sheet = Sheet {
        name: "A name of more than thirty-one characters".to_string(),
        header: vec!["A".to_string(), "B".to_string(), "C".to_string()],
        rows: vec![vec![
            Cell::Num(f64::NAN),
            Cell::Num(f64::NEG_INFINITY),
            Cell::Text("a\u{1}b\tc & <d>".to_string()),
        ]],
        widths: vec![10.0, 20.0],
    };
    let bytes = workbook_bytes(&[sheet]).unwrap();
    assert_eq!(sheet_names(&bytes), ["A name of more than thirty-one "]);
    let xml = part(&bytes, "xl/worksheets/sheet1.xml");
    assert_eq!(cell(&xml, "A2"), None);
    assert_eq!(cell(&xml, "B2"), None);
    assert!(cell(&xml, "C2").is_some());
    // Control characters are left out, as Excel takes none.
    assert!(part(&bytes, "xl/sharedStrings.xml").contains("ab\tc &amp; &lt;d&gt;"));
}
