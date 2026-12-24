//! The CSV import (`parseCsv`, shared/project.ts): a file as a table, or
//! as the rows a plan is read from; and what the workbook import
//! (importxlsx.rs) shares with it.

use crate::importcommon::Out;
use crate::importtable::{Cells, Table};
use crate::js;
use crate::limits;

/* ------------------------------------------------------------------ *
 * CSV
 * ------------------------------------------------------------------ */

/// A CSV file's text, its byte order mark dropped, and the encoding it is in (src/plugins/csv/encoding.ts
/// writes it back): UTF-16 by its mark, UTF-8, else Windows-1252, which is Excel's "CSV" on Windows.
pub fn decode_text(bytes: &[u8]) -> (String, &'static str) {
    if let Some((encoding, mark)) = encoding_rs::Encoding::for_bom(bytes).filter(|(e, _)| *e != encoding_rs::UTF_8) {
        let name = if encoding == encoding_rs::UTF_16LE { "utf-16le" } else { "utf-16be" };
        return (encoding.decode_without_bom_handling(&bytes[mark..]).0.into_owned(), name);
    }
    match std::str::from_utf8(bytes) {
        Ok(text) => (text.strip_prefix('\u{FEFF}').unwrap_or(text).to_string(), "utf-8"),
        Err(_) => (encoding_rs::WINDOWS_1252.decode_without_bom_handling(bytes).0.into_owned(), "windows-1252"),
    }
}

