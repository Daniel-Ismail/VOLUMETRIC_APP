//! The Excel workbook of the period sheets: a bold header row that stays on screen, column
//! widths, numbers as numbers and times as Excel dates.

use chrono::{Datelike, NaiveDateTime, Timelike};
use rust_xlsxwriter::{ExcelDateTime, Format, Workbook, XlsxError};

use crate::export::{Cell, Sheet};

/// Excel takes no longer sheet names.
const NAME_CHARS: usize = 31;

/// How a time cell is shown.
const TIME_FORMAT: &str = "yyyy-mm-dd hh:mm";

/// The bytes of an xlsx file with one worksheet per sheet, in their order. Numbers that are
/// not finite are left empty.
pub fn workbook_bytes(sheets: &[Sheet]) -> Result<Vec<u8>, String> {
    write(sheets).map_err(|e| e.to_string())
}

fn write(sheets: &[Sheet]) -> Result<Vec<u8>, XlsxError> {
    let bold = Format::new().set_bold();
    let time = Format::new().set_num_format(TIME_FORMAT);
    let mut workbook = Workbook::new();
    for sheet in sheets {
        let ws = workbook.add_worksheet();
        ws.set_name(sheet.name.chars().take(NAME_CHARS).collect::<String>())?;
        ws.set_freeze_panes(1, 0)?;
        for (col, &width) in (0u16..).zip(&sheet.widths) {
            ws.set_column_width(col, width)?;
        }
        for (col, title) in (0u16..).zip(&sheet.header) {
            ws.write_with_format(0, col, printable(title), &bold)?;
        }
        for (row, cells) in (1u32..).zip(&sheet.rows) {
            for (col, cell) in (0u16..).zip(cells) {
                match cell {
                    Cell::Text(text) => {
                        ws.write(row, col, printable(text))?;
                    }
                    Cell::Num(x) if x.is_finite() => {
                        ws.write(row, col, *x)?;
                    }
                    Cell::Time(t) => {
                        ws.write_with_format(row, col, &excel_time(*t)?, &time)?;
                    }
                    Cell::Empty | Cell::Num(_) => {}
                }
            }
        }
    }
    workbook.save_to_buffer()
}

/// `text` without control characters other than the tab.
fn printable(text: &str) -> String {
    text.chars().filter(|&c| c >= ' ' || c == '\t').collect()
}

/// `t` to the second as an Excel date; an error for a year Excel does not know.
fn excel_time(t: NaiveDateTime) -> Result<ExcelDateTime, XlsxError> {
    // A year out of range becomes 0, which `from_ymd` refuses.
    let year = u16::try_from(t.year()).unwrap_or(0);
    ExcelDateTime::from_ymd(year, t.month() as u8, t.day() as u8)?.and_hms(
        t.hour() as u16,
        t.minute() as u8,
        t.second(),
    )
}
