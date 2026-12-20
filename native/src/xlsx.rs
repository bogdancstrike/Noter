//! `tablesToXlsx` from `src/bun/xlsx.ts` in Rust: tables as an Excel
//! workbook, one sheet each, numbers as numbers, the header row bold,
//! frozen and filtered. Every part is the script's, byte for byte (the
//! differential tests unzip both and compare); the zip around them is
//! zip.rs's, a large sheet deflated on every core.
//!
//! The plan export (`toXlsx`) stays in the script: it is built from the
//! schedule, and a plan is never large enough for it to take time.

use crate::js::{self, Fallible};
use crate::zip::zip_entries;
use napi::bindgen_prelude::Buffer;
use napi_derive::napi;
use serde::Deserialize;
use std::fmt::Write;

const MAIN: &str = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const RELS: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const HEAD: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>"#;
/// The header row's style id (`S.head`).
const STYLE_HEAD: u32 = 1;
const MAX_INDENT: u32 = 8;

#[derive(Deserialize)]
pub struct TableSheet {
    name: String,
    rows: Vec<Vec<String>>,
    header: bool,
}

enum Cell<'t> {
    Text(&'t str, u32),
    Number(f64),
    Blank,
}

struct Sheet<'t> {
    name: String,
    widths: Vec<usize>,
    rows: Vec<Vec<Cell<'t>>>,
    header: bool,
}

fn column_name(index: usize) -> String {
    let mut name = Vec::new();
    let mut n = index + 1;
    while n > 0 {
        name.push(b'A' + ((n - 1) % 26) as u8);
        n = (n - 1) / 26;
    }
    name.reverse();
    String::from_utf8(name).expect("letters")
}