/// The separator: whichever of , ; tab | the first lines have most of outside quotes, the same number
/// on each line counting for more (a comma inside "a, b" or a decimal comma is not a column).
pub fn detect_separator(text: &str) -> char {
    let mut lines: Vec<String> = Vec::new();
    let mut line = String::new();
    let mut quoted = false;
    // Nothing but spaces in this cell so far: only there a quote opens; in `5" pipe` it is a character.
    let mut blank = true;
    for ch in text.chars() {
        if ch == '"' && (quoted || blank) {
            quoted = !quoted;
            blank = true;
            continue;
        }
        if !quoted {
            blank = ch == ' ' && blank || ch == '\n' || ch == '\r' || SEPARATORS.contains(&ch);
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
    for candidate in SEPARATORS {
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

const SEPARATORS: [char; 4] = [',', ';', '\t', '|'];

/// `parseCsv`: the separator found by `detect_separator`; quotes as RFC 4180 has them, and one inside
/// an unquoted cell (`5" pipe`) is a character. A line with nothing on it is no row; a row of empty
/// cells is one, the last too.
pub fn parse_csv(text: &str) -> Vec<Vec<String>> {
    let separator = detect_separator(text);
    let mut rows: Vec<Vec<String>> = Vec::new();
    let mut row: Vec<String> = Vec::new();
    let mut cell = String::new();
    // Inside quotes, and whether this cell was quoted.
    let mut quoted = false;
    let mut was_quoted = false;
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
        } else if ch == '"' && !was_quoted && cell.bytes().all(|b| b == b' ') {
            quoted = true;
            was_quoted = true;
        } else if ch == separator {
            row.push(std::mem::take(&mut cell));
            was_quoted = false;
        } else if ch == '\n' || ch == '\r' {
            if ch == '\r' && chars.peek() == Some(&'\n') {
                chars.next();
            }
            if !cell.is_empty() || !row.is_empty() || was_quoted {
                row.push(std::mem::take(&mut cell));
                rows.push(std::mem::take(&mut row));
            }
            was_quoted = false;
        } else {
            cell.push(ch);
        }
    }
    if !cell.is_empty() || !row.is_empty() || was_quoted {
        row.push(cell);
        rows.push(row);
    }
    rows
}

fn has_words(row: &Vec<String>) -> bool {
    row.iter().any(|value| !js::trim(value).is_empty())
}

/// The rows that say something: what a plan is read from.
pub fn csv_rows(bytes: &[u8]) -> Vec<Vec<String>> {
    let mut rows = parse_csv(&decode_text(bytes).0);
    rows.retain(has_words);
    rows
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
pub fn table_of(rows: &[Vec<String>]) -> Table {
    let cell = |cell: &String| crate::encode::escape_html(cell).replace("\r\n", "<br>").replace('\n', "<br>");
    let mut table = Table::default();
    for row in rows.iter().take(limits::ROWS) {
        table.push(row.iter().take(limits::COLUMNS).map(cell).collect(), row.len());
    }
    table.sized(rows.len(), 0)
}

/// The cells with a carriage return, which a note's line break does not tell from a plain one: row, column, text.
pub fn returns_in(rows: &[Vec<String>]) -> Vec<(usize, usize, &str)> {
    let cells = rows.iter().enumerate().flat_map(|(r, row)| row.iter().enumerate().map(move |(c, cell)| (r, c, cell.as_str())));
    cells.filter(|(_, _, cell)| cell.contains('\r')).collect()
}

pub fn read_csv(rows: &[Vec<String>], name: &str) -> Out {
    let mut out = Out::default();
    if !rows.is_empty() {
        out.blocks.extend(Cells::default().fit(table_of(rows), name, &mut out.notes));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::importcommon::Block;

    fn rows(text: &str) -> Vec<Vec<String>> {
        parse_csv(text)
    }

    #[test]
    fn csv_quotes_separators_and_line_ends() {
        assert_eq!(rows("a,b\r\n\"x,\"\"y\"\"\",2\n"), vec![vec!["a", "b"], vec!["x,\"y\"", "2"]]);
        assert_eq!(rows("a;b;c\n1;2;3"), vec![vec!["a", "b", "c"], vec!["1", "2", "3"]]);
        assert_eq!(rows("a\tb\n1\t2\n"), vec![vec!["a", "b"], vec!["1", "2"]]);
        assert_eq!(rows("x,\"two\nlines\"\r\n , \n"), vec![vec!["x", "two\nlines"], vec![" ", " "]]);
        assert_eq!(rows("a,b\n,\n,"), vec![vec!["a", "b"], vec!["", ""], vec!["", ""]]);
        assert_eq!(rows("lone\rcr"), vec![vec!["lone"], vec!["cr"]]);
        assert!(rows("").is_empty());
        // Between others an empty row is one; a line with nothing on it never is.
        assert_eq!(rows("a,b\n,\n\n1,2\n"), vec![vec!["a", "b"], vec!["", ""], vec!["1", "2"]]);
        assert_eq!(rows("a\n\n\"\"\nb\n"), vec![vec!["a"], vec![""], vec!["b"]]);
        // Ties go to the comma, then the semicolon.
        assert_eq!(rows("a,b;c\n")[0], vec!["a", "b;c"]);
    }

    #[test]
    fn a_quote_inside_an_unquoted_cell_is_a_character() {
        assert_eq!(rows("size,n\n5\" pipe,1\n6\" pipe,2\n"), vec![vec!["size", "n"], vec!["5\" pipe", "1"], vec!["6\" pipe", "2"]]);
        assert_eq!(rows("size;n,m\n5\" pipe;1\n6\" pipe;2\n")[1], vec!["5\" pipe", "1"]);
        // Spaces before the first quote are the cell's; the quotation still holds.
        assert_eq!(rows("a, \"b, c\"\n"), vec![vec!["a", " b, c"]]);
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
        assert_eq!(decode_text(b"\xEF\xBB\xBFcaf\xC3\xA9"), ("café".to_string(), "utf-8"));
        assert_eq!(decode_text(b"caf\xE9 \x80"), ("café €".to_string(), "windows-1252"));
        assert_eq!(decode_text(b"\xFF\xFEa\x00\x19\x02"), ("aș".to_string(), "utf-16le"));
        assert_eq!(decode_text(b"\xFE\xFF\x00a\x02\x19"), ("aș".to_string(), "utf-16be"));
        // A replacement character of the file's own does not make it another encoding.
        assert_eq!(decode_text("ș \u{FFFD}".as_bytes()), ("ș \u{FFFD}".to_string(), "utf-8"));
        assert_eq!(decode_text(b""), (String::new(), "utf-8"));
    }

    #[test]
    fn tables_are_cut_to_size_and_told() {
        let big: Vec<Vec<String>> = (0..2500).map(|i| vec![format!("<{i}>\r\nx")]).collect();
        let mut notes = Vec::new();
        let Block::Table { rows } = Cells::default().fit(table_of(&big), "f.csv", &mut notes).unwrap() else { panic!() };
        assert_eq!(rows.len(), 2000);
        assert_eq!(rows[0][0], "&lt;0&gt;<br>x");
        assert_eq!(notes, vec!["f.csv has 2,500 rows; the first 2,000 were kept"]);
        let wide = vec![(0..150).map(|i| i.to_string()).collect::<Vec<_>>(), vec![]];
        let mut notes = Vec::new();
        let Block::Table { rows } = Cells::default().fit(table_of(&wide), "w", &mut notes).unwrap() else { panic!() };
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
}
