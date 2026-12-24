//! The RTF reader: a Rich Text Format file as blocks.
//!
//! The same small reader, step for step: paragraphs, bold, italic,
//! underline and strike-through, `\uN` and `\'hh` characters in the
//! file's code page (encoding_rs: the same WHATWG decoders as Bun's
//! TextDecoder), HYPERLINK fields, headings from `\outlinelevel` and the
//! stylesheet, list paragraphs, `\cell`/`\row` tables and PNG or JPEG
//! pictures. Text is kept in UTF-16 as the script keeps it, so `\u`
//! surrogate pairs come together the same way.

use crate::importcommon::{heading_html, picture_block, plural, Block, InlineBuilder, Out, RunStyle};
use crate::importtable::{Cells, Table};
use crate::js::{self, Fallible};
use encoding_rs::Encoding;
use rustc_hash::FxHashMap as HashMap;

/// Groups whose text is not the document's.
const SKIP: &[&str] = &[
    "fonttbl", "colortbl", "info", "header", "headerl", "headerr", "headerf", "footer", "footerl", "footerr", "footerf", "listtable", "listoverridetable", "revtbl", "rsidtbl", "generator",
    "xmlnstbl", "themedata", "colorschememapping", "latentstyles", "datastore", "pgdsctbl", "mmathPr", "filetbl", "nonshppict", "footnote", "annotation", "atnid", "atnauthor", "object",
    "objdata", "bkmkstart", "bkmkend", "xe", "tc", "txe", "fldtype", "userprops", "docvar", "template",
];

fn skipped(word: &str) -> bool {
    use std::sync::OnceLock;
    static SET: OnceLock<rustc_hash::FxHashSet<&'static str>> = OnceLock::new();
    SET.get_or_init(|| SKIP.iter().copied().collect()).contains(word)
}

fn symbol(word: &str) -> Fallible<Option<&'static str>> {
    Ok(Some(match word {
        "emdash" => "\u{2014}",
        "endash" => "\u{2013}",
        "bullet" => "\u{2022}",
        "lquote" => "\u{2018}",
        "rquote" => "\u{2019}",
        "ldblquote" => "\u{201C}",
        "rdblquote" => "\u{201D}",
        "emspace" | "enspace" | "qmspace" | "tab" => " ",
        // `word in SYMBOLS` is true for what every object inherits: the script then writes a function's source.
        "constructor" | "hasOwnProperty" | "isPrototypeOf" | "propertyIsEnumerable" | "toString" | "valueOf" | "toLocaleString" => return js::fallback(),
        _ => return Ok(None),
    }))
}

#[derive(Clone, Copy, PartialEq)]
enum Dest {
    Text,
    Skip,
    Pict,
    FldInst,
    PnText,
    Stylesheet,
}

#[derive(Clone, Copy, PartialEq)]
enum Owns {
    None,
    Pict,
    FldRslt,
    Fld,
    Style,
}

#[derive(Clone)]
struct GroupState {
    style: RunStyle,
    dest: Dest,
    uc: f64,
    owns: Owns,
}

struct Para {
    text: InlineBuilder,
    in_table: bool,
    outline: f64,    // -1 when none
    list_level: f64, // -1 when not a list paragraph
    marker: Vec<u16>,
}

fn new_para(in_table: bool) -> Para {
    Para { text: InlineBuilder::default(), in_table, outline: -1.0, list_level: -1.0, marker: Vec::new() }
}

fn codepage(cp: f64) -> &'static Encoding {
    let label = if cp == 932.0 {
        "shift_jis".to_string()
    } else if cp == 936.0 {
        "gbk".to_string()
    } else if cp == 949.0 {
        "euc-kr".to_string()
    } else if cp == 950.0 {
        "big5".to_string()
    } else if (874.0..=1258.0).contains(&cp) {
        format!("windows-{}", js::number_to_string(cp))
    } else {
        "windows-1252".to_string()
    };
    Encoding::for_label(label.as_bytes()).unwrap_or(encoding_rs::WINDOWS_1252)
}

