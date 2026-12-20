//! `src/bun/importsheet.ts` in Rust, with the two readers it stands on:
//! `parseCsv` (shared/project.ts) and the workbook reader
//! (shared/xlsxread.ts). A CSV file or an Excel workbook as a table per
//! sheet, or as the rows a plan is read from; the same rows, cells, dates,
//! percentages and error messages as the script.

use crate::importcommon::{Block, Out};
use crate::js::{self, Fallible};
use crate::xml::{self, child, children, Element};
use crate::zip;
use napi::bindgen_prelude::{Uint32Array, Uint8Array};
use napi_derive::napi;
use rustc_hash::FxHashMap as HashMap;
use serde::Serialize;
use std::collections::BTreeMap;

/// Rows past this are left out of a table (and the reader told).
pub const MAX_ROWS: usize = 2000;
/// Columns past this are left out too.
pub const MAX_COLUMNS: usize = 100;

/* ------------------------------------------------------------------ *
 * CSV
 * ------------------------------------------------------------------ */

/// `decodeText`: UTF-8 (BOM dropped), else Windows-1252 when that is not UTF-8.
pub fn decode_text(bytes: &[u8]) -> String {
    let utf8 = js::decode_utf8(bytes);
    let utf8 = utf8.strip_prefix('\u{FEFF}').map(str::to_string).unwrap_or(utf8);
    if utf8.contains('\u{FFFD}') {
        // Excel's "CSV" on Windows is the ANSI code page.
        let (text, _) = encoding_rs::WINDOWS_1252.decode_without_bom_handling(bytes);
        return text.into_owned();
    }
    utf8
}

/// The separator: whichever of , ; tab | the first lines have most of outside quotes, the same number
/// on each line counting for more (a comma inside "a, b" or a decimal comma is not a column).
pub fn detect_separator(text: &str) -> char {
    let mut lines: Vec<String> = Vec::new();
    let mut line = String::new();
    let mut quoted = false;
    for ch in text.chars() {
        if ch == '"' {
            quoted = !quoted;
            continue;
        }
        if !quoted && (ch == '\n' || ch == '\r') {
            if !line.is_empty() {
                lines.push(std::mem::take(&mut line));
                if lines.len() >= 10 {
                    break;
                }
            }
            continue;
        }
        if !quoted {
            line.push(ch);
        }
    }
    if !line.is_empty() && lines.len() < 10 {
        lines.push(line);
    }
    let mut separator = ',';
    let mut best = 0usize;
    for candidate in [',', ';', '\t', '|'] {
        let counts: Vec<usize> = lines.iter().map(|l| l.matches(candidate).count()).collect();
        let first = counts.first().copied().unwrap_or(0);
        if first == 0 {
            continue;
        }
        let steady = counts.iter().filter(|&&c| c == first).count();
        // Columns on the first line, weighted by how many lines agree.
        let score = first * 4 + steady * 8;
        if score > best {
            best = score;
            separator = candidate;
        }
    }
    separator
}

/// `parseCsv`: the separator found by `detect_separator`; quotes as RFC 4180 has them.
pub fn parse_csv(text: &str) -> Vec<Vec<String>> {
    let separator = detect_separator(text);
    let mut rows: Vec<Vec<String>> = Vec::new();
    let mut row: Vec<String> = Vec::new();
    let mut cell = String::new();
    let mut quoted = false;
    let mut chars = text.chars().peekable();
    while let Some(ch) = chars.next() {
        if quoted {
            if ch == '"' && chars.peek() == Some(&'"') {
                cell.push('"');
                chars.next();
            } else if ch == '"' {
                quoted = false;
            } else {
                cell.push(ch);
            }
        } else if ch == '"' {
            quoted = true;
        } else if ch == separator {
            row.push(std::mem::take(&mut cell));
        } else if ch == '\n' || ch == '\r' {
            if ch == '\r' && chars.peek() == Some(&'\n') {
                chars.next();
            }
            row.push(std::mem::take(&mut cell));
            rows.push(std::mem::take(&mut row));
        } else {
            cell.push(ch);
        }
    }
    if !cell.is_empty() || !row.is_empty() {
        row.push(cell);
        rows.push(row);
    }
    rows.retain(|entry| entry.iter().any(|value| !js::trim(value).is_empty()));
    rows
}