fn styles() -> String {
    let xf = |font: u32, fill: u32, num_fmt: u32, extra: &str| {
        format!(
            r#"<xf numFmtId="{num_fmt}" fontId="{font}" fillId="{fill}" borderId="0" xfId="0"{}{}{}{extra}"#,
            if num_fmt != 0 { r#" applyNumberFormat="1""# } else { "" },
            if font != 0 { r#" applyFont="1""# } else { "" },
            if fill != 0 { r#" applyFill="1""# } else { "" },
        )
    };
    let mut xfs: Vec<String> = [(0, 0, 0), (1, 2, 0), (0, 0, 164), (1, 0, 0), (1, 0, 164), (0, 0, 9), (1, 0, 9), (0, 0, 165), (1, 0, 165)]
        .iter()
        .map(|&(font, fill, num_fmt)| format!("{}/>", xf(font, fill, num_fmt, "")))
        .collect();
    // Name cells, indented one step per outline level, plain and bold.
    for level in 0..MAX_INDENT {
        for bold in [0, 1] {
            xfs.push(format!(r#"{}><alignment indent="{level}"/></xf>"#, xf(bold, 0, 0, r#" applyAlignment="1""#)));
        }
    }
    format!(
        concat!(
            "{head}",
            r#"<styleSheet xmlns="{main}">"#,
            r#"<numFmts count="2"><numFmt numFmtId="164" formatCode="ddd d mmm yyyy"/><numFmt numFmtId="165" formatCode="ddd d mmm yyyy hh:mm"/></numFmts>"#,
            r#"<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>"#,
            r#"<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>"#,
            r#"<fill><patternFill patternType="solid"><fgColor rgb="FFE8EEF5"/><bgColor indexed="64"/></patternFill></fill></fills>"#,
            r#"<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>"#,
            r#"<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>"#,
            r#"<cellXfs count="{count}">{xfs}</cellXfs>"#,
            r#"<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>"#,
            "</styleSheet>"
        ),
        head = HEAD,
        main = MAIN,
        count = xfs.len(),
        xfs = xfs.concat()
    )
}

fn escape_xml(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    js::escape_xml_into(text, &mut out);
    out
}

fn sheet_xml(sheet: &Sheet) -> String {
    let width = sheet.rows.iter().map(Vec::len).max().unwrap_or(0).max(1);
    let last = format!("{}{}", column_name(width - 1), sheet.rows.len().max(1));
    let mut out = String::with_capacity(sheet.rows.len() * 64 + 1024);
    out.push_str(HEAD);
    let _ = write!(out, r#"<worksheet xmlns="{MAIN}" xmlns:r="{RELS}">"#);
    // Summary rows sit above their detail, as in Project.
    out.push_str(r#"<sheetPr><outlinePr summaryBelow="0"/></sheetPr>"#);
    let _ = write!(out, r#"<dimension ref="A1:{last}"/>"#);
    out.push_str(r#"<sheetViews><sheetView workbookViewId="0">"#);
    if sheet.header {
        out.push_str(r#"<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>"#);
    }
    out.push_str(r#"</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols>"#);
    for (i, w) in sheet.widths.iter().enumerate() {
        let _ = write!(out, r#"<col min="{0}" max="{0}" width="{w}" customWidth="1"/>"#, i + 1);
    }
    out.push_str("</cols><sheetData>");
    let mut columns: Vec<String> = Vec::new();
    for (r, row) in sheet.rows.iter().enumerate() {
        while columns.len() < row.len() {
            columns.push(column_name(columns.len()));
        }
        let _ = write!(out, r#"<row r="{}">"#, r + 1);
        for (c, cell) in row.iter().enumerate() {
            let _ = write!(out, r#"<c r="{}{}""#, columns[c], r + 1);
            match cell {
                Cell::Blank => out.push_str("/>"),
                Cell::Number(value) => {
                    let _ = write!(out, "><v>{}</v></c>", js::number_to_string(*value));
                }
                Cell::Text(text, style) => {
                    if *style != 0 {
                        let _ = write!(out, r#" s="{style}""#);
                    }
                    out.push_str(r#" t="inlineStr"><is><t xml:space="preserve">"#);
                    js::escape_xml_into(text, &mut out);
                    out.push_str("</t></is></c>");
                }
            }
        }
        out.push_str("</row>");
    }
    out.push_str("</sheetData>");
    if sheet.header && sheet.rows.len() > 1 {
        let _ = write!(out, r#"<autoFilter ref="A1:{last}"/>"#);
    }
    out.push_str("</worksheet>");
    out
}

/// The workbook's parts around its sheets, zipped (`workbook`).
fn workbook(sheets: &[Sheet]) -> Vec<u8> {
    let mut types = format!(
        r#"{HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>"#
    );
    for i in 0..sheets.len() {
        let _ = write!(types, r#"<Override PartName="/xl/worksheets/sheet{}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>"#, i + 1);
    }
    types.push_str("</Types>");
    let root_rels = format!(
        r#"{HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>"#
    );
    let mut book = format!(r#"{HEAD}<workbook xmlns="{MAIN}" xmlns:r="{RELS}"><sheets>"#);
    for (i, sheet) in sheets.iter().enumerate() {
        let _ = write!(book, r#"<sheet name="{}" sheetId="{}" r:id="rId{}"/>"#, escape_xml(&sheet.name), i + 1, i + 1);
    }
    book.push_str("</sheets>");
    let mut names = String::new();
    for (i, sheet) in sheets.iter().enumerate() {
        if sheet.header && sheet.rows.len() > 1 {
            let widest = sheet.rows.iter().map(Vec::len).max().unwrap_or(0);
            // The script's own: the name as it is, not escaped.
            let _ = write!(
                names,
                r#"<definedName name="_xlnm._FilterDatabase" localSheetId="{i}" hidden="1">'{}'!$A$1:${}${}</definedName>"#,
                sheet.name,
                // columnName(-1) is "" in the script: rows all empty.
                if widest == 0 { String::new() } else { column_name(widest - 1) },
                sheet.rows.len()
            );
        }
    }
    if !names.is_empty() {
        let _ = write!(book, "<definedNames>{names}</definedNames>");
    }
    book.push_str("</workbook>");
    let mut rels = format!(r#"{HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">"#);
    for i in 0..sheets.len() {
        let _ = write!(rels, r#"<Relationship Id="rId{0}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet{0}.xml"/>"#, i + 1);
    }
    let _ = write!(rels, r#"<Relationship Id="rId{}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>"#, sheets.len() + 1);

    let sheet_parts: Vec<String> = {
        use rayon::prelude::*;
        sheets.par_iter().map(sheet_xml).collect()
    };
    let sheet_names: Vec<String> = (0..sheets.len()).map(|i| format!("xl/worksheets/sheet{}.xml", i + 1)).collect();
    let styles = styles();
    let mut names: Vec<&[u8]> = vec![b"[Content_Types].xml", b"_rels/.rels", b"xl/workbook.xml", b"xl/_rels/workbook.xml.rels", b"xl/styles.xml"];
    let mut datas: Vec<&[u8]> = vec![types.as_bytes(), root_rels.as_bytes(), book.as_bytes(), rels.as_bytes(), styles.as_bytes()];
    for (name, data) in sheet_names.iter().zip(&sheet_parts) {
        names.push(name.as_bytes());
        datas.push(data.as_bytes());
    }
    zip_entries(&names, &datas)
}

/// `text.slice(0, n)` in UTF-16 units; a surrogate pair cut in two is the script's alone.
fn slice_units(text: &str, n: usize) -> Fallible<String> {
    let mut units = 0;
    for (at, c) in text.char_indices() {
        let width = c.len_utf16();
        if units + width > n {
            return if units < n { js::fallback() } else { Ok(text[..at].to_string()) };
        }
        units += width;
    }
    Ok(text.to_string())
}

/// Excel's limits on a sheet name: 31 characters, none of : \ / ? * [ ], unique in the book.
fn sheet_names(raw: &[&str]) -> Fallible<Vec<String>> {
    let mut used: Vec<String> = Vec::new();
    let mut out = Vec::new();
    for (i, raw) in raw.iter().enumerate() {
        let cleaned: String = raw.chars().map(|c| if matches!(c, ':' | '\\' | '/' | '?' | '*' | '[' | ']') { ' ' } else { c }).collect();
        let trimmed = js::trim(&cleaned);
        let fallback_name = format!("Sheet{}", i + 1);
        let base = slice_units(if trimmed.is_empty() { &fallback_name } else { trimmed }, 31)?;
        let mut name = base.clone();
        let mut n = 2usize;
        while used.contains(&name.to_lowercase()) {
            let digits = n.to_string().len();
            name = format!("{} {n}", slice_units(&base, 31usize.saturating_sub(digits + 1))?);
            n += 1;
        }
        used.push(name.to_lowercase());
        out.push(name);
    }
    Ok(out)
}

/// A number as Excel stores it, when the cell is exactly one ("12", "-3.5", "1e3"); else None (`numberOf`).
fn number_of(text: &str) -> Option<f64> {
    let t = js::trim(text).as_bytes();
    // /^-?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i
    let mut k = usize::from(t.first() == Some(&b'-'));
    let digits = t[k..].iter().take_while(|b| b.is_ascii_digit()).count();
    if digits > 0 {
        k += digits;
        if t.get(k) == Some(&b'.') {
            k += 1;
            k += t[k..].iter().take_while(|b| b.is_ascii_digit()).count();
        }
    } else {
        if t.get(k) != Some(&b'.') {
            return None;
        }
        let fraction = t[k + 1..].iter().take_while(|b| b.is_ascii_digit()).count();
        if fraction == 0 {
            return None;
        }
        k += 1 + fraction;
    }
    if matches!(t.get(k), Some(b'e' | b'E')) {
        k += 1;
        if matches!(t.get(k), Some(b'+' | b'-')) {
            k += 1;
        }
        let exponent = t[k..].iter().take_while(|b| b.is_ascii_digit()).count();
        if exponent == 0 {
            return None;
        }
        k += exponent;
    }
    if k != t.len() {
        return None;
    }
    // Leading zeros are an id ("007"), not a number.
    let unsigned = t.strip_prefix(b"-").unwrap_or(t);
    if unsigned.len() >= 2 && unsigned[0] == b'0' && unsigned[1].is_ascii_digit() {
        return None;
    }
    let value = js::to_number(std::str::from_utf8(t).expect("ASCII"));
    value.is_finite().then_some(value)
}

/// `tablesToXlsx`: the workbook's bytes.
pub fn tables_to_xlsx(tables: &[TableSheet]) -> Fallible<Vec<u8>> {
    let empty = [TableSheet { name: "Sheet1".into(), rows: Vec::new(), header: false }];
    let tables = if tables.is_empty() { &empty[..] } else { tables };
    let names = sheet_names(&tables.iter().map(|t| t.name.as_str()).collect::<Vec<_>>())?;
    let sheets: Vec<Sheet> = tables
        .iter()
        .zip(names)
        .map(|(table, name)| {
            let width = table.rows.iter().map(Vec::len).max().unwrap_or(0).max(1);
            let mut widths = vec![8usize; width];
            for row in &table.rows {
                for (c, text) in row.iter().enumerate() {
                    widths[c] = widths[c].max(js::utf16_len(text) + 2);
                }
            }
            // A column a row does not reach counts that row as "" (2, below the floor of 8).
            for w in &mut widths {
                *w = (*w).min(60);
            }
            let rows = table
                .rows
                .iter()
                .enumerate()
                .map(|(r, row)| {
                    row.iter()
                        .map(|text| {
                            if table.header && r == 0 {
                                Cell::Text(text, STYLE_HEAD)
                            } else if text.is_empty() {
                                Cell::Blank
                            } else {
                                number_of(text).map_or(Cell::Text(text, 0), Cell::Number)
                            }
                        })
                        .collect()
                })
                .collect();
            Sheet { name, widths, rows, header: table.header && !table.rows.is_empty() }
        })
        .collect();
    Ok(workbook(&sheets))
}

/// Tables as a workbook (`tablesToXlsx`), the tables given as JSON (`TableSheet[]`).
#[napi(js_name = "xlsxTables")]
pub fn xlsx_tables(tables_json: String) -> napi::Result<Buffer> {
    // A lone surrogate does not parse: the script writes that one.
    let tables: Vec<TableSheet> = serde_json::from_str(&tables_json).map_err(|_| napi::Error::from_reason(js::FALLBACK))?;
    tables_to_xlsx(&tables).map(Buffer::from).map_err(napi::Error::from_reason)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::zip::unzip;

    fn part(bytes: &[u8], name: &str) -> String {
        let parts = unzip(bytes).unwrap();
        String::from_utf8(parts.iter().find(|(n, _)| n == name).unwrap().1.to_vec()).unwrap()
    }

    #[test]
    fn numbers_as_excel_stores_them() {
        for (text, value) in [("12", Some(12.0)), (" -3.5 ", Some(-3.5)), ("1e3", Some(1000.0)), ("1E+3", Some(1000.0)), (".5", Some(0.5)), ("5.", Some(5.0)), ("0", Some(0.0)), ("0.5", Some(0.5)), ("-0", Some(-0.0))] {
            assert_eq!(number_of(text), value, "{text}");
        }
        for text in ["007", "-01", "1e", "e3", "1.2.3", "--1", "+1", "0x10", "1e999", "", ".", "-", "1 2", "Infinity"] {
            assert_eq!(number_of(text), None, "{text}");
        }
    }

    #[test]
    fn sheet_names_follow_excels_rules() {
        assert_eq!(sheet_names(&["a/b", "", "A/B", "a b", "x".repeat(40).as_str()]).unwrap(), vec!["a b".to_string(), "Sheet2".into(), "A B 2".into(), "a b 3".into(), "x".repeat(31)]);
        assert_eq!(sheet_names(&["😀".repeat(15).as_str()]).unwrap()[0], "😀".repeat(15));
        assert!(sheet_names(&[&"😀".repeat(16)]).is_err());
        assert_eq!(column_name(0), "A");
        assert_eq!(column_name(25), "Z");
        assert_eq!(column_name(26), "AA");
        assert_eq!(column_name(701), "ZZ");
        assert_eq!(column_name(702), "AAA");
    }

    #[test]
    fn a_table_becomes_a_sheet() {
        let table = TableSheet { name: "Data & more".into(), rows: vec![vec!["Name".into(), "".into()], vec!["a<b".into(), "1.50".into(), "".into()], vec!["007".into()]], header: true };
        let book = tables_to_xlsx(&[table]).unwrap();
        let sheet = part(&book, "xl/worksheets/sheet1.xml");
        assert!(sheet.contains(r#"<dimension ref="A1:C3"/>"#));
        assert!(sheet.contains(r#"<cols><col min="1" max="1" width="8" customWidth="1"/><col min="2" max="2" width="8" customWidth="1"/><col min="3" max="3" width="8" customWidth="1"/></cols>"#));
        assert!(sheet.contains(r#"<row r="1"><c r="A1" s="1" t="inlineStr"><is><t xml:space="preserve">Name</t></is></c><c r="B1" s="1" t="inlineStr"><is><t xml:space="preserve"></t></is></c></row>"#));
        assert!(sheet.contains(r#"<row r="2"><c r="A2" t="inlineStr"><is><t xml:space="preserve">a&lt;b</t></is></c><c r="B2"><v>1.5</v></c><c r="C2"/></row>"#));
        assert!(sheet.contains(r#"<autoFilter ref="A1:C3"/></worksheet>"#));
        let book_xml = part(&book, "xl/workbook.xml");
        assert!(book_xml.contains(r#"<sheet name="Data &amp; more" sheetId="1" r:id="rId1"/>"#));
        assert!(book_xml.contains(r#"hidden="1">'Data & more'!$A$1:$C$3</definedName>"#));
        let blank_rows = TableSheet { name: "b".into(), rows: vec![vec![], vec![]], header: true };
        assert!(part(&tables_to_xlsx(&[blank_rows]).unwrap(), "xl/workbook.xml").contains("'b'!$A$1:$$2</definedName>"));
        assert_eq!(js::number_to_string(-0.0), "0");
        let empty = tables_to_xlsx(&[]).unwrap();
        assert!(part(&empty, "xl/worksheets/sheet1.xml").contains(r#"<dimension ref="A1:A1"/>"#));
        assert!(!part(&empty, "xl/workbook.xml").contains("definedNames"));
    }
}
