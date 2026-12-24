//! `src/shared/mdtable.ts`: a pipe table's lines in Markdown.

use super::js::trim;
use super::scan::{run_length, Ahead};

/// `| --- | :-: |`: the line under a table's head.
pub fn is_table_rule(line: &str) -> bool {
    let mut line = trim(line);
    // The outer pipes may be left out.
    if line.contains('|') {
        line = line.strip_prefix('|').unwrap_or(line);
        if line.contains('|') {
            line = line.strip_suffix('|').unwrap_or(line);
        }
    }
    line.split('|').all(|cell| {
        let cell = trim(cell);
        let dashes = cell.strip_prefix(':').unwrap_or(cell);
        let dashes = dashes.strip_suffix(':').unwrap_or(dashes);
        !dashes.is_empty() && dashes.bytes().all(|b| b == b'-')
    })
}

/// The cells of a row. A pipe in a code span or a `[[link|label]]` parts
/// nothing; a backtick or a `[[` that is never closed is only text.
pub fn split_row(line: &str) -> Vec<String> {
    let mut text = trim(line);
    text = text.strip_prefix('|').unwrap_or(text);
    if text.ends_with('|') && !text.ends_with("\\|") {
        text = &text[..text.len() - 1];
    }
    let b = text.as_bytes();
    let mut ahead = Ahead::new(text);
    let mut cells = Vec::new();
    let mut current = String::new();
    // What is read and not yet in `current` starts at `from`.
    let (mut from, mut at) = (0, 0);
    while at < b.len() {
        match b[at] {
            b'\\' => {
                // An escaped pipe, backtick or backslash; before a pipe, a backslash is always the pipe's.
                let pair = match b.get(at + 1) {
                    Some(b'|' | b'`') => true,
                    Some(b'\\') => b.get(at + 2) != Some(&b'|'),
                    _ => false,
                };
                at += if pair { 2 } else { 1 };
            }
            b'`' => {
                let length = run_length(b, at);
                at = ahead.closing_ticks(length, at + length).unwrap_or(at) + length;
            }
            b'|' => {
                current.push_str(&text[from..at]);
                cells.push(trim(&current).to_owned());
                current.clear();
                at += 1;
                from = at;
            }
            b'[' if b.get(at + 1) == Some(&b'[') => match ahead.next("]]", at + 2) {
                Some(close) => {
                    current.push_str(&text[from..at]);
                    // Inside a wiki link `\|` is Obsidian's way to write its bar in a table.
                    current.push_str(&text[at..close + 2].replace("\\|", "|"));
                    at = close + 2;
                    from = at;
                }
                None => at += 1,
            },
            _ => at += 1,
        }
    }
    current.push_str(&text[from..]);
    cells.push(trim(&current).to_owned());
    cells
}
