//! The workbook import: importxlsx.rs.

use super::cells::*;
use super::*;
use crate::zip::zip_entries;

const RELS: &str = r#"<Relationships><Relationship Id="rId1" Target="worksheets/a.xml"/><Relationship Id="rId2" Target="/xl/worksheets/b.xml"/></Relationships>"#;
const STYLES: &str = r#"<styleSheet><numFmts><numFmt numFmtId="164" formatCode="yyyy-mm-dd"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="164"/><xf numFmtId="9"/></cellXfs></styleSheet>"#;

fn book(parts: &[(&str, &str)]) -> Vec<u8> {
    let names: Vec<&[u8]> = parts.iter().map(|(name, _)| name.as_bytes()).collect();
    let datas: Vec<&[u8]> = parts.iter().map(|(_, data)| data.as_bytes()).collect();
    zip_entries(&names, &datas)
}

/// A workbook of one sheet.
fn one(properties: &str, rows: &str) -> Vec<u8> {
    let workbook = format!(r#"<workbook>{properties}<sheets><sheet name="S" r:id="rId1"/></sheets></workbook>"#);
    let sheet = format!("<worksheet><sheetData>{rows}</sheetData></worksheet>");
    book(&[("xl/workbook.xml", &workbook), ("xl/_rels/workbook.xml.rels", RELS), ("xl/styles.xml", STYLES), ("xl/worksheets/a.xml", &sheet)])
}

fn tables(out: &Out) -> Vec<&Vec<Vec<String>>> {
    out.blocks.iter().filter_map(|block| if let Block::Table { rows } = block { Some(rows) } else { None }).collect()
}

#[test]
fn serials_dates_and_columns() {
    let text = |serial: f64| serial_to_text(serial, false).unwrap();
    assert_eq!(text(45000.0), "2023-03-15");
    assert_eq!(text(45000.5), "2023-03-15 12:00");
    assert_eq!(text(1.0), "1899-12-31");
    assert_eq!(text(45000.99999), "2023-03-15");
    assert_eq!(text(4e7), "+111416-04");
    assert_eq!(text(-1e6), "-000838-02");
    assert_eq!(column_of("B12"), 1.0);
    assert_eq!(column_of("aa3"), 26.0);
    assert_eq!(column_of("12"), -1.0);
    assert!(looks_like_date_format("dd/mm/yyyy"));
    assert!(looks_like_date_format("h:mm"));
    assert!(!looks_like_date_format("\"day\" 0.00"));
    assert!(!looks_like_date_format("[Red]0.00"));
}

#[test]
fn a_serial_below_one_is_a_time() {
    assert_eq!(serial_to_text(8.5 / 24.0, false).unwrap(), "08:30");
    assert_eq!(serial_to_text(0.999_999, true).unwrap(), "23:59");
}

#[test]
fn a_workbook_counts_its_days_from_1904_when_it_says_so() {
    let row = r#"<row><c s="1"><v>43538</v></c><c s="1"><v>43538.25</v></c><c s="1"><v>0.25</v></c></row>"#;
    let read = |properties: &str| read_workbook(&one(properties, row), "x").unwrap().rows[0].join(" | ");
    assert_eq!(read(r#"<workbookPr date1904="1"/>"#), "2023-03-15 | 2023-03-15 06:00 | 06:00");
    assert_eq!(read(r#"<workbookPr date1904="0"/>"#), "2019-03-14 | 2019-03-14 06:00 | 06:00");
}

#[test]
fn a_workbook_reads_its_cells() {
    let workbook = r#"<workbook><sheets><sheet name="Data" r:id="rId1"/><sheet name="Tasks" r:id="rId2"/></sheets></workbook>"#;
    let strings = "<sst><si><t>Name</t></si><si><r><t>Ri</t></r><r><t>ch</t></r></si></sst>";
    let a = r#"<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row><row r="3" outlineLevel="2"><c r="A3" s="1"><v>45000</v></c><c r="B3" s="2"><v>0.125</v></c><c r="C3" t="b"><v>1</v></c><c t="inlineStr"><is><t>in</t></is></c></row><row r="5"><c r="A5"><v> </v></c></row></sheetData></worksheet>"#;
    let b = r#"<worksheet><sheetData><row><c><v>7</v></c></row></sheetData></worksheet>"#;
    let mut parts = vec![("xl/workbook.xml", workbook), ("xl/_rels/workbook.xml.rels", RELS), ("xl/sharedStrings.xml", strings), ("xl/styles.xml", STYLES), ("xl/worksheets/a.xml", a), ("xl/worksheets/b.xml", b)];
    let bytes = book(&parts);
    let data = Workbook::open(&bytes, "x").unwrap().read(0).unwrap();
    assert_eq!(data.name, "Data");
    assert_eq!(data.rows, vec![vec!["Name", "", "Rich"], vec!["2023-03-15", "12.5%", "TRUE", "in"]]);
    assert_eq!(data.levels, vec![0.0, 2.0]);
    assert_eq!(read_workbook(&bytes, "x").unwrap().rows, vec![vec!["7"]]);
    let out = read_xlsx(&bytes, "x").unwrap();
    assert_eq!(out.blocks.len(), 4);
    assert_eq!(out.blocks[0], Block::Heading { html: "Data".into(), level: 2 });
    parts.pop();
    assert_eq!(read_workbook(&book(&parts), "x").unwrap_err(), "The sheet Tasks is missing from the workbook.");
    assert_eq!(read_xlsx(&book(&parts[1..]), "x").unwrap_err(), "This workbook has no xl/workbook.xml; it is not an Excel file.");
}

#[test]
fn not_a_workbook() {
    assert_eq!(read_xlsx(b"nope", "x.xlsx").unwrap_err(), "x.xlsx is not an Excel workbook (.xlsx).");
}

/// Each row says one cell, in Excel's last column: written out they are gigabytes.
#[test]
fn a_sparse_sheet_is_kept_to_the_limits_and_told() {
    let bytes = one("", &r#"<row><c><v>1</v></c><c r="XFD1"><v>2</v></c></row>"#.repeat(20_000));
    let out = read_xlsx(&bytes, "wide.xlsx").unwrap();
    assert_eq!((tables(&out)[0].len(), tables(&out)[0][0].len()), (2000, 100));
    assert_eq!(out.notes, vec!["wide.xlsx has 20,000 rows; the first 2,000 were kept", "wide.xlsx has 16,384 columns; the first 100 were kept"]);
}

#[test]
fn a_plan_longer_than_the_limits_is_cut_and_told() {
    let sheet = read_workbook(&one("", &r#"<row><c r="CV1"><v>1</v></c></row>"#.repeat(3000)), "x").unwrap();
    assert_eq!((sheet.rows.len(), sheet.height), (2000, 3000));
    assert_eq!(sheet.cut().unwrap(), "Sheet S has 3,000 rows; the first 2,000 were kept");
    assert_eq!(read_workbook(&one("", "<row><c><v>1</v></c></row>"), "x").unwrap().cut(), None);
}

/// One sheet named a thousand times, and one long text a cell away from each other.
#[test]
fn what_is_read_again_and_again_is_counted() {
    let text = "x".repeat(2_000_000);
    let strings = format!("<sst><si><t>{text}</t></si></sst>");
    let sheet = format!("<worksheet><sheetData>{}</sheetData></worksheet>", r#"<row><c t="s"><v>0</v></c></row>"#.repeat(500));
    let workbook = format!("<workbook><sheets>{}</sheets></workbook>", r#"<sheet name="S" r:id="rId1"/>"#.repeat(1000));
    let bytes = book(&[("xl/workbook.xml", &workbook), ("xl/_rels/workbook.xml.rels", RELS), ("xl/sharedStrings.xml", &strings), ("xl/worksheets/a.xml", &sheet)]);
    assert_eq!(read_xlsx(&bytes, "x").unwrap_err(), crate::budget::too_big());
}

/// `cargo test --release big_workbook -- --ignored --nocapture`, with the bench inputs made.
#[test]
#[ignore]
fn a_big_workbook() {
    let path = format!("{}/.cache/noter/bench-formats/big.xlsx", std::env::var("HOME").unwrap());
    let Ok(bytes) = std::fs::read(path) else { return };
    let t = std::time::Instant::now();
    let out = read_xlsx(&bytes, "big.xlsx").unwrap();
    eprintln!("whole import {:?}, {} blocks", t.elapsed(), out.blocks.len());
}