/// A heading level from a style's name: "heading 2" is 2, "Title" is 1, deeper than 3 is 3.
fn heading_from_name(name: &[u16]) -> f64 {
    let name = String::from_utf16_lossy(name);
    // .replace(/;\s*$/, "").trim().toLowerCase()
    let bare = name.trim_end_matches(js::is_js_space);
    let bare = if bare.ends_with(';') { &bare[..bare.len() - 1] } else { &name[..] };
    let lower = js::trim(bare).to_lowercase();
    if lower == "title" {
        return 1.0;
    }
    // /^heading\s*(\d)$/
    if let Some(rest) = lower.strip_prefix("heading") {
        let digit = rest.trim_start_matches(js::is_js_space);
        if digit.len() == 1 && digit.as_bytes()[0].is_ascii_digit() {
            return ((digit.as_bytes()[0] - b'0') as f64).clamp(1.0, 3.0);
        }
    }
    0.0
}

/// `parseInt(text, 16)` of the two characters after `\'`.
fn parse_hex(text: &[u8]) -> f64 {
    let mut s = text;
    while let Some(&b) = s.first() {
        if matches!(b, b'\t' | b'\n' | 0x0b | 0x0c | b'\r' | b' ' | 0xa0) {
            s = &s[1..];
        } else {
            break;
        }
    }
    let mut sign = 1.0;
    if let Some(&b) = s.first() {
        if b == b'-' || b == b'+' {
            if b == b'-' {
                sign = -1.0;
            }
            s = &s[1..];
        }
    }
    if s.len() >= 2 && s[0] == b'0' && (s[1] == b'x' || s[1] == b'X') {
        s = &s[2..];
    }
    let mut value = 0f64;
    let mut any = false;
    for &b in s {
        match (b as char).to_digit(16) {
            Some(d) => {
                value = value * 16.0 + d as f64;
                any = true;
            }
            None => break,
        }
    }
    if any {
        sign * value
    } else {
        f64::NAN
    }
}

/// `String.fromCharCode(code)`: the code unit `code` modulo 2¹⁶.
fn char_code(code: f64) -> u16 {
    let t = code.trunc() % 65536.0;
    (if t < 0.0 { t + 65536.0 } else { t }) as u16
}

/// `/HYPERLINK\s+"([^"]+)"/i`, else `/HYPERLINK\s+(\S+)/i`.
fn hyperlink(instruction: &[u16]) -> Option<Vec<u16>> {
    let word: Vec<u16> = "hyperlink".encode_utf16().collect();
    let space = |c: u16| js::is_js_space_unit(c);
    let starts: Vec<usize> = (0..instruction.len().saturating_sub(word.len() - 1))
        .filter(|&p| instruction[p..p + word.len()].iter().zip(&word).all(|(&a, &b)| (if (65..=90).contains(&a) { a + 32 } else { a }) == b))
        .collect();
    let after_space = |p: usize| {
        let mut k = p + word.len();
        while k < instruction.len() && space(instruction[k]) {
            k += 1;
        }
        (k > p + word.len()).then_some(k)
    };
    for &p in &starts {
        let Some(k) = after_space(p) else { continue };
        if instruction.get(k) != Some(&(b'"' as u16)) {
            continue;
        }
        let mut end = k + 1;
        while end < instruction.len() && instruction[end] != b'"' as u16 {
            end += 1;
        }
        if end < instruction.len() && end > k + 1 {
            return Some(instruction[k + 1..end].to_vec());
        }
    }
    for &p in &starts {
        let Some(k) = after_space(p) else { continue };
        let mut end = k;
        while end < instruction.len() && !space(instruction[end]) {
            end += 1;
        }
        if end > k {
            return Some(instruction[k..end].to_vec());
        }
    }
    None
}

/// `/\d|^[a-z]{1,3}[.)]/i` on a list marker, trimmed.
fn ordered_marker(marker: &[u16]) -> bool {
    let m = js::trim_units(marker);
    if m.iter().any(|&c| (b'0' as u16..=b'9' as u16).contains(&c)) {
        return true;
    }
    let letters = m.iter().take_while(|&&c| (c < 128) && (c as u8).is_ascii_alphabetic()).count();
    // [a-z]{1,3} is greedy but backtracks: any 1–3 letters then . or ).
    (1..=letters.min(3)).any(|n| m.get(n).is_some_and(|&c| c == b'.' as u16 || c == b')' as u16))
}