pub fn csv_rows(bytes: &[u8]) -> Vec<Vec<String>> {
    parse_csv(&decode_text(bytes))
}

/* ------------------------------------------------------------------ *
 * Tables and plans
 * ------------------------------------------------------------------ */

/// `looksLikePlan`: a name column, and a column only a plan has, or both a start and a finish.
pub fn looks_like_plan(rows: &[Vec<String>]) -> bool {
    if rows.len() < 2 {
        return false;
    }
    let head: Vec<String> = rows[0].iter().map(|cell| js::trim(cell).to_lowercase()).collect();
    let has = |names: &[&str]| head.iter().any(|cell| names.contains(&cell.as_str()));
    if !has(&["name", "task name", "task", "nume", "activitate"]) {
        return false;
    }
    if has(&[
        "duration", "duration (days)", "durata", "durată", "predecessors", "predecesori", "depends on", "wbs", "outline number", "outline level", "level", "nivel", "% complete", "percent complete",
        "resource names", "resources", "resurse",
    ]) {
        return true;
    }
    has(&["start", "start date", "inceput", "început"]) && has(&["finish", "end", "finish date", "end date", "sfarsit", "sfârșit"])
}

/// `tableOf`: a grid table, the first rows and columns of `rows`.
pub fn table_of(rows: &[Vec<String>], label: &str, notes: &mut Vec<String>) -> Block {
    let mut body = rows;
    if body.len() > MAX_ROWS {
        notes.push(format!("{label} has {} rows; the first {} were kept", js::thousands(body.len()), js::thousands(MAX_ROWS)));
        body = &body[..MAX_ROWS];
    }
    let mut width = body.iter().map(Vec::len).max().unwrap_or(0).max(1);
    if width > MAX_COLUMNS {
        notes.push(format!("{label} has {width} columns; the first {MAX_COLUMNS} were kept"));
        width = MAX_COLUMNS;
    }
    let rows = body
        .iter()
        .map(|row| {
            (0..width)
                .map(|i| {
                    let cell = row.get(i).map_or("", String::as_str);
                    js::escape_html(cell).replace("\r\n", "<br>").replace('\n', "<br>")
                })
                .collect()
        })
        .collect();
    Block::Table { rows }
}

pub fn read_csv(bytes: &[u8], name: &str) -> Out {
    let rows = csv_rows(bytes);
    let mut out = Out::default();
    if !rows.is_empty() {
        let block = table_of(&rows, name, &mut out.notes);
        out.blocks.push(block);
    }
    out
}

/* ------------------------------------------------------------------ *
 * Workbooks (shared/xlsxread.ts)
 * ------------------------------------------------------------------ */

#[derive(Serialize, Debug)]
pub struct Sheet {
    pub name: String,
    pub rows: Vec<Vec<String>>,
    pub levels: Vec<f64>,
}

/// A number as a Map or Set key in JavaScript (SameValueZero: NaN is NaN, -0 is 0).
fn key(value: f64) -> u64 {
    if value.is_nan() {
        u64::MAX
    } else {
        (value + 0.0).to_bits()
    }
}

const DATE_FORMATS: [f64; 17] = [14.0, 15.0, 16.0, 17.0, 18.0, 19.0, 20.0, 21.0, 22.0, 27.0, 30.0, 36.0, 45.0, 46.0, 47.0, 50.0, 57.0];

fn strip_between(text: &str, open: char, close: char) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find(open) {
        match rest[at + 1..].find(close) {
            Some(end) => {
                out.push_str(&rest[..at]);
                rest = &rest[at + 1 + end + 1..];
            }
            None => break,
        }
    }
    out.push_str(rest);
    out
}

