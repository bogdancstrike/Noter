//! The workbook import (shared/xlsxread.ts): an Excel workbook as a table
//! per sheet, or as the rows a plan is read from; the same rows, cells,
//! percentages and error messages as the script. Two things it reads
//! right that the script does not: a workbook that counts its days from
//! 1904, and a serial below 1, which is a time (importxlsx/cells.rs).

mod cells;

use crate::importcommon::{Block, Out};
use crate::importsheet::table_of;
use crate::importtable::Cells;
use crate::js::{self, Fallible};
use crate::limits;
use crate::xml::{self, child, children, Element};
use crate::zip;
use cells::{array_index, cell_text, column_of, number_styles, shared_strings, Styles};
use rustc_hash::FxHashMap as HashMap;
use serde::Serialize;
use std::collections::BTreeMap;

#[derive(Serialize, Debug)]
pub struct Sheet {
    pub name: String,
    /// The first `CELLS` cells' worth of rows, each up to `COLUMNS` wide.
    pub rows: Vec<Vec<String>>,
    pub levels: Vec<f64>,
    /// How many rows with anything in them the sheet has, and how wide it is.
    #[serde(skip)]
    pub height: usize,
    #[serde(skip)]
    pub width: usize,
}

impl Sheet {
    /// What is told of a plan read from it, when it is only the first part of the sheet.
    pub fn cut(&self) -> Option<String> {
        if self.height > self.rows.len() {
            return Some(format!("Sheet {} has {} rows; the first {} were kept", self.name, js::thousands(self.height), js::thousands(self.rows.len())));
        }
        (self.width > limits::COLUMNS).then(|| format!("Sheet {} has {} columns; the first {} were kept", self.name, js::thousands(self.width), limits::COLUMNS))
    }
}

/// A workbook open to be read: its sheets by name and part, and what their cells point into.
struct Workbook<'a> {
    archive: zip::Archive<'a>,
    sheets: Vec<(String, String)>,
    strings: Vec<String>,
    styles: Styles,
}