struct Reader {
    decoder: &'static Encoding,
    out: Vec<Block>,
    stack: Vec<GroupState>,
    state: GroupState,
    para: Para,
    pending_ignorable: bool,
    skip_chars: f64,
    hex_bytes: Vec<u8>,
    /// The picture being read: its bytes so far, a half byte waiting for its pair, its type.
    pict: Option<(Vec<u8>, Option<u8>, Option<&'static str>)>,
    field_instruction: Vec<u16>,
    field_href: Option<Vec<u16>>,
    skipped_pictures: usize,
    pending_pictures: Vec<Block>,
    style_headings: HashMap<u64, f64>,
    style_entry: Option<(f64, Vec<u16>, f64)>,
    table: Table,
    /// What the file's tables may still hold, and what is told of those that were cut.
    room: Cells,
    notes: Vec<String>,
    cells: Vec<String>,
    cell_lines: Vec<String>,
    /// The index in `out` of the list being added to.
    open_list: Option<usize>,
}

fn key(value: f64) -> u64 {
    (value + 0.0).to_bits()
}

impl Reader {
    fn flush_hex(&mut self) -> Fallible<()> {
        if self.hex_bytes.is_empty() {
            return Ok(());
        }
        let (text, _) = self.decoder.decode_without_bom_handling(&self.hex_bytes);
        let units: Vec<u16> = text.encode_utf16().collect();
        self.hex_bytes.clear();
        self.emit(&units)
    }

    fn emit(&mut self, text: &[u16]) -> Fallible<()> {
        match self.state.dest {
            Dest::FldInst => self.field_instruction.extend_from_slice(text),
            Dest::PnText => self.para.marker.extend_from_slice(text),
            Dest::Stylesheet => {
                if let Some(entry) = &mut self.style_entry {
                    entry.1.extend_from_slice(text);
                }
            }
            Dest::Text => match &self.field_href {
                Some(href) => {
                    let style = RunStyle { href: Some(href.clone()), ..self.state.style.clone() };
                    self.para.text.add(text, &style);
                }
                None => self.para.text.add(text, &self.state.style),
            },
            _ => {}
        }
        Ok(())
    }

    fn emit_str(&mut self, text: &str) -> Fallible<()> {
        let units: Vec<u16> = text.encode_utf16().collect();
        self.emit(&units)
    }

    fn flush_table(&mut self) -> Fallible<()> {
        if !self.cells.is_empty() || !self.cell_lines.is_empty() {
            self.end_row()?;
        }
        if !self.table.is_empty() {
            let table = std::mem::take(&mut self.table);
            self.out.extend(self.room.fit(table, "A table", &mut self.notes));
        }
        Ok(())
    }

    fn end_para(&mut self) -> Fallible<()> {
        self.flush_hex()?;
        if self.para.in_table {
            if !self.para.text.empty() {
                let html = self.para.text.html()?;
                self.cell_lines.push(html);
            }
        } else {
            self.flush_table()?;
            let html = self.para.text.html()?;
            if self.para.list_level >= 0.0 {
                let style = if ordered_marker(&self.para.marker) { "ordered" } else { "bullet" };
                let open = self.open_list.filter(|&at| matches!(&self.out[at], Block::List { style: s, .. } if *s == style));
                let at = match open {
                    Some(at) => at,
                    None => {
                        self.out.push(Block::List { style, items: Vec::new() });
                        self.out.len() - 1
                    }
                };
                self.open_list = Some(at);
                if let Block::List { items, .. } = &mut self.out[at] {
                    items.push((html, self.para.list_level.min(3.0)));
                }
            } else {
                self.open_list = None;
                if self.para.outline >= 0.0 && !self.para.text.empty() {
                    self.out.push(Block::Heading { html: heading_html(html), level: (self.para.outline + 1.0).min(3.0) as u8 });
                } else if !self.para.text.empty() {
                    self.out.push(Block::Paragraph { html });
                }
            }
        }
        let pictures = std::mem::take(&mut self.pending_pictures);
        self.out.extend(pictures);
        let mut next = new_para(self.para.in_table);
        next.outline = self.para.outline;
        next.list_level = self.para.list_level;
        self.para = next;
        Ok(())
    }

    fn end_cell(&mut self) -> Fallible<()> {
        self.flush_hex()?;
        if !self.para.text.empty() {
            let html = self.para.text.html()?;
            self.cell_lines.push(html);
        }
        self.cells.push(std::mem::take(&mut self.cell_lines).join("<br>"));
        self.para = new_para(true);
        Ok(())
    }

    fn end_row(&mut self) -> Fallible<()> {
        if !self.cell_lines.is_empty() {
            self.end_cell()?;
        }
        if !self.cells.is_empty() {
            let cells = std::mem::take(&mut self.cells);
            let width = cells.len();
            self.table.push(cells, width);
        }
        Ok(())
    }