fn looks_like_date_format(code: &str) -> bool {
    // Strip quoted text and colours, then look for day, month or year tokens.
    let bare = strip_between(&strip_between(code, '"', '"'), '[', ']').to_ascii_lowercase();
    bare.contains('d') || bare.contains('y') || bare.contains("mmm") || (bare.contains('h') && bare.contains('m'))
}

struct Styles {
    dates: Vec<bool>,
    percents: Vec<bool>,
}

impl Styles {
    fn is(set: &[bool], style: f64) -> bool {
        style >= 0.0 && style.fract() == 0.0 && (style as usize) < set.len() && set[style as usize]
    }
}

fn number_styles(styles_xml: Option<&str>) -> Fallible<Styles> {
    let mut styles = Styles { dates: Vec::new(), percents: Vec::new() };
    let Some(source) = styles_xml.filter(|s| !s.is_empty()) else { return Ok(styles) };
    let root = xml::parse(source)?;
    let mut custom: HashMap<u64, String> = HashMap::default();
    for format in children(child(Some(root.root()), "numFmts"), "numFmt") {
        custom.insert(key(js::to_number(format.attr("numFmtId").unwrap_or("undefined"))), format.attr("formatCode").unwrap_or("").to_string());
    }
    for xf in children(child(Some(root.root()), "cellXfs"), "xf") {
        let id = js::to_number(xf.attr("numFmtId").unwrap_or("0"));
        let code = custom.get(&key(id));
        let date = DATE_FORMATS.contains(&id) || code.is_some_and(|c| looks_like_date_format(c));
        let percent = !date && (id == 9.0 || id == 10.0 || code.is_some_and(|c| c.contains('%')));
        styles.dates.push(date);
        styles.percents.push(percent);
    }
    Ok(styles)
}

fn shared_strings(source: Option<&str>) -> Fallible<Vec<String>> {
    let Some(source) = source.filter(|s| !s.is_empty()) else { return Ok(Vec::new()) };
    let root = xml::parse(source)?;
    Ok(root.root().children_named("si").map(rich_text).collect())
}

/// A plain `t`, or rich text runs `r`, each with a `t`.
fn rich_text(element: Element) -> String {
    match element.child("t") {
        Some(plain) => plain.text().to_string(),
        None => element.children_named("r").map(|run| run.child("t").map_or("", |t| t.text())).collect(),
    }
}

/// "B12" → column 1, as `columnOf` counts (any letters, upper-cased).
fn column_of(reference: &str) -> f64 {
    let letters = reference.trim_end_matches(|c: char| c.is_ascii_digit());
    let mut column = 0f64;
    for ch in letters.to_uppercase().chars() {
        let mut unit = [0u16; 2];
        let first = ch.encode_utf16(&mut unit)[0];
        column = column * 26.0 + (first as f64 - 64.0);
    }
    column - 1.0
}

/// The calendar date of a day number (days since 1970-01-01), as `toISOString().slice(0, 10)`.
fn iso_date(day: f64) -> Fallible<String> {
    if day.abs() > 100_000_000.0 {
        return js::fallback(); // new Date(…).toISOString() throws
    }
    let z = day as i64 + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + if m <= 2 { 1 } else { 0 };
    let year = if (0..=9999).contains(&y) { format!("{y:04}") } else if y < 0 { format!("-{:06}", -y) } else { format!("+{y:06}") };
    let full = format!("{year}-{m:02}-{d:02}T00:00:00.000Z");
    Ok(full[..10].to_string())
}

