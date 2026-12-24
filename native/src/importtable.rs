//! The tables of an opened file, kept to what a note can show: the first `ROWS` rows and `COLUMNS`
//! columns of each, `CELLS` cells in all. What is left out is told.

use crate::importcommon::Block;
use crate::js;
use crate::limits::{CELLS, COLUMNS, ROWS};

/// A table as it is read: only what can be kept is stored, the rest is counted.
#[derive(Default)]
pub struct Table {
    rows: Vec<Vec<String>>,
    height: usize,
    width: usize,
}

impl Table {
    /// A row `width` cells wide, of which `cells` are the first (the others are empty, or past `COLUMNS`).
    pub fn push(&mut self, mut cells: Vec<String>, width: usize) {
        self.height += 1;
        self.width = self.width.max(width);
        if self.rows.len() < ROWS {
            cells.truncate(COLUMNS);
            self.rows.push(cells);
        }
    }

    /// The same table when it is known to be this high and wide, whatever was pushed.
    pub fn sized(self, height: usize, width: usize) -> Table {
        Table { rows: self.rows, height: self.height.max(height), width: self.width.max(width) }
    }

    pub fn is_empty(&self) -> bool {
        self.height == 0
    }
}

/// How many cells the file's tables may still have.
pub struct Cells(usize);

impl Default for Cells {
    fn default() -> Self {
        Cells(CELLS)
    }
}

impl Cells {
    /// The table as a block, every row as wide as the widest. None when there is no room for any of it.
    pub fn fit(&mut self, table: Table, label: &str, notes: &mut Vec<String>) -> Option<Block> {
        let Table { mut rows, height, width } = table;
        let columns = width.clamp(1, COLUMNS);
        rows.truncate(self.0 / columns);
        if rows.is_empty() && height > 0 {
            tell(notes, format!("{label} was left out: a note takes {} cells of a file", js::thousands(CELLS)));
            return None;
        }
        if height > rows.len() {
            tell(notes, format!("{label} has {} rows; the first {} were kept", js::thousands(height), js::thousands(rows.len())));
        }
        if width > columns {
            tell(notes, format!("{label} has {} columns; the first {columns} were kept", js::thousands(width)));
        }
        self.0 -= rows.len() * columns;
        for row in &mut rows {
            row.resize(columns, String::new());
        }
        Some(Block::Table { rows })
    }
}

/// Said once: a file with a thousand tables too many says it in one sentence.
fn tell(notes: &mut Vec<String>, note: String) {
    if !notes.contains(&note) {
        notes.push(note);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn table(rows: usize, width: usize) -> Table {
        let mut table = Table::default();
        for _ in 0..rows {
            table.push(vec!["x".into()], width);
        }
        table
    }

    #[test]
    fn the_cells_are_counted_over_the_tables_of_a_file() {
        let (mut cells, mut notes) = (Cells::default(), Vec::new());
        let Some(Block::Table { rows }) = cells.fit(table(20_000, 100_000), "A", &mut notes) else { panic!() };
        assert_eq!((rows.len(), rows[0].len()), (ROWS, COLUMNS));
        assert!(cells.fit(table(1, 1), "B", &mut notes).is_none());
        assert!(cells.fit(table(1, 1), "B", &mut notes).is_none());
        assert_eq!(notes, vec!["A has 20,000 rows; the first 2,000 were kept", "A has 100,000 columns; the first 100 were kept", "B was left out: a note takes 200,000 cells of a file"]);
    }
}