    fn end_picture(&mut self) {
        let Some((data, _, mime)) = self.pict.take() else { return };
        match picture_block(&data, mime, "") {
            Some(block) => self.pending_pictures.push(block),
            None => self.skipped_pictures += 1,
        }
    }

    fn control(&mut self, word: &str, param: Option<f64>) -> Fallible<()> {
        if self.pending_ignorable {
            self.pending_ignorable = false;
            if !matches!(word, "shppict" | "fldinst" | "pntext" | "pn") {
                self.state.dest = Dest::Skip;
                return Ok(());
            }
        }
        match self.state.dest {
            Dest::Skip => return Ok(()),
            Dest::Pict => {
                if let Some(pict) = &mut self.pict {
                    if word == "pngblip" {
                        pict.2 = Some("image/png");
                    } else if word == "jpegblip" {
                        pict.2 = Some("image/jpeg");
                    }
                }
                return Ok(());
            }
            _ => {}
        }
        if word == "stylesheet" {
            self.state.dest = Dest::Stylesheet;
            return Ok(());
        }
        if self.state.dest == Dest::Stylesheet {
            // Only which styles are headings matters.
            if word == "s" {
                self.state.owns = Owns::Style;
                self.style_entry = Some((param.unwrap_or(0.0), Vec::new(), -1.0));
            } else if word == "outlinelevel" {
                if let Some(entry) = &mut self.style_entry {
                    entry.2 = param.unwrap_or(0.0);
                }
            }
            return Ok(());
        }
        if self.state.dest == Dest::PnText {
            // A list marker ("1.", a bullet): only its characters matter.
            if word == "u" {
                let code = param.unwrap_or(0.0);
                let code = if code < 0.0 { code + 65536.0 } else { code };
                self.emit(&[char_code(code)])?;
                self.skip_chars = self.state.uc;
            } else if let Some(text) = symbol(word)? {
                self.emit_str(text)?;
            }
            return Ok(());
        }
        if skipped(word) {
            self.state.dest = Dest::Skip;
            return Ok(());
        }
        let flag = param.is_none_or(|p| p != 0.0);
        match word {
            "ansicpg" => {
                if let Some(p) = param.filter(|&p| p != 0.0 && !p.is_nan()) {
                    self.decoder = codepage(p);
                }
            }
            "par" | "sect" | "page" => {
                if self.state.dest == Dest::Text {
                    self.end_para()?;
                }
            }
            "line" => {
                if self.state.dest == Dest::Text {
                    self.para.text.line_break();
                }
            }
            "pard" => {
                self.para.in_table = false;
                self.para.outline = -1.0;
                self.para.list_level = -1.0;
            }
            "intbl" => self.para.in_table = true,
            "cell" => self.end_cell()?,
            "row" => {
                self.end_row()?;
                self.para = new_para(false);
            }
            "outlinelevel" => self.para.outline = param.unwrap_or(0.0),
            "s" => {
                if let Some(&level) = self.style_headings.get(&key(param.unwrap_or(0.0))) {
                    if level != 0.0 {
                        self.para.outline = level - 1.0;
                    }
                }
            }
            "ls" => {
                if self.para.list_level < 0.0 {
                    self.para.list_level = 0.0;
                }
            }
            "ilvl" => self.para.list_level = param.unwrap_or(0.0),
            "pntext" | "listtext" => {
                self.state.dest = Dest::PnText;
                if self.para.list_level < 0.0 {
                    self.para.list_level = 0.0;
                }
            }
            "pn" => self.state.dest = Dest::Skip,
            "plain" => self.state.style = RunStyle::default(),
            "b" => self.state.style.bold = Some(flag),
            "i" => self.state.style.italic = Some(flag),
            "ul" | "uld" | "uldb" | "ulw" => self.state.style.underline = Some(flag),
            "ulnone" => self.state.style.underline = Some(false),
            "strike" | "striked" => self.state.style.strike = Some(flag),
            "uc" => self.state.uc = param.unwrap_or(1.0),
            "u" => {
                self.flush_hex()?;
                let code = param.unwrap_or(0.0);
                let code = if code < 0.0 { code + 65536.0 } else { code };
                self.emit(&[char_code(code)])?;
                self.skip_chars = self.state.uc;
            }
            "pict" => {
                self.state.dest = Dest::Pict;
                self.state.owns = Owns::Pict;
                self.pict = Some((Vec::new(), None, None));
            }
            "field" => self.state.owns = Owns::Fld,
            "fldinst" => {
                self.state.dest = Dest::FldInst;
                self.field_instruction.clear();
            }
            "fldrslt" => {
                self.field_href = hyperlink(&self.field_instruction);
                self.state.owns = Owns::FldRslt;
            }
            _ => {
                if let Some(text) = symbol(word)? {
                    self.emit_str(text)?;
                }
            }
        }
        Ok(())
    }
}

/// Bytes as Latin-1 (one char per byte) start with optional space and `{\rtf`.
fn is_rtf(bytes: &[u8]) -> bool {
    let start = bytes.iter().position(|b| !matches!(b, b'\t' | b'\n' | 0x0b | 0x0c | b'\r' | b' ' | 0xa0)).unwrap_or(bytes.len());
    bytes[start..].starts_with(b"{\\rtf")
}

pub fn read_rtf(source: &[u8], name: &str) -> Fallible<Out> {
    if !is_rtf(source) {
        return Err(format!("{name} is not an RTF file."));
    }
    let state = GroupState { style: RunStyle::default(), dest: Dest::Text, uc: 1.0, owns: Owns::None };
    let mut r = Reader {
        decoder: codepage(1252.0),
        out: Vec::new(),
        stack: Vec::new(),
        state,
        para: new_para(false),
        pending_ignorable: false,
        skip_chars: 0.0,
        hex_bytes: Vec::new(),
        pict: None,
        field_instruction: Vec::new(),
        field_href: None,
        skipped_pictures: 0,
        pending_pictures: Vec::new(),
        style_headings: HashMap::default(),
        style_entry: None,
        table: Table::default(),
        room: Cells::default(),
        notes: Vec::new(),
        cells: Vec::new(),
        cell_lines: Vec::new(),
        open_list: None,
    };
    let n = source.len();
    let mut i = 0;
    while i < n {
        let ch = source[i];
        if ch == b'{' {
            r.flush_hex()?;
            r.stack.push(r.state.clone());
            r.state.owns = Owns::None;
            i += 1;
            continue;
        }
        if ch == b'}' {
            r.flush_hex()?;
            if r.state.owns == Owns::Pict {
                r.end_picture();
            }
            if r.state.owns == Owns::FldRslt {
                r.field_href = None;
            }
            if r.state.owns == Owns::Style {
                if let Some((no, name, outline)) = r.style_entry.take() {
                    let level = if (0.0..9.0).contains(&outline) { (outline + 1.0).min(3.0) } else { heading_from_name(&name) };
                    if level != 0.0 {
                        r.style_headings.insert(key(no), level);
                    }
                }
            }
            if let Some(previous) = r.stack.pop() {
                r.state = previous;
            }
            r.pending_ignorable = false;
            i += 1;
            continue;
        }
        if ch == b'\\' {
            let next = source.get(i + 1).copied();
            if next == Some(b'\'') {
                let byte = parse_hex(&source[(i + 2).min(n)..(i + 4).min(n)]);
                i += 4;
                if r.skip_chars > 0.0 {
                    r.skip_chars -= 1.0;
                    continue;
                }
                if byte.is_finite() && r.state.dest != Dest::Skip {
                    r.hex_bytes.push((byte.trunc() as i64).rem_euclid(256) as u8);
                }
                continue;
            }
            r.flush_hex()?;
            if next.is_some_and(|b| b.is_ascii_alphabetic()) {
                // /^([a-z]+)(-?\d+)? ?/i within the next 39 characters.
                let window = &source[i + 1..(i + 40).min(n)];
                let letters = window.iter().take_while(|b| b.is_ascii_alphabetic()).count();
                let mut k = letters;
                let mut param = None;
                let digits_from = if window.get(k) == Some(&b'-') { k + 1 } else { k };
                let digits = window[digits_from.min(window.len())..].iter().take_while(|b| b.is_ascii_digit()).count();
                if digits > 0 {
                    let text = std::str::from_utf8(&window[k..digits_from + digits]).unwrap();
                    param = Some(js::to_number(text));
                    k = digits_from + digits;
                }
                if window.get(k) == Some(&b' ') {
                    k += 1;
                }
                let word = std::str::from_utf8(&window[..letters]).unwrap();
                i += 1 + k;
                if word == "bin" {
                    let skip = param.unwrap_or(0.0).max(0.0);
                    i = if skip >= (n - i.min(n)) as f64 { n.max(i) } else { i + skip as usize };
                    continue;
                }
                if r.skip_chars > 0.0 && word != "u" {
                    r.skip_chars -= 1.0;
                    continue;
                }
                r.control(word, param)?;
                continue;
            }
            i += 2;
            match next {
                Some(b'*') => r.pending_ignorable = true,
                _ if r.skip_chars > 0.0 => r.skip_chars -= 1.0,
                Some(b'~') => r.emit_str("\u{A0}")?,
                Some(b'_') => r.emit_str("-")?,
                Some(c @ (b'\\' | b'{' | b'}')) => r.emit(&[c as u16])?,
                Some(b'\n' | b'\r') => {
                    if r.state.dest == Dest::Text {
                        r.end_para()?;
                    }
                }
                _ => {}
            }
            continue;
        }
        if ch == b'\r' || ch == b'\n' {
            i += 1;
            continue;
        }
        // Plain text up to the next special character.
        let mut j = i;
        while j < n && !matches!(source[j], b'\\' | b'{' | b'}' | b'\r' | b'\n') {
            j += 1;
        }
        let mut run = &source[i..j];
        i = j;
        if r.skip_chars > 0.0 {
            let cut = r.skip_chars.min(run.len() as f64);
            run = &run[(cut.trunc() as usize).min(run.len())..];
            r.skip_chars -= cut;
        }
        if run.is_empty() {
            continue;
        }
        if r.state.dest == Dest::Pict {
            // The hex digits, paired into bytes as they come (anything else is dropped).
            if let Some((data, half, _)) = &mut r.pict {
                for &b in run {
                    let Some(digit) = (b as char).to_digit(16) else { continue };
                    match half.take() {
                        Some(high) => data.push(high << 4 | digit as u8),
                        None => *half = Some(digit as u8),
                    }
                }
            }
            continue;
        }
        r.flush_hex()?;
        if run.iter().any(|&b| b >= 0x80) {
            // Bytes above 0x7f written raw are in the code page too.
            let (text, _) = r.decoder.decode_without_bom_handling(run);
            r.emit_str(&text.into_owned())?;
        } else {
            let units: Vec<u16> = run.iter().map(|&b| b as u16).collect();
            r.emit(&units)?;
        }
    }
    r.flush_hex()?;
    if !r.para.text.empty() || !r.pending_pictures.is_empty() {
        r.end_para()?;
    }
    r.flush_table()?;
    let mut out = Out { blocks: r.out, notes: r.notes, threads: Vec::new() };
    if r.skipped_pictures > 0 {
        out.notes.push(format!("{} in a format Noter cannot show left out", plural(r.skipped_pictures, "picture")));
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn blocks(source: &str) -> Vec<Block> {
        read_rtf(source.as_bytes(), "t.rtf").unwrap().blocks
    }

    fn p(html: &str) -> Block {
        Block::Paragraph { html: html.into() }
    }

    #[test]
    fn paragraphs_and_inline_looks() {
        assert_eq!(blocks(r"{\rtf1\ansi {\b bold}\b0  and {\i it}\par second\ul u\ulnone\par}"), vec![p("<b>bold</b> and <i>it</i>"), p("second<u>u</u>")]);
    }

    #[test]
    fn code_pages_unicode_and_skipping() {
        assert_eq!(blocks(r"{\rtf1\ansi\ansicpg1252 caf\'e9 \u8364? \uc2\u20013XY!\par}"), vec![p("café € 中!")]);
        assert_eq!(blocks(r"{\rtf1\ansicpg1251 \'cf\'f0\'e8\par}"), vec![p("При")]);
        assert_eq!(blocks(r"{\rtf1 \u-10179?\u-8704?\par}"), vec![p("😀")]);
        assert_eq!(read_rtf(br"{\rtf1 \u-10179?x\par}", "t").unwrap_err(), js::FALLBACK);
        assert_eq!(blocks(r"{\rtf1{\fonttbl{\f0 Arial;}}{\*\unknown x}{\info{\title T}}text\par}"), vec![p("text")]);
    }

    #[test]
    fn headings_lists_links_and_tables() {
        let src = r#"{\rtf1{\stylesheet{\s1\outlinelevel0 heading 1;}{\s2 Heading 2;}}\pard\s1 Big\par\pard\s2 Mid\par\pard{\pntext 1.}\ls1 one\par{\pntext 2.}\ls1 two\par\pard{\field{\*\fldinst HYPERLINK "https://x.y"}{\fldrslt site}}\par\trowd\intbl a\cell b\cell\row\pard after\par}"#;
        assert_eq!(
            blocks(src),
            vec![
                Block::Heading { html: "Big".into(), level: 1 },
                Block::Heading { html: "Mid".into(), level: 2 },
                Block::List { style: "ordered", items: vec![("one".into(), 0.0), ("two".into(), 0.0)] },
                p("<a href=\"https://x.y\">site</a>"),
                Block::Table { rows: vec![vec!["a".into(), "b".into()]] },
                p("after"),
            ]
        );
    }

    /// Rows and cells each go up to 20,000: written out they are gigabytes.
    #[test]
    fn a_wide_table_is_kept_to_the_limits_and_told() {
        let src = format!(r"{{\rtf1\trowd\intbl {}\row{}\pard after\par}}", r"a\cell ".repeat(20_000), r"\intbl b\cell\row".repeat(20_000));
        let out = read_rtf(src.as_bytes(), "t").unwrap();
        let Block::Table { rows } = &out.blocks[0] else { panic!() };
        assert_eq!((rows.len(), rows[0].len(), rows[1].len()), (2000, 100, 100));
        assert_eq!(out.blocks[1], p("after"));
        assert_eq!(out.notes, vec!["A table has 20,001 rows; the first 2,000 were kept", "A table has 20,000 columns; the first 100 were kept"]);
    }

    #[test]
    fn pictures_and_errors() {
        let out = read_rtf(br"{\rtf1 {\pict\pngblip 89504e47}{\pict\wmetafile8 0102}\par}", "t").unwrap();
        assert_eq!(out.blocks, vec![Block::Image { mime: "image/png", data: vec![0x89, 0x50, 0x4e, 0x47], alt: "".into() }]);
        assert_eq!(out.notes, vec!["1 picture in a format Noter cannot show left out"]);
        assert_eq!(read_rtf(b"hello", "x.rtf").unwrap_err(), "x.rtf is not an RTF file.");
        assert_eq!(read_rtf(br"{\rtf1 \constructor}", "x").unwrap_err(), js::FALLBACK);
        assert!(read_rtf(br"{\rtf1 \bin999999999 x}", "x").unwrap().blocks.is_empty());
    }

    #[test]
    fn markers_and_names() {
        let u = |s: &str| s.encode_utf16().collect::<Vec<u16>>();
        assert!(ordered_marker(&u(" 3. ")));
        assert!(ordered_marker(&u("iv)")));
        assert!(!ordered_marker(&u("\u{2022}")));
        assert!(!ordered_marker(&u("abcd.")));
        assert_eq!(heading_from_name(&u("heading 2;")), 2.0);
        assert_eq!(heading_from_name(&u("Heading7")), 3.0);
        assert_eq!(heading_from_name(&u("Title")), 1.0);
        assert_eq!(heading_from_name(&u("Normal")), 0.0);
        assert_eq!(parse_hex(b"e9"), 233.0);
        assert_eq!(parse_hex(b" 4"), 4.0);
        assert_eq!(parse_hex(b"-4"), -4.0);
        assert!(parse_hex(b"zz").is_nan());
        assert_eq!(hyperlink(&u("HYPERLINK  \"a b\" \\o x")), Some(u("a b")));
        assert_eq!(hyperlink(&u(" hyperlink http://x ")), Some(u("http://x")));
        assert_eq!(hyperlink(&u("HYPERLINK")), None);
    }
}

#[cfg(test)]
mod timing {
    /// `cargo test --release timing -- --ignored --nocapture`, with the bench inputs made.
    #[test]
    #[ignore]
    fn a_big_rtf() {
        let path = format!("{}/.cache/noter/bench-formats/big.rtf", std::env::var("HOME").unwrap());
        let Ok(bytes) = std::fs::read(path) else { return };
        let t = std::time::Instant::now();
        let out = super::read_rtf(&bytes, "big.rtf").unwrap();
        let read = t.elapsed();
        let json = out.json();
        eprintln!("rtf read {:?}, json {:?} ({} bytes, {} blocks)", read, t.elapsed(), json.len(), out.blocks.len());
    }
}