/// `serialToText`: an Excel serial as ISO, with " HH:MM" when it has a time of day.
pub fn serial_to_text(serial: f64) -> Fallible<String> {
    let day = serial.floor() - 25569.0;
    let minutes = js::round((serial - serial.floor()) * 1440.0);
    let date = iso_date(day)?;
    if minutes == 0.0 || minutes >= 1440.0 {
        return Ok(date);
    }
    Ok(format!("{date} {:02}:{:02}", (minutes / 60.0).floor() as i64, (minutes % 60.0) as i64))
}

fn cell_text(cell: Element, strings: &[String], styles: &Styles) -> Fallible<String> {
    let kind = cell.attr("t").unwrap_or("n");
    if kind == "inlineStr" {
        let is = cell.child("is");
        return Ok(match child(is, "t") {
            Some(t) => t.text().to_string(),
            None => children(is, "r").map(|run| run.child("t").map_or("", |t| t.text())).collect(),
        });
    }
    let value = cell.child("v").map_or("", |v| js::trim(v.text()));
    match kind {
        "s" => {
            let index = js::to_number(value);
            let found = (index >= 0.0 && index.fract() == 0.0).then(|| strings.get(index as usize)).flatten();
            return Ok(found.cloned().unwrap_or_default());
        }
        "b" => return Ok(if value == "1" { "TRUE" } else { "FALSE" }.into()),
        "str" | "e" => return Ok(value.into()),
        _ => {}
    }
    if value.is_empty() {
        return Ok(String::new());
    }
    let number = js::to_number(value);
    let style = js::to_number(cell.attr("s").unwrap_or("0"));
    if number.is_finite() && Styles::is(&styles.dates, style) && number > 0.0 {
        return serial_to_text(number);
    }
    if number.is_finite() && Styles::is(&styles.percents, style) {
        return Ok(format!("{}%", js::number_to_string(js::round(number * 10000.0) / 100.0)));
    }
    Ok(value.into())
}

/// A JavaScript array index (`rows[i] = …` makes an element, not a property).
fn array_index(value: f64) -> Option<u64> {
    (value >= 0.0 && value.fract() == 0.0 && value < 4_294_967_295.0).then_some(value as u64)
}

type Parts = HashMap<String, String>;

fn read_sheet(parts: &Parts, chosen: Element) -> Fallible<Sheet> {
    let mut target = "worksheets/sheet1.xml".to_string();
    if let Some(rels) = parts.get("xl/_rels/workbook.xml.rels") {
        let root = xml::parse(rels)?;
        let rel = root.root().children_named("Relationship").find(|entry| entry.attr("Id") == chosen.attr("id"));
        if let Some(found) = rel.and_then(|r| r.attr("Target")).filter(|t| !t.is_empty()) {
            target = found.to_string();
        }
    }
    let path = match target.strip_prefix('/') {
        Some(rest) => rest.to_string(),
        None => format!("xl/{}", target.strip_prefix("./").unwrap_or(&target)),
    };
    let sheet_xml = parts.get(&path).filter(|s| !s.is_empty()).ok_or_else(|| format!("The sheet {} is missing from the workbook.", chosen.attr("name").unwrap_or("")))?;

    let strings = shared_strings(parts.get("xl/sharedStrings.xml").map(String::as_str))?;
    let styles = number_styles(parts.get("xl/styles.xml").map(String::as_str))?;
    let root = xml::parse(sheet_xml)?;
    let data = root.root().child("sheetData");
    // Rows by index, as the script's sparse array holds them.
    let mut rows: BTreeMap<u64, (Vec<String>, f64)> = BTreeMap::new();
    let mut length: u64 = 0;
    for row in children(data, "row") {
        let mut cells: BTreeMap<u64, String> = BTreeMap::new();
        let mut cells_length: u64 = 0;
        for cell in row.children_named("c") {
            let column = match cell.attr("r").filter(|r| !r.is_empty()) {
                Some(r) => column_of(r),
                None => cells_length as f64,
            };
            let text = cell_text(cell, &strings, &styles)?;
            if let Some(index) = array_index(column) {
                cells.insert(index, text);
                cells_length = cells_length.max(index + 1);
            }
        }
        if cells_length > 1 << 20 {
            return js::fallback(); // an absurd column: leave it to the script
        }
        let index = match row.attr("r").filter(|r| !r.is_empty()) {
            Some(r) => js::to_number(r) - 1.0,
            None => length as f64,
        };
        let level = js::to_number(row.attr("outlineLevel").unwrap_or("0"));
        let level = if level.is_nan() || level == 0.0 { 0.0 } else { level };
        if !level.is_finite() {
            return js::fallback();
        }
        if let Some(index) = array_index(index) {
            let values = (0..cells_length).map(|i| cells.remove(&i).unwrap_or_default()).collect();
            rows.insert(index, (values, level));
            length = length.max(index + 1);
        }
    }
    let mut sheet = Sheet { name: chosen.attr("name").unwrap_or("Sheet1").to_string(), rows: Vec::new(), levels: Vec::new() };
    for (_, (row, level)) in rows {
        if row.iter().any(|value| !js::trim(value).is_empty()) {
            sheet.rows.push(row);
            sheet.levels.push(level);
        }
    }
    Ok(sheet)
}

