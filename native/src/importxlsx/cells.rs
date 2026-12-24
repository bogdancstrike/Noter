//! What a workbook's cell says as text: shared strings, dates, times and percentages.

use crate::js::{self, Fallible};
use crate::xml::{self, child, children, Element};
use rustc_hash::FxHashMap as HashMap;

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

pub fn looks_like_date_format(code: &str) -> bool {
    // Strip quoted text and colours, then look for day, month or year tokens.
    let bare = strip_between(&strip_between(code, '"', '"'), '[', ']').to_ascii_lowercase();
    bare.contains('d') || bare.contains('y') || bare.contains("mmm") || (bare.contains('h') && bare.contains('m'))
}

pub struct Styles {
    dates: Vec<bool>,
    percents: Vec<bool>,
    /// Days are counted from 1904.
    date1904: bool,
}

impl Styles {
    fn is(set: &[bool], style: f64) -> bool {
        style >= 0.0 && style.fract() == 0.0 && (style as usize) < set.len() && set[style as usize]
    }
}

pub fn number_styles(styles_xml: Option<&str>, date1904: bool) -> Fallible<Styles> {
    let mut styles = Styles { dates: Vec::new(), percents: Vec::new(), date1904 };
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

pub fn shared_strings(source: Option<&str>) -> Fallible<Vec<String>> {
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
pub fn column_of(reference: &str) -> f64 {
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

/// The days between the first day of a workbook that counts from 1904 (Excel for Mac's) and of the others.
const FROM_1904: f64 = 1462.0;

/// `serialToText`: an Excel serial as ISO, with " HH:MM" when it has a time of day; below 1 it is only a time.
pub fn serial_to_text(serial: f64, date1904: bool) -> Fallible<String> {
    let minutes = js::round((serial - serial.floor()) * 1440.0);
    if (0.0..1.0).contains(&serial) {
        let minutes = minutes.min(1439.0);
        return Ok(format!("{:02}:{:02}", (minutes / 60.0).floor() as i64, (minutes % 60.0) as i64));
    }
    let day = serial.floor() - 25569.0 + if date1904 { FROM_1904 } else { 0.0 };
    let date = iso_date(day)?;
    if minutes == 0.0 || minutes >= 1440.0 {
        return Ok(date);
    }
    Ok(format!("{date} {:02}:{:02}", (minutes / 60.0).floor() as i64, (minutes % 60.0) as i64))
}

pub fn cell_text(cell: Element, strings: &[String], styles: &Styles) -> Fallible<String> {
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
        return serial_to_text(number, styles.date1904);
    }
    if number.is_finite() && Styles::is(&styles.percents, style) {
        return Ok(format!("{}%", js::number_to_string(js::round(number * 10000.0) / 100.0)));
    }
    Ok(value.into())
}

/// A JavaScript array index (`rows[i] = …` makes an element, not a property).
pub fn array_index(value: f64) -> Option<u64> {
    (value >= 0.0 && value.fract() == 0.0 && value < 4_294_967_295.0).then_some(value as u64)
}