impl<'a> Workbook<'a> {
    fn open(bytes: &'a [u8], name: &str) -> Fallible<Workbook<'a>> {
        let archive = zip::Archive::open(bytes).map_err(|_| format!("{name} is not an Excel workbook (.xlsx)."))?;
        let workbook = archive.text("xl/workbook.xml")?.filter(|s| !s.is_empty()).ok_or("This workbook has no xl/workbook.xml; it is not an Excel file.")?;
        let workbook = xml::parse(&workbook)?;
        let root = Some(workbook.root());
        let rels = archive.text("xl/_rels/workbook.xml.rels")?;
        let rels = rels.as_deref().map(xml::parse).transpose()?;
        let relationships = children(rels.as_ref().map(|doc| doc.root()), "Relationship");
        let targets: HashMap<&str, &str> = relationships.filter_map(|rel| Some((rel.attr("Id")?, rel.attr("Target").filter(|t| !t.is_empty())?))).collect();
        let part = |sheet: Element| {
            let target = sheet.attr("id").and_then(|id| targets.get(id).copied()).unwrap_or("worksheets/sheet1.xml");
            match target.strip_prefix('/') {
                Some(rest) => rest.to_string(),
                None => format!("xl/{}", target.strip_prefix("./").unwrap_or(target)),
            }
        };
        let sheets = children(child(root, "sheets"), "sheet").map(|sheet| (sheet.attr("name").unwrap_or("Sheet1").to_string(), part(sheet))).collect();
        let date1904 = matches!(child(root, "workbookPr").and_then(|pr| pr.attr("date1904")), Some("1" | "true"));
        let strings = shared_strings(archive.text("xl/sharedStrings.xml")?.as_deref())?;
        let styles = number_styles(archive.text("xl/styles.xml")?.as_deref(), date1904)?;
        Ok(Workbook { archive, sheets, strings, styles })
    }

    /// One row's cells up to `COLUMNS`, and how wide it is.
    fn row(&self, row: Element) -> Fallible<(Vec<String>, usize)> {
        let mut cells: Vec<String> = Vec::new();
        let mut width: u64 = 0;
        for cell in row.children_named("c") {
            let column = match cell.attr("r").filter(|r| !r.is_empty()) {
                Some(r) => column_of(r),
                None => width as f64,
            };
            let Some(index) = array_index(column) else { continue };
            width = width.max(index + 1);
            let index = index as usize;
            if index >= limits::COLUMNS {
                continue;
            }
            let text = cell_text(cell, &self.strings, &self.styles)?;
            // One long text many cells share is written out for each.
            self.archive.budget().take(text.len())?;
            if cells.len() <= index {
                cells.resize(index + 1, String::new());
            }
            cells[index] = text;
        }
        Ok((cells, width as usize))
    }

    fn read(&self, at: usize) -> Fallible<Sheet> {
        let (name, path) = &self.sheets[at];
        let source = self.archive.text(path)?.filter(|s| !s.is_empty()).ok_or_else(|| format!("The sheet {name} is missing from the workbook."))?;
        let doc = xml::parse(&source)?;
        // Rows by index, as the script's sparse array holds them; blank ones are left out.
        let mut rows: BTreeMap<u64, (Vec<String>, f64)> = BTreeMap::new();
        let (mut length, mut held, mut over, mut width) = (0u64, 0, 0, 0);
        for row in children(doc.root().child("sheetData"), "row") {
            let (cells, wide) = self.row(row)?;
            let index = match row.attr("r").filter(|r| !r.is_empty()) {
                Some(r) => js::to_number(r) - 1.0,
                None => length as f64,
            };
            let level = js::to_number(row.attr("outlineLevel").unwrap_or("0"));
            let level = if level.is_nan() || level == 0.0 { 0.0 } else { level };
            if !level.is_finite() {
                return js::fallback();
            }
            let Some(index) = array_index(index) else { continue };
            length = length.max(index + 1);
            if cells.iter().all(|value| js::trim(value).is_empty()) {
                rows.remove(&index);
                continue;
            }
            width = width.max(wide);
            if held + cells.len() > limits::CELLS {
                over += 1;
                continue;
            }
            held += cells.len();
            rows.insert(index, (cells, level));
        }
        let height = rows.len() + over;
        let (rows, levels) = rows.into_values().unzip();
        Ok(Sheet { name: name.clone(), rows, levels, height, width })
    }
}

/// `readWorkbook`: the sheet called Tasks (or Activities…), else the first.
pub fn read_workbook(bytes: &[u8], name: &str) -> Fallible<Sheet> {
    let workbook = Workbook::open(bytes, name)?;
    if workbook.sheets.is_empty() {
        return Err("This workbook has no sheets.".into());
    }
    let is_task = |name: &str| {
        let lower = name.to_ascii_lowercase();
        lower.starts_with("task") || lower.starts_with("activit")
    };
    workbook.read(workbook.sheets.iter().position(|(name, _)| is_task(name)).unwrap_or(0))
}

/// Every sheet with anything in it as a table, under its name when there are more than one.
pub fn read_xlsx(bytes: &[u8], name: &str) -> Fallible<Out> {
    let workbook = Workbook::open(bytes, name)?;
    let mut cells = Cells::default();
    // One sheet at a time, made a table and let go: all of them as they are read can be too much.
    let mut read: Vec<(String, Option<Block>, Vec<String>)> = Vec::new();
    for at in 0..workbook.sheets.len() {
        let sheet = workbook.read(at)?;
        if sheet.height == 0 {
            continue;
        }
        let mut notes = Vec::new();
        let table = table_of(&sheet.rows).sized(sheet.height, sheet.width);
        let block = cells.fit(table, &format!("Sheet {}", sheet.name), &mut notes);
        read.push((sheet.name, block, notes));
    }
    let mut out = Out::default();
    let many = read.len() > 1;
    for (sheet, block, notes) in read {
        // A workbook's only sheet goes by the file's name.
        out.notes.extend(notes.into_iter().map(|note| if many { note } else { note.replacen(&format!("Sheet {sheet}"), name, 1) }));
        let Some(block) = block else { continue };
        if many {
            out.blocks.push(Block::Heading { html: crate::encode::escape_html(&sheet), level: 2 });
        }
        out.blocks.push(block);
    }
    Ok(out)
}

#[cfg(test)]
#[path = "importxlsx_tests.rs"]
mod tests;