fn workbook_root(parts: &Parts) -> Fallible<xml::Doc<'_>> {
    let workbook = parts.get("xl/workbook.xml").filter(|s| !s.is_empty()).ok_or("This workbook has no xl/workbook.xml; it is not an Excel file.")?;
    xml::parse(workbook)
}

/// `readSheets`: every sheet, in the workbook's order.
pub fn read_sheets(parts: &Parts) -> Fallible<Vec<Sheet>> {
    let root = workbook_root(parts)?;
    children(child(Some(root.root()), "sheets"), "sheet").map(|sheet| read_sheet(parts, sheet)).collect()
}

/// `readWorkbook`: the sheet called Tasks (or Activities…), else the first.
pub fn read_workbook(parts: &Parts) -> Fallible<Sheet> {
    let root = workbook_root(parts)?;
    let sheets: Vec<Element> = children(child(Some(root.root()), "sheets"), "sheet").collect();
    if sheets.is_empty() {
        return Err("This workbook has no sheets.".into());
    }
    let is_task = |name: &str| {
        let lower = name.to_ascii_lowercase();
        lower.starts_with("task") || lower.starts_with("activit")
    };
    let chosen = sheets.iter().find(|sheet| is_task(sheet.attr("name").unwrap_or(""))).unwrap_or(&sheets[0]);
    read_sheet(parts, *chosen)
}

/// `workbookParts`: the XML parts out of the zip.
pub fn workbook_parts(bytes: &[u8], name: &str) -> Fallible<Parts> {
    let entries = zip::unzip(bytes).map_err(|_| format!("{name} is not an Excel workbook (.xlsx)."))?;
    Ok(entries.into_iter().filter(|(part, _)| part.ends_with(".xml") || part.ends_with(".rels")).map(|(part, data)| (part, js::decode_utf8(&data))).collect())
}

pub fn read_xlsx(bytes: &[u8], name: &str) -> Fallible<Out> {
    let sheets: Vec<Sheet> = read_sheets(&workbook_parts(bytes, name)?)?.into_iter().filter(|sheet| !sheet.rows.is_empty()).collect();
    let mut out = Out::default();
    for sheet in &sheets {
        if sheets.len() > 1 {
            out.blocks.push(Block::Heading { html: js::escape_html(&sheet.name), level: 2 });
        }
        let label = if sheets.len() > 1 { format!("Sheet {}", sheet.name) } else { name.to_string() };
        let block = table_of(&sheet.rows, &label, &mut out.notes);
        out.blocks.push(block);
    }
    Ok(out)
}

/* ------------------------------------------------------------------ *
 * Node-API
 * ------------------------------------------------------------------ */

fn napi_error(message: String) -> napi::Error {
    napi::Error::from_reason(message)
}

/// Rows packed for the trip to Bun: every cell one after another in one
/// text, and the shape beside it: for each row its number of cells, then
/// each cell's length in UTF-16 units. Cutting 400,000 cells out of one
/// string is several times quicker for Bun than parsing them out of JSON.
#[napi(object)]
pub struct PackedRows {
    pub text: String,
    pub shape: Uint32Array,
}

fn pack_rows(rows: &[Vec<String>]) -> PackedRows {
    let mut text = String::with_capacity(rows.iter().flatten().map(String::len).sum());
    let mut shape = Vec::with_capacity(rows.len() + rows.iter().map(Vec::len).sum::<usize>());
    for row in rows {
        shape.push(row.len() as u32);
        for cell in row {
            shape.push(js::utf16_len(cell) as u32);
            text.push_str(cell);
        }
    }
    PackedRows { text, shape: shape.into() }
}

/// The rows of a CSV file, packed (see [`PackedRows`]).
#[napi(js_name = "csvRows")]
pub fn csv_rows_napi(bytes: Uint8Array) -> PackedRows {
    pack_rows(&csv_rows(&bytes))
}

/// Whether a CSV file is a task list the plan reader should take.
#[napi(js_name = "csvIsPlan")]
pub fn csv_is_plan(bytes: Uint8Array) -> bool {
    looks_like_plan(&csv_rows(&bytes))
}

/// A CSV file as a table, as JSON (`{ blocks, notes }`).
#[napi(js_name = "csvImport")]
pub fn csv_import(bytes: Uint8Array, name: String) -> String {
    read_csv(&bytes, &name).json()
}

/// A workbook's sheets as JSON (`{ name, rows, levels }[]`): every one, or only the task sheet.
#[napi(js_name = "xlsxSheets")]
pub fn xlsx_sheets(bytes: Uint8Array, name: String, task_only: bool) -> napi::Result<String> {
    let parts = workbook_parts(&bytes, &name).map_err(napi_error)?;
    let sheets = if task_only { vec![read_workbook(&parts).map_err(napi_error)?] } else { read_sheets(&parts).map_err(napi_error)? };
    Ok(serde_json::to_string(&sheets).expect("sheets serialise"))
}

/// Whether a workbook's task sheet is a plan; false for anything unreadable.
#[napi(js_name = "xlsxIsPlan")]
pub fn xlsx_is_plan(bytes: Uint8Array, name: String) -> napi::Result<bool> {
    match workbook_parts(&bytes, &name).and_then(|parts| read_workbook(&parts)) {
        Ok(sheet) => Ok(looks_like_plan(&sheet.rows)),
        Err(e) if e == js::FALLBACK => Err(napi_error(e)),
        Err(_) => Ok(false),
    }
}

/// A workbook as tables, as JSON (`{ blocks, notes }`).
#[napi(js_name = "xlsxImport")]
pub fn xlsx_import(bytes: Uint8Array, name: String) -> napi::Result<String> {
    read_xlsx(&bytes, &name).map(|out| out.json()).map_err(napi_error)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rows(text: &str) -> Vec<Vec<String>> {
        parse_csv(text)
    }

    #[test]
    fn csv_quotes_separators_and_line_ends() {
        assert_eq!(rows("a,b\r\n\"x,\"\"y\"\"\",2\n"), vec![vec!["a", "b"], vec!["x,\"y\"", "2"]]);
        assert_eq!(rows("a;b;c\n1;2;3"), vec![vec!["a", "b", "c"], vec!["1", "2", "3"]]);
        assert_eq!(rows("a\tb\n1\t2\n"), vec![vec!["a", "b"], vec!["1", "2"]]);
        assert_eq!(rows("x,\"two\nlines\"\r\n , \n"), vec![vec!["x", "two\nlines"]]);
        assert_eq!(rows("lone\rcr"), vec![vec!["lone"], vec!["cr"]]);
        assert!(rows("").is_empty());
        // Ties go to the comma, then the semicolon.
        assert_eq!(rows("a,b;c\n")[0], vec!["a", "b;c"]);
    }

    #[test]
    fn the_separator_is_found_outside_quotes_and_by_agreement() {
        assert_eq!(detect_separator("a|b|c\n1|2|3\n"), '|');
        assert_eq!(rows("a|b\n1|2"), vec![vec!["a", "b"], vec!["1", "2"]]);
        // Commas inside quotes are not columns: the semicolons are.
        assert_eq!(detect_separator("\"x, y, z\";b\n\"1, 2\";3\n"), ';');
        // Decimal commas: the semicolon agrees on every line.
        assert_eq!(detect_separator("name;price\napple;1,50\npear;2\n"), ';');
        assert_eq!(detect_separator("a\tb\tc\n1\t2\t3"), '\t');
        assert_eq!(detect_separator("one column\nonly"), ',');
        // A UTF-8 byte order mark is dropped before reading.
        assert_eq!(csv_rows(b"\xEF\xBB\xBFa,b\n1,2"), vec![vec!["a", "b"], vec!["1", "2"]]);
    }

    #[test]
    fn csv_encodings() {
        assert_eq!(decode_text(b"\xEF\xBB\xBFcaf\xC3\xA9"), "café");
        assert_eq!(decode_text(b"caf\xE9 \x80"), "café €");
    }

    #[test]
    fn tables_are_cut_to_size_and_told() {
        let big: Vec<Vec<String>> = (0..2500).map(|i| vec![format!("<{i}>\r\nx")]).collect();
        let mut notes = Vec::new();
        let Block::Table { rows } = table_of(&big, "f.csv", &mut notes) else { panic!() };
        assert_eq!(rows.len(), 2000);
        assert_eq!(rows[0][0], "&lt;0&gt;<br>x");
        assert_eq!(notes, vec!["f.csv has 2,500 rows; the first 2,000 were kept"]);
        let wide = vec![(0..150).map(|i| i.to_string()).collect::<Vec<_>>(), vec![]];
        let mut notes = Vec::new();
        let Block::Table { rows } = table_of(&wide, "w", &mut notes) else { panic!() };
        assert_eq!((rows[0].len(), rows[1].len(), rows[1][5].as_str()), (100, 100, ""));
        assert_eq!(notes, vec!["w has 150 columns; the first 100 were kept"]);
    }

    #[test]
    fn plans_are_told_by_their_columns() {
        let plan = |head: &[&str]| looks_like_plan(&[head.iter().map(|s| s.to_string()).collect(), vec!["x".into()]]);
        assert!(plan(&["Task Name", "Duration"]));
        assert!(plan(&[" nume ", "Început", "Sfârșit"]));
        assert!(!plan(&["Name", "Start"]));
        assert!(!plan(&["Title", "Duration"]));
    }

    #[test]
    fn serials_dates_and_columns() {
        assert_eq!(serial_to_text(45000.0).unwrap(), "2023-03-15");
        assert_eq!(serial_to_text(45000.5).unwrap(), "2023-03-15 12:00");
        assert_eq!(serial_to_text(1.0).unwrap(), "1899-12-31");
        assert_eq!(serial_to_text(45000.99999).unwrap(), "2023-03-15");
        assert_eq!(serial_to_text(4e7).unwrap(), "+111416-04");
        assert_eq!(serial_to_text(-1e6).unwrap(), "-000838-02");
        assert_eq!(column_of("B12"), 1.0);
        assert_eq!(column_of("aa3"), 26.0);
        assert_eq!(column_of("12"), -1.0);
        assert!(looks_like_date_format("dd/mm/yyyy"));
        assert!(looks_like_date_format("h:mm"));
        assert!(!looks_like_date_format("\"day\" 0.00"));
        assert!(!looks_like_date_format("[Red]0.00"));
    }

    #[test]
    fn a_workbook_reads_its_cells() {
        let mut parts: Parts = HashMap::default();
        parts.insert("xl/workbook.xml".into(), r#"<workbook><sheets><sheet name="Data" r:id="rId1"/><sheet name="Tasks" r:id="rId2"/></sheets></workbook>"#.into());
        parts.insert("xl/_rels/workbook.xml.rels".into(), r#"<Relationships><Relationship Id="rId1" Target="worksheets/a.xml"/><Relationship Id="rId2" Target="/xl/worksheets/b.xml"/></Relationships>"#.into());
        parts.insert("xl/sharedStrings.xml".into(), "<sst><si><t>Name</t></si><si><r><t>Ri</t></r><r><t>ch</t></r></si></sst>".into());
        parts.insert("xl/styles.xml".into(), r#"<styleSheet><numFmts><numFmt numFmtId="164" formatCode="yyyy-mm-dd"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="164"/><xf numFmtId="9"/></cellXfs></styleSheet>"#.into());
        parts.insert(
            "xl/worksheets/a.xml".into(),
            r#"<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row><row r="3" outlineLevel="2"><c r="A3" s="1"><v>45000</v></c><c r="B3" s="2"><v>0.125</v></c><c r="C3" t="b"><v>1</v></c><c t="inlineStr"><is><t>in</t></is></c></row><row r="5"><c r="A5"><v> </v></c></row></sheetData></worksheet>"#.into(),
        );
        parts.insert("xl/worksheets/b.xml".into(), r#"<worksheet><sheetData><row><c><v>7</v></c></row></sheetData></worksheet>"#.into());
        let sheets = read_sheets(&parts).unwrap();
        assert_eq!(sheets[0].name, "Data");
        assert_eq!(sheets[0].rows, vec![vec!["Name", "", "Rich"], vec!["2023-03-15", "12.5%", "TRUE", "in"]]);
        assert_eq!(sheets[0].levels, vec![0.0, 2.0]);
        assert_eq!(read_workbook(&parts).unwrap().rows, vec![vec!["7"]]);
        parts.remove("xl/worksheets/b.xml");
        assert_eq!(read_workbook(&parts).unwrap_err(), "The sheet Tasks is missing from the workbook.");
        parts.remove("xl/workbook.xml");
        assert_eq!(read_sheets(&parts).unwrap_err(), "This workbook has no xl/workbook.xml; it is not an Excel file.");
    }

    #[test]
    fn not_a_workbook() {
        assert_eq!(read_xlsx(b"nope", "x.xlsx").unwrap_err(), "x.xlsx is not an Excel workbook (.xlsx).");
    }
}

#[cfg(test)]
mod timing {
    use super::*;
    use std::time::Instant;

    /// `cargo test --release timing -- --ignored --nocapture`, with the bench inputs made.
    #[test]
    #[ignore]
    fn phases_of_a_big_workbook() {
        let path = format!("{}/.cache/noter/bench-formats/big.xlsx", std::env::var("HOME").unwrap());
        let Ok(bytes) = std::fs::read(path) else { return };
        let t = Instant::now();
        let parts = workbook_parts(&bytes, "big.xlsx").unwrap();
        eprintln!("unzip+decode {:?}", t.elapsed());
        let sheet_xml = parts.get("xl/worksheets/sheet1.xml").unwrap();
        let t = Instant::now();
        let root = xml::parse(sheet_xml).unwrap();
        eprintln!("parse {:?} ({} rows)", t.elapsed(), root.root().child("sheetData").unwrap().children().count());
        drop(root);
        let t = Instant::now();
        let sheets = read_sheets(&parts).unwrap();
        eprintln!("read_sheets {:?}", t.elapsed());
        let t = Instant::now();
        let out = read_xlsx(&bytes, "big.xlsx").unwrap();
        let json = out.json();
        eprintln!("whole import {:?} json {} bytes, {} sheets", t.elapsed(), json.len(), sheets.len());
    }
}
