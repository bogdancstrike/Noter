//! The built-in PDF text reader and the
//! paragraphs and lists made from a PDF's text (its own, or pdftotext's).
//!
//! The same reader, step for step: objects found by `N G obj`, FlateDecode
//! streams inflated (zlib-rs, which stops, fails and keeps a cut-off
//! stream's start exactly as Bun's zlib does), object streams, the page
//! tree, each font's ToUnicode map, and the Tj, TJ, ' and " operators.
//! The file is read as Latin-1 (a byte is a character), as the script
//! reads it; the text shown is kept in UTF-16 as the script keeps it.

use crate::importcommon::{Block, Out};
use crate::js::{self, Fallible};
use crate::budget::Budget;
use crate::limits::PDF_DEPTH;
use crate::zip::inflate;
use rayon::prelude::*;
use regex::bytes::Regex;
use rustc_hash::FxHashMap as HashMap;
use std::borrow::Cow;
use std::sync::OnceLock;

/// JavaScript's `\s` within Latin-1.
const WS: &str = r"[\t\n\x0B\x0C\r \xA0]";

fn is_ws(b: u8) -> bool {
    matches!(b, b'\t' | b'\n' | 0x0B | 0x0C | b'\r' | b' ' | 0xA0)
}

macro_rules! pattern {
    ($name:ident, $source:expr) => {
        fn $name() -> &'static Regex {
            static RE: OnceLock<Regex> = OnceLock::new();
            RE.get_or_init(|| Regex::new(&$source.replace("WS", WS)).expect("pattern compiles"))
        }
    };
}

pattern!(re_obj, r"(?-u)([0-9]+)WS+([0-9]+)WS+obj\b");
pattern!(re_stream, r"(?-u)stream\r?\n");
pattern!(re_ref, r"(?-u)([0-9]+)WS+[0-9]+WS+R");
pattern!(re_font, r"(?-u)/([^\t\n\x0B\x0C\r \xA0/<>\[\]()]+)WS+([0-9]+)WS+[0-9]+WS+R");
pattern!(re_type_objstm, r"(?-u)/TypeWS*/ObjStm");
pattern!(re_type_catalog, r"(?-u)/TypeWS*/Catalog");
pattern!(re_type_pages, r"(?-u)/TypeWS*/Pages");
pattern!(re_type_page, r"(?-u)/TypeWS*/Page\b");
pattern!(re_first, r"(?-u)/FirstWS+([0-9]+)");
pattern!(re_encrypt, r"(?-u)/EncryptWS");
pattern!(re_bad_filter, r"(?-u)/(LZWDecode|DCTDecode|JBIG2Decode|CCITTFaxDecode|JPXDecode)");
pattern!(re_identity, r"(?-u)Identity-H|Identity-V");
pattern!(re_codespace, r"(?i-u)begincodespacerangeWS*<([0-9a-f]+)>");
pattern!(re_bfchar_section, r"(?s-u)beginbfchar(.*?)endbfchar");
pattern!(re_bfchar, r"(?i-u)<([0-9a-f]+)>WS*<([0-9a-f]*)>");
pattern!(re_bfrange_section, r"(?s-u)beginbfrange(.*?)endbfrange");
pattern!(re_bfrange, r"(?i-u)<([0-9a-f]+)>WS*<([0-9a-f]+)>WS*(<[0-9a-f]*>|\[[^\]]*\])");
pattern!(re_hex_item, r"(?i-u)<([0-9a-f]*)>");

fn contains(haystack: &[u8], needle: &[u8]) -> bool {
    memchr::memmem::find(haystack, needle).is_some()
}

fn find_from(haystack: &[u8], needle: &[u8], from: usize) -> Option<usize> {
    if from > haystack.len() {
        return None;
    }
    memchr::memmem::find(&haystack[from..], needle).map(|at| at + from)
}

/// A number from ASCII digits (`Number("123")`).
fn digits_value(digits: &[u8]) -> f64 {
    std::str::from_utf8(digits).ok().and_then(|s| s.parse().ok()).unwrap_or(f64::NAN)
}

/// A Map key for a number (SameValueZero).
fn key(value: f64) -> u64 {
    if value.is_nan() {
        u64::MAX
    } else {
        (value + 0.0).to_bits()
    }
}

/* ------------------------------------------------------------------ *
 * The objects
 * ------------------------------------------------------------------ */

struct PdfObject<'a> {
    /// The object's text before any stream: its dictionary or value.
    head: Cow<'a, [u8]>,
    /// The stream's bytes as they are in the file, decoded the first time they are read.
    raw: Option<&'a [u8]>,
    decoded: OnceLock<Vec<u8>>,
}

impl<'a> PdfObject<'a> {
    fn new(head: Cow<'a, [u8]>, raw: Option<&'a [u8]>) -> Self {
        PdfObject { head, raw, decoded: OnceLock::new() }
    }

    /// The decoded stream (`object.stream`): None when the object has none.
    fn stream(&self, budget: &Budget) -> Option<&[u8]> {
        let raw = self.raw?;
        Some(self.decoded.get_or_init(|| decode_stream(&self.head, raw, budget)))
    }
}

struct Objects<'a> {
    /// In the order the script's Map keeps them.
    list: Vec<(f64, PdfObject<'a>)>,
    at: HashMap<u64, usize>,
    /// What its streams may still unpack to.
    budget: Budget,
}

impl<'a> Objects<'a> {
    fn set(&mut self, id: f64, object: PdfObject<'a>) {
        match self.at.get(&key(id)) {
            Some(&i) => self.list[i].1 = object,
            None => {
                self.at.insert(key(id), self.list.len());
                self.list.push((id, object));
            }
        }
    }

    fn get(&self, id: f64) -> Option<&PdfObject<'a>> {
        self.at.get(&key(id)).map(|&i| &self.list[i].1)
    }

    fn head(&self, id: Option<f64>) -> &[u8] {
        id.and_then(|id| self.get(id)).map_or(&[], |o| &o.head)
    }
}

/// Its bytes; none for what is not text, or when the file unpacks to too much (its budget says so then).
fn decode_stream(head: &[u8], raw: &[u8], budget: &Budget) -> Vec<u8> {
    if !contains(head, b"/Filter") {
        return raw.to_vec();
    }
    // Only Flate: anything else (DCT pictures, LZW, …) is not text we can read.
    if !contains(head, b"/FlateDecode") || re_bad_filter().is_match(head) {
        return Vec::new();
    }
    inflate(raw, true, false, budget).or_else(|_| inflate(raw, true, true, budget)).unwrap_or_default()
}

/// `/\/Length\s+(\d+)(?!\s+\d+\s+R)/` (which, backtracking, can take a
/// reference's number less its last digit, as the script's does).
fn stream_length(head: &[u8]) -> Option<f64> {
    let mut from = 0;
    while let Some(at) = find_from(head, b"/Length", from) {
        from = at + 1;
        let mut k = at + 7;
        let ws_start = k;
        while k < head.len() && is_ws(head[k]) {
            k += 1;
        }
        if k == ws_start {
            continue;
        }
        let d0 = k;
        while k < head.len() && head[k].is_ascii_digit() {
            k += 1;
        }
        if k == d0 {
            continue;
        }
        if !reference_follows(head, k) {
            return Some(digits_value(&head[d0..k]));
        }
        if k - d0 > 1 {
            return Some(digits_value(&head[d0..k - 1]));
        }
    }
    None
}

/// Whether `\s+\d+\s+R` matches at `k`.
fn reference_follows(text: &[u8], mut k: usize) -> bool {
    let start = k;
    while k < text.len() && is_ws(text[k]) {
        k += 1;
    }
    if k == start {
        return false;
    }
    let d = k;
    while k < text.len() && text[k].is_ascii_digit() {
        k += 1;
    }
    if k == d {
        return false;
    }
    let w = k;
    while k < text.len() && is_ws(text[k]) {
        k += 1;
    }
    k > w && text.get(k) == Some(&b'R')
}

/// `/^\s*endstream/`
fn starts_endstream(text: &[u8]) -> bool {
    let mut k = 0;
    while k < text.len() && is_ws(text[k]) {
        k += 1;
    }
    text[k..].starts_with(b"endstream")
}

/// `String.prototype.slice` bounds: integers, negative from the end, clamped.
fn js_slice_bounds(len: usize, from: f64, to: Option<f64>) -> (usize, usize) {
    let clamp = |x: f64| -> usize {
        let x = if x.is_nan() { 0.0 } else { x.trunc() };
        if x < 0.0 {
            (len as f64 + x).max(0.0) as usize
        } else {
            x.min(len as f64) as usize
        }
    };
    let a = clamp(from);
    let b = to.map_or(len, clamp);
    (a, b.max(a))
}

fn read_objects(bytes: &[u8]) -> Objects<'_> {
    let mut objects = Objects { list: Vec::new(), at: HashMap::default(), budget: Budget::file() };
    let mut from = 0;
    while let Some(m) = re_obj().captures_at(bytes, from) {
        let whole = m.get(0).unwrap();
        let start = whole.end();
        let end = find_from(bytes, b"endobj", start);
        let body = &bytes[start..end.unwrap_or(bytes.len())];
        let mut head: &[u8] = body;
        let mut stream: Option<&[u8]> = None;
        if let Some(at) = re_stream().find(body) {
            if contains(&body[..at.start()], b"<<") {
                head = &body[..at.start()];
                let from_at = start + at.end();
                let mut to = stream_length(head).map_or(-1.0, |length| from_at as f64 + length);
                let fits = to >= from_at as f64 && to <= bytes.len() as f64 && starts_endstream(&bytes[to as usize..(to as usize + 20).min(bytes.len())]);
                if !fits {
                    let mut end_at = find_from(bytes, b"endstream", from_at).unwrap_or(bytes.len());
                    while end_at > from_at && (bytes[end_at - 1] == b'\n' || bytes[end_at - 1] == b'\r') {
                        end_at -= 1;
                    }
                    to = end_at as f64;
                }
                let to = to as usize;
                stream = Some(&bytes[from_at.min(bytes.len())..to.clamp(from_at.min(bytes.len()), bytes.len())]);
            }
        }
        // Later objects with the same number are updates and win.
        objects.set(digits_value(&m[1]), PdfObject::new(Cow::Borrowed(head), stream));
        from = match end {
            Some(end) if end > 0 => end,
            _ => whole.end(),
        };
    }
    // Objects packed into object streams (PDF 1.5 and later).
    let count = objects.list.len();
    let mut packed: Vec<(f64, Vec<u8>)> = Vec::new();
    for i in 0..count {
        let object = &objects.list[i].1;
        if object.raw.is_none() || !re_type_objstm().is_match(&object.head) {
            continue;
        }
        let content = object.stream(&objects.budget).unwrap();
        let first = re_first().captures(&object.head).map_or(0.0, |c| digits_value(&c[1]));
        let (a, b) = js_slice_bounds(content.len(), 0.0, Some(first));
        // .trim().split(/\s+/).map(Number): "" is one token, and Number("") is 0.
        let trimmed = js_trim(&content[a..b]);
        let numbers: Vec<f64> = if trimmed.is_empty() {
            vec![0.0]
        } else {
            trimmed.split(|&c| is_ws(c)).filter(|t| !t.is_empty()).map(|t| js::to_number(&String::from_utf8_lossy(t))).collect()
        };
        let mut k = 0;
        while k + 1 < numbers.len() {
            let from = first + numbers[k + 1];
            let to = if k + 3 < numbers.len() { Some(first + numbers[k + 3]) } else { None };
            let (a, b) = js_slice_bounds(content.len(), from, to);
            if objects.budget.take(b - a).is_err() {
                break; // each may be the whole stream again
            }
            packed.push((numbers[k], content[a..b].to_vec()));
            k += 2;
        }
        for (id, head) in packed.drain(..) {
            if objects.get(id).is_none() {
                objects.set(id, PdfObject::new(Cow::Owned(head), None));
            }
        }
    }
    objects
}

/// `text.trim()` within Latin-1.
fn js_trim(text: &[u8]) -> &[u8] {
    let start = text.iter().position(|&b| !is_ws(b)).unwrap_or(text.len());
    let end = text.iter().rposition(|&b| !is_ws(b)).map_or(start, |i| i + 1);
    &text[start..end]
}

fn refs(value: &[u8]) -> Vec<f64> {
    re_ref().captures_iter(value).map(|c| digits_value(&c[1])).collect()
}

fn first_ref(value: &[u8]) -> Option<f64> {
    re_ref().captures(value).map(|c| digits_value(&c[1]))
}

/// The value after `/Key` in a dictionary's text: a reference, an array or an inline dictionary.
fn entry<'t>(head: &'t [u8], name: &str) -> &'t [u8] {
    let needle = format!("/{name}");
    let mut from = 0;
    let at = loop {
        let Some(at) = find_from(head, needle.as_bytes(), from) else { return &[] };
        let after = at + needle.len();
        if !head.get(after).is_some_and(|b| b.is_ascii_alphabetic()) {
            break after;
        }
        from = at + 1;
    };
    let mut k = at;
    while k < head.len() && is_ws(head[k]) {
        k += 1;
    }
    let rest = &head[k..];
    if rest.starts_with(b"<<") {
        return balanced(rest, b"<<", b">>");
    }
    if rest.starts_with(b"[") {
        return balanced(rest, b"[", b"]");
    }
    // /^(\d+\s+\d+\s+R|\/[^\s/<>[\]()]+|[^\s/<>[\]]+)/
    let digits = rest.iter().take_while(|b| b.is_ascii_digit()).count();
    if digits > 0 && reference_follows(rest, digits) {
        let mut k = digits;
        while is_ws(rest[k]) {
            k += 1;
        }
        while rest[k].is_ascii_digit() {
            k += 1;
        }
        while is_ws(rest[k]) {
            k += 1;
        }
        return &rest[..=k];
    }
    if rest.first() == Some(&b'/') {
        let n = rest[1..].iter().take_while(|&&b| !is_ws(b) && !b"/<>[]()".contains(&b)).count();
        if n > 0 {
            return &rest[..1 + n];
        }
    }
    let n = rest.iter().take_while(|&&b| !is_ws(b) && !b"/<>[]".contains(&b)).count();
    &rest[..n]
}

fn balanced<'t>(text: &'t [u8], open: &[u8], close: &[u8]) -> &'t [u8] {
    &text[..balanced_len(text, open, close)]
}

fn balanced_len(text: &[u8], open: &[u8], close: &[u8]) -> usize {
    let mut depth = 0i64;
    let mut i = 0;
    while i < text.len() {
        if text[i..].starts_with(open) {
            depth += 1;
            i += open.len();
        } else if text[i..].starts_with(close) {
            depth -= 1;
            i += close.len();
            if depth == 0 {
                return i;
            }
        } else {
            i += 1;
        }
    }
    text.len()
}

/// A dictionary given inline or by reference.
fn dict<'o>(objects: &'o Objects, value: &'o [u8]) -> &'o [u8] {
    if value.starts_with(b"<<") {
        return value;
    }
    objects.head(first_ref(value))
}

/// The pages in order: down the page tree from the catalog, or every page object when there is no tree to follow.
fn pages_of(objects: &Objects) -> Fallible<Vec<f64>> {
    let catalog = objects.list.iter().find(|(_, object)| re_type_catalog().is_match(&object.head));
    let root = catalog.and_then(|(_, object)| first_ref(entry(&object.head, "Pages")));
    let mut found = Vec::new();
    let mut seen: rustc_hash::FxHashSet<u64> = Default::default();
    // Depth first, children in order, as the script's recursive walk.
    let mut stack: Vec<(f64, usize)> = Vec::new();
    if let Some(root) = root {
        stack.push((root, 0));
    }
    while let Some((id, depth)) = stack.pop() {
        if depth > PDF_DEPTH {
            continue;
        }
        if !seen.insert(key(id)) {
            continue;
        }
        let head = objects.head(Some(id));
        if re_type_pages().is_match(head) {
            for kid in refs(entry(head, "Kids")).into_iter().rev() {
                stack.push((kid, depth + 1));
            }
        } else if re_type_page().is_match(head) {
            found.push(id);
        }
    }
    if !found.is_empty() {
        return Ok(found);
    }
    let mut ids: Vec<f64> = objects.list.iter().filter(|(_, object)| re_type_page().is_match(&object.head)).map(|(id, _)| *id).collect();
    if ids.iter().any(|id| id.is_nan()) {
        return js::fallback();
    }
    ids.sort_by(|a, b| a.partial_cmp(b).unwrap());
    Ok(ids)
}

/* ------------------------------------------------------------------ *
 * Fonts
 * ------------------------------------------------------------------ */

struct Font {
    /// Code → text, from the font's ToUnicode map.
    map: Option<HashMap<u64, Vec<u16>>>,
    /// Bytes per character code: 2 for Identity-H and other two-byte CMaps.
    width: usize,
}

/// `parseInt(hex || "0", 16)` of hex digits.
fn hex_value(hex: &[u8]) -> f64 {
    let hex = if hex.is_empty() { b"0".as_slice() } else { hex };
    let mut value = 0f64;
    for &b in hex {
        match (b as char).to_digit(16) {
            Some(d) => value = value * 16.0 + d as f64,
            None => break,
        }
    }
    value
}

/// Each four hex digits a UTF-16 code unit; a shorter tail one more.
fn hex_text(hex: &[u8]) -> Vec<u16> {
    let mut out = Vec::with_capacity(hex.len() / 4 + 1);
    let mut i = 0;
    while i + 3 < hex.len() {
        out.push(char_code(hex_value(&hex[i..i + 4])));
        i += 4;
    }
    if hex.len() % 4 != 0 {
        out.push(char_code(hex_value(&hex[hex.len() - hex.len() % 4..])));
    }
    out
}

/// `String.fromCharCode(code)`: the code unit `code` modulo 2¹⁶.
fn char_code(code: f64) -> u16 {
    if !code.is_finite() {
        return 0;
    }
    let t = code.trunc() % 65536.0;
    (if t < 0.0 { t + 65536.0 } else { t }) as u16
}

fn parse_to_unicode(cmap: &[u8]) -> Fallible<(HashMap<u64, Vec<u16>>, usize)> {
    let mut map: HashMap<u64, Vec<u16>> = HashMap::default();
    let mut width = 1;
    if let Some(space) = re_codespace().captures(cmap) {
        if space[1].len() >= 4 {
            width = 2;
        }
    }
    for section in re_bfchar_section().captures_iter(cmap) {
        for m in re_bfchar().captures_iter(&section[1]) {
            if m[1].len() >= 4 {
                width = 2;
            }
            map.insert(key(hex_value(&m[1])), hex_text(&m[2]));
        }
    }
    for section in re_bfrange_section().captures_iter(cmap) {
        for m in re_bfrange().captures_iter(&section[1]) {
            if m[1].len() >= 4 {
                width = 2;
            }
            let lo = hex_value(&m[1]);
            let hi = hex_value(&m[2]).min(lo + 65535.0);
            let target = &m[3];
            if target.starts_with(b"[") {
                for (k, item) in re_hex_item().captures_iter(target).enumerate() {
                    map.insert(key(lo + k as f64), hex_text(&item[1]));
                }
            } else {
                if lo > 9_007_199_254_740_000.0 {
                    return js::fallback(); // the script's loop never ends there
                }
                let base = &target[1..target.len() - 1];
                let prefix = hex_text(&base[..base.len().saturating_sub(4)]);
                let last = hex_value(&base[base.len().saturating_sub(4)..]);
                let mut code = lo;
                while code <= hi {
                    let mut value = prefix.clone();
                    value.push(char_code(last + (code - lo)));
                    map.insert(key(code), value);
                    code += 1.0;
                }
            }
        }
    }
    Ok((map, width))
}

/// The fonts a page names, by resource name.
fn fonts_of(objects: &Objects, page: &[u8]) -> Fallible<HashMap<Vec<u8>, Font>> {
    let mut fonts: HashMap<Vec<u8>, Font> = HashMap::default();
    // Resources may be inherited from a parent Pages node.
    let mut resources = entry(page, "Resources");
    let mut parent = first_ref(entry(page, "Parent"));
    let mut hops = 0;
    while resources.is_empty() && parent.is_some() && hops < 20 {
        let head = objects.head(parent);
        resources = entry(head, "Resources");
        parent = first_ref(entry(head, "Parent"));
        hops += 1;
    }
    let font_dict = dict(objects, entry(dict(objects, resources), "Font"));
    for m in re_font().captures_iter(font_dict) {
        let head = objects.head(Some(digits_value(&m[2])));
        let to_unicode = first_ref(entry(head, "ToUnicode"));
        let stream = to_unicode.and_then(|id| objects.get(id)).and_then(|o| o.stream(&objects.budget));
        let identity = re_identity().is_match(entry(head, "Encoding")) || contains(head, b"/Type0");
        let font = match stream {
            Some(stream) if !stream.is_empty() => {
                let (map, width) = parse_to_unicode(stream)?;
                Font { map: Some(map), width: if identity { 2 } else { width } }
            }
            _ => Font { map: None, width: if identity { 2 } else { 1 } },
        };
        fonts.insert(m[1].to_vec(), font);
    }
    Ok(fonts)
}

fn decode_shown(raw: &[u16], font: Option<&Font>, out: &mut Vec<u16>) {
    if let Some(Font { map: Some(map), width }) = font {
        let step = *width;
        let mut i = 0;
        while i + step - 1 < raw.len() {
            let code = if step == 2 { ((raw[i] as u32) << 8) | raw[i + 1] as u32 } else { raw[i] as u32 };
            match map.get(&key(code as f64)) {
                Some(text) => out.extend_from_slice(text),
                None => {
                    if step == 1 {
                        out.push(raw[i]);
                    }
                }
            }
            i += step;
        }
        return;
    }
    if font.is_some_and(|f| f.width == 2) {
        return; // two-byte codes with no map: glyph ids, not text
    }
    let bytes: Vec<u8> = raw.iter().map(|&c| (c & 0xff) as u8).collect();
    let (text, _) = encoding_rs::WINDOWS_1252.decode_without_bom_handling(&bytes);
    out.extend(text.encode_utf16());
}

/* ------------------------------------------------------------------ *
 * Content streams
 * ------------------------------------------------------------------ */

enum Token<'a> {
    Str(Vec<u16>),
    Num(f64),
    Name(&'a [u8]),
    Op(&'a [u8]),
    Array(Vec<Token<'a>>),
}

fn read_literal(text: &[u8], at: usize) -> (Vec<u16>, usize) {
    let mut depth = 1;
    let mut out = Vec::new();
    let mut i = at + 1;
    while i < text.len() && depth > 0 {
        let ch = text[i];
        if ch == b'\\' {
            let next = text.get(i + 1).copied();
            let escaped = match next {
                Some(b'n') => Some(b'\n'),
                Some(b'r') => Some(b'\r'),
                Some(b't') => Some(b'\t'),
                Some(b'b') => Some(0x08),
                Some(b'f') => Some(0x0C),
                Some(c @ (b'(' | b')' | b'\\')) => Some(c),
                _ => None,
            };
            if let Some(c) = escaped {
                out.push(c as u16);
                i += 2;
            } else if next.is_some_and(|c| (b'0'..=b'7').contains(&c)) {
                let n = text[i + 1..(i + 4).min(text.len())].iter().take_while(|c| (b'0'..=b'7').contains(c)).count();
                let mut value = 0u32;
                for &c in &text[i + 1..i + 1 + n] {
                    value = value * 8 + (c - b'0') as u32;
                }
                out.push((value & 0xff) as u16);
                i += 1 + n;
            } else if next == Some(b'\r') || next == Some(b'\n') {
                i += if next == Some(b'\r') && text.get(i + 2) == Some(&b'\n') { 3 } else { 2 };
            } else {
                // `out += next`: nothing at the very end.
                if let Some(c) = next {
                    out.push(c as u16);
                }
                i += 2;
            }
            continue;
        }
        if ch == b'(' {
            depth += 1;
        } else if ch == b')' {
            depth -= 1;
            if depth == 0 {
                break;
            }
        }
        out.push(ch as u16);
        i += 1;
    }
    (out, i + 1)
}

/// `parseInt(two, 16)` then `String.fromCharCode`, for a hex string's pair of characters.
fn hex_pair(pair: &[u8]) -> u16 {
    // White space is gone already; a sign or "0x" may still lead.
    let mut s = pair;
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
        char_code(sign * value)
    } else {
        0 // fromCharCode(NaN)
    }
}

fn is_delimiter(b: u8) -> bool {
    is_ws(b) || b"/<>[]()%{}".contains(&b)
}

fn tokenize(text: &[u8]) -> Vec<Token<'_>> {
    // The arrays being filled, innermost last; the first holds the stream's tokens.
    let mut stack: Vec<Vec<Token>> = vec![Vec::new()];
    let mut i = 0;
    let n = text.len();
    while i < n {
        let ch = text[i];
        if is_ws(ch) {
            i += 1;
        } else if ch == b'%' {
            while i < n && text[i] != b'\n' && text[i] != b'\r' {
                i += 1;
            }
        } else if ch == b'(' {
            let (value, next) = read_literal(text, i);
            stack.last_mut().unwrap().push(Token::Str(value));
            i = next;
        } else if ch == b'<' && text.get(i + 1) == Some(&b'<') {
            // An inline dictionary (marked content properties): skip it whole.
            i += balanced_len(&text[i..], b"<<", b">>");
        } else if ch == b'<' {
            let end = memchr::memchr(b'>', &text[i..]).map(|e| e + i);
            let mut hex: Vec<u8> = text[i + 1..end.unwrap_or(n)].iter().copied().filter(|&b| !is_ws(b)).collect();
            if hex.len() % 2 == 1 {
                hex.push(b'0');
            }
            let value: Vec<u16> = hex.chunks(2).map(hex_pair).collect();
            stack.last_mut().unwrap().push(Token::Str(value));
            i = end.map_or(n, |e| e + 1);
        } else if ch == b'[' && stack.len() > PDF_DEPTH {
            i += balanced_len(&text[i..], b"[", b"]"); // no text is shown from so deep
        } else if ch == b'[' {
            stack.push(Vec::new());
            i += 1;
        } else if ch == b']' {
            if stack.len() > 1 {
                let array = stack.pop().unwrap();
                stack.last_mut().unwrap().push(Token::Array(array));
            }
            i += 1;
        } else if ch == b'/' {
            let window = &text[i..(i + 128).min(n)];
            let len = 1 + window[1..].iter().take_while(|&&b| !is_delimiter(b)).count();
            stack.last_mut().unwrap().push(Token::Name(&text[i + 1..i + len]));
            i += len;
        } else if ch == b'-' || ch == b'+' || ch == b'.' || ch.is_ascii_digit() {
            match number_at(&text[i..(i + 32).min(n)]) {
                Some(len) => {
                    let value = js::to_number(std::str::from_utf8(&text[i..i + len]).unwrap());
                    stack.last_mut().unwrap().push(Token::Num(value));
                    i += len;
                }
                None => i += 1,
            }
        } else {
            let window = &text[i..(i + 32).min(n)];
            let len = window.iter().take_while(|&&b| !is_delimiter(b)).count().max(1);
            let op = &text[i..i + len];
            // Inline pictures: their bytes are not tokens.
            if op == b"ID" {
                i = find_from(text, b"EI", i + 2).map_or(n, |end| end + 2);
                continue;
            }
            if stack.len() == 1 {
                stack[0].push(Token::Op(op));
            }
            i += len;
        }
    }
    // Arrays never closed are dropped, as the script's are (only the stream's own list is read).
    stack.swap_remove(0)
}

/// `/^[-+]?(\d+\.?\d*|\.\d+)/`: the length of the number at the start.
fn number_at(text: &[u8]) -> Option<usize> {
    let mut k = 0;
    if matches!(text.first(), Some(b'-' | b'+')) {
        k = 1;
    }
    let digits = text[k..].iter().take_while(|b| b.is_ascii_digit()).count();
    if digits > 0 {
        k += digits;
        if text.get(k) == Some(&b'.') {
            k += 1;
            k += text[k..].iter().take_while(|b| b.is_ascii_digit()).count();
        }
        return Some(k);
    }
    if text.get(k) == Some(&b'.') {
        let frac = text[k + 1..].iter().take_while(|b| b.is_ascii_digit()).count();
        if frac > 0 {
            return Some(k + 1 + frac);
        }
    }
    None
}

fn ends_in_space(out: &[u16]) -> bool {
    out.last().is_some_and(|&c| js::is_js_space_unit(c))
}

/// The text of one content stream, its lines broken where the text moves down.
fn content_text(content: &[u8], fonts: &HashMap<Vec<u8>, Font>) -> Vec<u16> {
    let tokens = tokenize(content);
    let mut out: Vec<u16> = Vec::new();
    let mut operands: Vec<&Token> = Vec::new();
    let mut font: Option<&Font> = None;
    let mut line_y: Option<f64> = None;
    let mut leading = 0f64;
    let mut last_gap = 0f64;
    let mut tl_y = 0f64; // the text line matrix's y, for Td and T*
    let truthy = |x: f64| x != 0.0 && !x.is_nan();
    let move_to = |y: f64, out: &mut Vec<u16>, line_y: &mut Option<f64>, last_gap: &mut f64| {
        if let Some(previous) = *line_y {
            if (y - previous).abs() > 0.5 {
                let gap = (y - previous).abs();
                // A gap well beyond the usual line spacing is a new paragraph.
                if truthy(*last_gap) && gap > *last_gap * 1.6 {
                    out.extend_from_slice(&[10, 10]);
                } else {
                    out.push(10);
                }
                if !truthy(*last_gap) || gap < *last_gap * 1.6 {
                    *last_gap = gap;
                }
            }
        }
        *line_y = Some(y);
    };
    for token in &tokens {
        let Token::Op(op) = token else {
            operands.push(token);
            continue;
        };
        // The k-th number among the operands.
        let num = |k: usize| operands.iter().filter_map(|t| if let Token::Num(v) = t { Some(*v) } else { None }).nth(k);
        match *op {
            b"BT" => tl_y = 0.0,
            b"Tf" => {
                let name = operands.iter().find_map(|t| if let Token::Name(n) = t { Some(n) } else { None });
                font = name.and_then(|n| fonts.get(*n));
            }
            b"TL" => leading = num(0).unwrap_or(leading),
            b"Td" | b"TD" => {
                if *op == b"TD" {
                    leading = -num(1).unwrap_or(0.0);
                }
                tl_y += num(1).unwrap_or(0.0);
                if num(1).is_some_and(truthy) {
                    move_to(tl_y, &mut out, &mut line_y, &mut last_gap);
                } else if num(0).unwrap_or(0.0) > 0.0 && !out.is_empty() && !ends_in_space(&out) {
                    out.push(32);
                }
            }
            b"Tm" => {
                tl_y = num(5).unwrap_or(tl_y);
                move_to(tl_y, &mut out, &mut line_y, &mut last_gap);
            }
            b"T*" => {
                tl_y -= if truthy(leading) { leading } else { 12.0 };
                move_to(tl_y, &mut out, &mut line_y, &mut last_gap);
            }
            b"Tj" => {
                for t in &operands {
                    if let Token::Str(raw) = t {
                        decode_shown(raw, font, &mut out);
                    }
                }
            }
            b"'" | b"\"" => {
                tl_y -= if truthy(leading) { leading } else { 12.0 };
                move_to(tl_y, &mut out, &mut line_y, &mut last_gap);
                for t in &operands {
                    if let Token::Str(raw) = t {
                        decode_shown(raw, font, &mut out);
                    }
                }
            }
            b"TJ" => {
                for t in &operands {
                    let Token::Array(items) = t else { continue };
                    for item in items {
                        match item {
                            Token::Str(raw) => decode_shown(raw, font, &mut out),
                            Token::Num(v) if *v < -180.0 && !ends_in_space(&out) => out.push(32),
                            _ => {}
                        }
                    }
                }
            }
            _ => {}
        }
        operands.clear();
    }
    out
}

/// The text of every page of a PDF, as far as the built-in reader can tell (UTF-16, as the script has it).
fn extract_pdf_text(bytes: &[u8]) -> Fallible<Vec<Vec<u16>>> {
    if !contains(&bytes[..bytes.len().min(1024)], b"%PDF") {
        return Err("This is not a PDF file.".into());
    }
    if re_encrypt().is_match(&bytes[bytes.len().saturating_sub(4096)..]) {
        return Err("This PDF is encrypted.".into());
    }
    let objects = read_objects(bytes);
    // Each page on its own core; the pages come back in order.
    pages_of(&objects)?
        .par_iter()
        .map(|&id| {
            let page = objects.head(Some(id));
            let fonts = fonts_of(&objects, page)?;
            let mut text: Vec<u16> = Vec::new();
            let mut first = true;
            for content in refs(entry(page, "Contents")) {
                let Some(stream) = objects.get(content).and_then(|o| o.stream(&objects.budget)) else { continue };
                if stream.is_empty() {
                    continue;
                }
                // Pages may all show the same stream.
                objects.budget.take(stream.len())?;
                if !first {
                    text.push(10);
                }
                first = false;
                text.extend(content_text(stream, &fonts));
            }
            Ok(text)
        })
        .collect::<Fallible<_>>()
        .and_then(|pages| objects.budget.take(0).map(|()| pages))
}

/* ------------------------------------------------------------------ *
 * Text to paragraphs and lists
 * ------------------------------------------------------------------ */

/// Bullets fonts draw from their private-use area read as a plain bullet; white space runs one space; trimmed.
fn tidy_line(line: &str) -> String {
    let mut out = String::with_capacity(line.len());
    let mut space = false;
    for c in line.chars() {
        let c = if ('\u{E000}'..='\u{F8FF}').contains(&c) { '\u{2022}' } else { c };
        if js::is_js_space(c) {
            space = true;
            continue;
        }
        if space && !out.is_empty() {
            out.push(' ');
        }
        space = false;
        out.push(c);
    }
    out
}

/// The length of a leading bullet and its space (`BULLET`), if the line starts with one.
fn bullet_len(text: &str) -> Option<usize> {
    let first = text.chars().next()?;
    let after = first.len_utf8();
    let spaces = text[after..].chars().take_while(|&c| js::is_js_space(c)).map(char::len_utf8).sum::<usize>();
    let rest_starts = text[after + spaces..].chars().next().is_some_and(|c| !js::is_js_space(c));
    match first {
        '\u{2022}' | '\u{25AA}' | '\u{25E6}' | '\u{25CF}' | '\u{2023}' | '\u{2043}' | '\u{B7}' if rest_starts => Some(after + spaces),
        '*' | '\u{2013}' | '-' if spaces > 0 && rest_starts => Some(after + spaces),
        _ => None,
    }
}

/// The length of a leading "12." or "a)" and its space (`NUMBERED`), if the line starts with one.
fn numbered_len(text: &str) -> Option<usize> {
    let b = text.as_bytes();
    let digits = b.iter().take_while(|c| c.is_ascii_digit()).count();
    let lead = if (1..=3).contains(&digits) {
        digits
    } else if digits == 0 && b.first().is_some_and(u8::is_ascii_alphabetic) {
        1
    } else {
        return None;
    };
    if !matches!(b.get(lead), Some(b'.' | b')')) {
        return None;
    }
    let spaces = text[lead + 1..].chars().take_while(|&c| js::is_js_space(c)).map(char::len_utf8).sum::<usize>();
    (spaces > 0).then_some(lead + 1 + spaces)
}

/// `pageParagraphs`: paragraphs rebuilt from a page's lines.
pub fn page_paragraphs(text: &str) -> Vec<String> {
    let normal = text.replace("\r\n", "\n").replace('\r', "\n");
    let lines: Vec<String> = normal.split('\n').map(tidy_line).collect();
    let mut lengths: Vec<usize> = lines.iter().filter(|l| !l.is_empty()).map(|l| js::utf16_len(l)).collect();
    lengths.sort_unstable();
    let usual = lengths.get((lengths.len() as f64 * 0.9).floor() as usize).copied().unwrap_or(0) as f64;
    let mut out = Vec::new();
    let mut current = String::new();
    let starts_item = |line: &str| bullet_len(line).is_some() || numbered_len(line).is_some();
    for (i, line) in lines.iter().enumerate() {
        if line.is_empty() {
            if !current.is_empty() {
                out.push(std::mem::take(&mut current));
            }
            continue;
        }
        if starts_item(line) && !current.is_empty() {
            out.push(std::mem::take(&mut current));
        }
        // A word split at the end of a line comes back together.
        if current.is_empty() {
            current = line.clone();
        } else {
            let b = current.as_bytes();
            if b.len() >= 2 && b[b.len() - 1] == b'-' && b[b.len() - 2].is_ascii_alphabetic() {
                current.pop();
                current.push_str(line);
            } else {
                current.push(' ');
                current.push_str(line);
            }
        }
        let next = lines.get(i + 1).map_or("", String::as_str);
        // Short lines all round (a list, a poem, a form) are each their own.
        let short = usual < 15.0 || (js::utf16_len(line) as f64) < usual * 0.7;
        if (short || (!next.is_empty() && starts_item(next))) && !current.is_empty() {
            out.push(std::mem::take(&mut current));
        }
    }
    if !current.is_empty() {
        out.push(current);
    }
    out
}

/// `pdfTextToDoc`: paragraphs, and list items where a line starts with a bullet or a number; a divider between pages.
pub fn pdf_text_blocks(pages: &[String]) -> Vec<Block> {
    let mut blocks: Vec<Block> = Vec::new();
    let mut open: Option<usize> = None;
    for page in pages {
        let paras = page_paragraphs(page);
        if paras.is_empty() {
            continue;
        }
        if !blocks.is_empty() {
            blocks.push(Block::Divider);
            open = None;
        }
        for text in paras {
            let (style, cut) = match (bullet_len(&text), numbered_len(&text)) {
                (Some(cut), _) => ("bullet", cut),
                (None, Some(cut)) => ("ordered", cut),
                _ => {
                    open = None;
                    blocks.push(Block::Paragraph { html: crate::encode::escape_html(&text) });
                    continue;
                }
            };
            let at = match open {
                Some(at) if matches!(&blocks[at], Block::List { style: s, .. } if *s == style) => at,
                _ => {
                    blocks.push(Block::List { style, items: Vec::new() });
                    blocks.len() - 1
                }
            };
            open = Some(at);
            if let Block::List { items, .. } = &mut blocks[at] {
                items.push((crate::encode::escape_html(&text[cut..]), 0.0));
            }
        }
    }
    blocks
}

/* ------------------------------------------------------------------ *
 * Layout: pdftotext -bbox-layout (headings by size, flow across pages)
 * ------------------------------------------------------------------ */

struct LayoutLine {
    text: String,
    /// The tallest word's height: the type's size, near enough.
    size: f64,
    top: f64,
}

struct LayoutBlock {
    lines: Vec<LayoutLine>,
}

struct LayoutPage {
    height: f64,
    blocks: Vec<LayoutBlock>,
}

fn number(attr: Option<&str>) -> f64 {
    attr.and_then(|v| v.parse::<f64>().ok()).unwrap_or(0.0)
}

fn collect<'d, 'a>(element: crate::xml::Element<'d, 'a>, name: &str, out: &mut Vec<crate::xml::Element<'d, 'a>>) {
    for child in element.children() {
        if child.name() == name {
            out.push(child);
        } else {
            collect(child, name, out);
        }
    }
}

fn layout_pages(xhtml: &str) -> Option<Vec<LayoutPage>> {
    let doc = crate::xml::parse(xhtml).ok()?;
    let mut pages = Vec::new();
    collect(doc.root(), "page", &mut pages);
    if pages.is_empty() {
        return None;
    }
    Some(
        pages
            .into_iter()
            .map(|page| {
                let mut blocks = Vec::new();
                collect(page, "block", &mut blocks);
                LayoutPage {
                    height: number(page.attr("height")),
                    blocks: blocks
                        .into_iter()
                        .map(|block| LayoutBlock {
                            lines: block
                                .children_named("line")
                                .map(|line| {
                                    let words: Vec<_> = line.children_named("word").collect();
                                    let text = words.iter().map(|w| tidy_line(w.text())).filter(|w| !w.is_empty()).collect::<Vec<_>>().join(" ");
                                    let size = words.iter().map(|w| number(w.attr("yMax")) - number(w.attr("yMin"))).fold(0.0, f64::max);
                                    LayoutLine { text, size, top: number(line.attr("yMin")) }
                                })
                                .filter(|line| !line.text.is_empty())
                                .collect(),
                        })
                        .filter(|block| !block.lines.is_empty())
                        .collect(),
                }
            })
            .collect(),
    )
}

/// A line as it repeats from page to page: page numbers and dates are the same line.
fn line_key(text: &str) -> String {
    text.chars().map(|c| if c.is_ascii_digit() { '#' } else { c.to_ascii_lowercase() }).collect()
}

fn ends_sentence(text: &str) -> bool {
    text.trim_end().ends_with(['.', '!', '?', ':', ';', '"', '\u{201D}', ')'])
}

fn join_lines(current: &mut String, line: &str) {
    if current.is_empty() {
        current.push_str(line);
        return;
    }
    let b = current.as_bytes();
    if b.len() >= 2 && b[b.len() - 1] == b'-' && b[b.len() - 2].is_ascii_alphabetic() {
        current.pop();
    } else {
        current.push(' ');
    }
    current.push_str(line);
}

/// `pdftotext -bbox-layout`'s XHTML as blocks: headings where the type is
/// larger than the body's (levels by size), paragraphs joined across
/// lines and across page breaks, lists where lines start with a bullet or
/// a number, and the running heads and page numbers every page repeats
/// left out. None when it carries no text.
pub fn layout_blocks(xhtml: &str) -> Option<Vec<Block>> {
    let pages = layout_pages(xhtml)?;
    // The body's size: the size most of the words are set in.
    let mut weighted: Vec<(f64, usize)> = pages.iter().flat_map(|p| p.blocks.iter()).flat_map(|b| b.lines.iter()).map(|l| ((l.size * 2.0).round() / 2.0, l.text.len())).collect();
    if weighted.is_empty() {
        return None;
    }
    weighted.sort_by(|a, b| a.0.total_cmp(&b.0));
    let mut tally: Vec<(f64, usize)> = Vec::new();
    for (size, count) in weighted {
        match tally.last_mut() {
            Some((last, total)) if (*last - size).abs() < 0.01 => *total += count,
            _ => tally.push((size, count)),
        }
    }
    let body = tally.iter().max_by_key(|(_, count)| *count).map(|(size, _)| *size).unwrap_or(0.0);

    // Running heads and feet: a line at the top or the bottom of most pages.
    let mut repeated: HashMap<String, usize> = HashMap::default();
    if pages.len() >= 2 {
        for page in &pages {
            let mut seen: Vec<String> = Vec::new();
            for line in page.blocks.iter().flat_map(|b| b.lines.iter()) {
                let edge = page.height > 0.0 && (line.top < page.height * 0.1 || line.top > page.height * 0.88);
                let key = line_key(&line.text);
                if edge && !seen.contains(&key) {
                    *repeated.entry(key.clone()).or_default() += 1;
                    seen.push(key);
                }
            }
        }
    }
    let threshold = (pages.len() as f64 * 0.6).ceil().max(2.0) as usize;
    let running = |line: &LayoutLine, page: &LayoutPage| {
        let edge = page.height > 0.0 && (line.top < page.height * 0.1 || line.top > page.height * 0.88);
        edge && repeated.get(&line_key(&line.text)).copied().unwrap_or(0) >= threshold
    };

    // Heading sizes, largest first: their level.
    let mut sizes: Vec<f64> = Vec::new();
    for page in &pages {
        for block in &page.blocks {
            let size = block.lines.iter().map(|l| l.size).fold(0.0, f64::max);
            let chars: usize = block.lines.iter().map(|l| l.text.len()).sum();
            if block.lines.len() <= 3 && chars <= 160 && size >= body * 1.15 && !sizes.iter().any(|s| (s - size).abs() < 0.75) {
                sizes.push(size);
            }
        }
    }
    sizes.sort_by(|a, b| b.total_cmp(a));
    let level_of = |size: f64| -> Option<u8> {
        if size < body * 1.15 {
            return None;
        }
        let rank = sizes.iter().position(|s| (s - size).abs() < 0.75)?;
        Some((rank + 1).min(3) as u8)
    };

    let mut blocks: Vec<Block> = Vec::new();
    // The paragraph being written may go on over a page break.
    let mut open_paragraph = false;
    let mut open_list: Option<usize> = None;
    for (index, page) in pages.iter().enumerate() {
        let mut first_on_page = true;
        for block in &page.blocks {
            let lines: Vec<&LayoutLine> = block.lines.iter().filter(|line| !running(line, page)).collect();
            if lines.is_empty() {
                continue;
            }
            let size = lines.iter().map(|l| l.size).fold(0.0, f64::max);
            let chars: usize = lines.iter().map(|l| l.text.len()).sum();
            if let Some(level) = level_of(size).filter(|_| lines.len() <= 3 && chars <= 160) {
                let text = lines.iter().map(|l| l.text.as_str()).collect::<Vec<_>>().join(" ");
                blocks.push(Block::Heading { html: crate::encode::escape_html(&text), level });
                open_paragraph = false;
                open_list = None;
                first_on_page = false;
                continue;
            }
            // Lines into paragraphs and list items: an item starts at a bullet or a number.
            let mut pieces: Vec<(Option<&'static str>, String)> = Vec::new();
            for line in lines {
                let item = bullet_len(&line.text).map(|cut| ("bullet", cut)).or_else(|| numbered_len(&line.text).map(|cut| ("ordered", cut)));
                match item {
                    Some((style, cut)) => pieces.push((Some(style), line.text[cut..].to_string())),
                    None => match pieces.last_mut() {
                        Some((_, text)) => join_lines(text, &line.text),
                        None => pieces.push((None, line.text.clone())),
                    },
                }
            }
            for (at, (style, text)) in pieces.into_iter().enumerate() {
                match style {
                    Some(style) => {
                        let list = match open_list {
                            Some(list) if matches!(&blocks[list], Block::List { style: s, .. } if *s == style) && list + 1 == blocks.len() => list,
                            _ => {
                                blocks.push(Block::List { style, items: Vec::new() });
                                blocks.len() - 1
                            }
                        };
                        if let Block::List { items, .. } = &mut blocks[list] {
                            items.push((crate::encode::escape_html(&text), 0.0));
                        }
                        open_list = Some(list);
                        open_paragraph = false;
                    }
                    None => {
                        // Carried over from the page before: it did not end a sentence and this goes on in lower case.
                        let continues = first_on_page && at == 0 && index > 0 && open_paragraph && text.chars().next().is_some_and(|c| c.is_lowercase());
                        if continues {
                            if let Some(Block::Paragraph { html }) = blocks.last_mut() {
                                let mut joined = html.clone();
                                join_lines(&mut joined, &crate::encode::escape_html(&text));
                                *html = joined;
                            }
                        } else {
                            blocks.push(Block::Paragraph { html: crate::encode::escape_html(&text) });
                        }
                        open_paragraph = !ends_sentence(&text);
                        open_list = None;
                    }
                }
            }
            first_on_page = false;
        }
    }
    (!blocks.is_empty()).then_some(blocks)
}

/// `readPdf`: a PDF's own text as blocks; fails when there is none.
pub fn read_pdf(bytes: &[u8], name: &str) -> Fallible<Out> {
    let pages = extract_pdf_text(bytes)?;
    let pages: Vec<String> = pages.iter().map(|units| js::from_units(units)).collect::<Fallible<_>>()?;
    if !pages.iter().any(|page| !js::trim(page).is_empty()) {
        return Err(format!(
            "No text could be read from {name}. It may be scanned pictures, or use fonts this reader does not know; installing pdftotext (poppler-utils) helps."
        ));
    }
    Ok(Out { blocks: pdf_text_blocks(&pages), notes: Vec::new(), threads: Vec::new() })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn s(units: &[u16]) -> String {
        String::from_utf16(units).unwrap()
    }

    /// A PDF of one page, `streams` its contents (deflated).
    fn pdf(contents: &[&[u8]], refs: &str) -> Vec<u8> {
        let mut out = format!("%PDF-1.4\n1 0 obj <</Type /Catalog /Pages 2 0 R>> endobj\n2 0 obj <</Type /Pages /Kids [3 0 R]>> endobj\n3 0 obj <</Type /Page /Contents [{refs}]>> endobj\n").into_bytes();
        for (i, content) in contents.iter().enumerate() {
            let mut packer = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::new(6));
            std::io::Write::write_all(&mut packer, content).unwrap();
            let packed = packer.finish().unwrap();
            out.extend(format!("{} 0 obj <</Filter /FlateDecode /Length {}>> stream\n", i + 4, packed.len()).as_bytes());
            out.extend(packed);
            out.extend(b"\nendstream endobj\n");
        }
        out
    }

    #[test]
    fn arrays_nested_past_the_limit_are_skipped() {
        let deep = format!("BT 1 0 0 1 0 700 Tm (before) Tj [{}(lost){}] TJ 0 -40 Td (after) Tj ET", "[".repeat(200_000), "]".repeat(200_000));
        let read = std::thread::Builder::new().stack_size(256 << 10).spawn(move || extract_pdf_text(&pdf(&[deep.as_bytes()], "4 0 R")).unwrap()).unwrap().join().unwrap();
        assert_eq!(String::from_utf16(&read[0]).unwrap(), "before\nafter");
    }

    #[test]
    fn a_pdf_that_unpacks_to_too_much_says_so() {
        let zeros = vec![b' '; 4 << 20];
        let once = extract_pdf_text(&pdf(&[&zeros, b"BT (words) Tj ET"], "4 0 R 5 0 R")).unwrap();
        assert_eq!(String::from_utf16_lossy(&once[0]).trim(), "words");
        assert_eq!(extract_pdf_text(&pdf(&[&zeros], &"4 0 R ".repeat(100))).unwrap_err(), crate::budget::too_big());
    }

    #[test]
    fn lengths_and_references_as_the_script_reads_them() {
        assert_eq!(stream_length(b"<< /Length 12 >>"), Some(12.0));
        assert_eq!(stream_length(b"<< /Length 12 0 R >>"), Some(1.0));
        assert_eq!(stream_length(b"<< /Length 5 0 R /Length 9 >>"), Some(9.0));
        assert_eq!(refs(b"[1 0 R 22 0 R] 3 4"), vec![1.0, 22.0]);
        assert_eq!(entry(b"/Pages 2 0 R", "Pages"), b"2 0 R");
        assert_eq!(entry(b"/PagesX 1 /Pages [3 0 R]", "Pages"), b"[3 0 R]");
        assert_eq!(entry(b"/Font << /F1 << /X 1 >> >> /Y", "Font"), b"<< /F1 << /X 1 >> >>");
        assert_eq!(entry(b"/Encoding /Identity-H/X", "Encoding"), b"/Identity-H");
        assert_eq!(entry(b"/Length 42>>", "Length"), b"42");
        assert_eq!(entry(b"nothing", "Pages"), b"");
    }

    #[test]
    fn to_unicode_maps() {
        let (map, width) = parse_to_unicode(b"begincodespacerange <0000> <FFFF> endcodespacerange beginbfchar <0003> <0020> <0024> <D83DDE00> endbfchar beginbfrange <0041> <0043> <0061> <0050> <0051> [<0078> <0079>] endbfrange").unwrap();
        assert_eq!(width, 2);
        assert_eq!(s(&map[&key(3.0)]), " ");
        assert_eq!(s(&map[&key(0x24 as f64)]), "😀");
        assert_eq!(s(&map[&key(0x42 as f64)]), "b");
        assert_eq!(s(&map[&key(0x51 as f64)]), "y");
    }

    #[test]
    fn content_streams() {
        let fonts = HashMap::default();
        let text = content_text(b"BT /F1 12 Tf 72 700 Td (Hello) Tj 0 -14 Td [(Wor) -50 (ld) -300 (again)] TJ T* (\\101\\(x\\)) ' 0 -40 Td <48 69> Tj ET", &fonts);
        assert_eq!(s(&text), "Hello\nWorld again\n\nA(x)\n\nHi");
        let tokens = tokenize(b"<</MCID 0>> BDC /Name 1.5 -.5 +3 ID xx EI [1 [2]] ]");
        assert_eq!(tokens.len(), 6);
    }

    #[test]
    fn paragraphs_and_lists() {
        assert_eq!(page_paragraphs("Short\nlines\n\nhere"), vec!["Short", "lines", "here"]);
        let long = "x".repeat(40);
        let page = format!("{long} hyphen-\n{long} joined\n{long}\nend.\n• bullet\n2. second");
        assert_eq!(page_paragraphs(&page), vec![format!("{long} hyphen{long} joined {long} end."), "• bullet".into(), "2. second".into()]);
        let blocks = pdf_text_blocks(&["a\n\u{F0B7} one\n- two\n12) three".into(), "".into(), "<b>".into()]);
        assert_eq!(
            blocks,
            vec![
                Block::Paragraph { html: "a".into() },
                Block::List { style: "bullet", items: vec![("one".into(), 0.0), ("two".into(), 0.0)] },
                Block::List { style: "ordered", items: vec![("three".into(), 0.0)] },
                Block::Divider,
                Block::Paragraph { html: "&lt;b&gt;".into() },
            ]
        );
        assert_eq!(numbered_len("1234. x"), None);
        assert_eq!(numbered_len("ab. x"), None);
        assert_eq!(bullet_len("-x"), None);
        assert_eq!(bullet_len("•x"), Some(3));
    }

    #[test]
    fn not_pdfs_and_locked_ones() {
        assert_eq!(read_pdf(b"hello", "x.pdf").unwrap_err(), "This is not a PDF file.");
        assert_eq!(read_pdf(b"%PDF-1.4\ntrailer << /Encrypt 5 0 R >>", "x.pdf").unwrap_err(), "This PDF is encrypted.");
        assert!(read_pdf(b"%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj", "x.pdf").unwrap_err().starts_with("No text could be read from x.pdf."));
    }
}

#[cfg(test)]
mod layout_tests {
    use super::*;

    fn word(x: f64, y: f64, size: f64, text: &str) -> String {
        format!(r#"<word xMin="{x}" yMin="{y}" xMax="{}" yMax="{}">{text}</word>"#, x + 30.0, y + size)
    }
    fn line(y: f64, size: f64, text: &str) -> String {
        let words: String = text.split(' ').enumerate().map(|(i, w)| word(50.0 + i as f64 * 35.0, y, size, w)).collect();
        format!(r#"<line xMin="50" yMin="{y}" xMax="400" yMax="{}">{words}</line>"#, y + size)
    }
    fn block(lines: &[(f64, f64, &str)]) -> String {
        format!("<block>{}</block>", lines.iter().map(|(y, size, text)| line(*y, *size, text)).collect::<String>())
    }
    fn page(blocks: &[String]) -> String {
        format!(r#"<page width="420" height="600"><flow>{}</flow></page>"#, blocks.concat())
    }

    #[test]
    fn headings_by_size_lists_running_heads_and_flow_over_pages() {
        let one = page(&[
            block(&[(15.0, 10.0, "Running head")]),
            block(&[(60.0, 30.0, "Architecture overview")]),
            block(&[(100.0, 15.0, "The ingest path writes to a log, and the"), (115.0, 15.0, "query path reads from views.")]),
            block(&[(150.0, 20.0, "Components")]),
            block(&[(180.0, 15.0, "\u{2022} Gateway accepts requests"), (195.0, 15.0, "\u{2022} Workers process"), (210.0, 15.0, "jobs")]),
            block(&[(240.0, 15.0, "This paragraph goes on over the page break and so it does not")]),
            block(&[(560.0, 10.0, "1")]),
        ]);
        let two = page(&[
            block(&[(15.0, 10.0, "Running head")]),
            block(&[(60.0, 15.0, "end on this page. Then it stops.")]),
            block(&[(90.0, 20.0, "Decisions")]),
            block(&[(120.0, 15.0, "1. Use Postgres"), (135.0, 15.0, "2. Keep a log")]),
            block(&[(560.0, 10.0, "2")]),
        ]);
        let xhtml = format!("<html><body><doc>{one}{two}</doc></body></html>");
        let blocks = layout_blocks(&xhtml).unwrap();
        let h = |html: &str, level: u8| Block::Heading { html: html.into(), level };
        let p = |html: &str| Block::Paragraph { html: html.into() };
        assert_eq!(
            blocks,
            vec![
                h("Architecture overview", 1),
                p("The ingest path writes to a log, and the query path reads from views."),
                h("Components", 2),
                Block::List { style: "bullet", items: vec![("Gateway accepts requests".into(), 0.0), ("Workers process jobs".into(), 0.0)] },
                p("This paragraph goes on over the page break and so it does not end on this page. Then it stops."),
                h("Decisions", 2),
                Block::List { style: "ordered", items: vec![("Use Postgres".into(), 0.0), ("Keep a log".into(), 0.0)] },
            ]
        );
    }

    #[test]
    fn a_page_without_words_is_none_and_hyphens_join() {
        assert!(layout_blocks(r#"<doc><page width="1" height="1"></page></doc>"#).is_none());
        assert!(layout_blocks("not xml <").is_none());
        let xhtml = format!("<doc>{}</doc>", page(&[block(&[(100.0, 12.0, "an archi-"), (112.0, 12.0, "tecture & more")])]));
        assert_eq!(layout_blocks(&xhtml).unwrap(), vec![Block::Paragraph { html: "an architecture &amp; more".into() }]);
    }

    /// `NOTER_PDF_LAYOUT=file.xhtml cargo test layout_of_a_file -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn layout_of_a_file() {
        let text = std::fs::read_to_string(std::env::var("NOTER_PDF_LAYOUT").unwrap()).unwrap();
        for block in layout_blocks(&text).unwrap() {
            println!("{block:?}");
        }
    }
}

#[cfg(test)]
mod timing {
    use super::*;

    /// `cargo test --release timing -- --ignored --nocapture`, with the bench inputs made.
    #[test]
    #[ignore]
    fn a_big_pdf() {
        let path = format!("{}/.cache/noter/bench-formats/big.pdf", std::env::var("HOME").unwrap());
        let Ok(bytes) = std::fs::read(path) else { return };
        let t = std::time::Instant::now();
        let objects = read_objects(&bytes);
        eprintln!("pdf objects {:?} ({})", t.elapsed(), objects.list.len());
        let t = std::time::Instant::now();
        let pages = pages_of(&objects).unwrap();
        let mut fonts_time = std::time::Duration::ZERO;
        let mut content_time = std::time::Duration::ZERO;
        for id in &pages {
            let page = objects.head(Some(*id));
            let t1 = std::time::Instant::now();
            let fonts = fonts_of(&objects, page).unwrap();
            fonts_time += t1.elapsed();
            let t2 = std::time::Instant::now();
            for content in refs(entry(page, "Contents")) {
                if let Some(stream) = objects.get(content).and_then(|o| o.stream(&objects.budget)) {
                    content_text(stream, &fonts);
                }
            }
            content_time += t2.elapsed();
        }
        eprintln!("pdf pages {:?} ({} pages; fonts {:?}, content {:?})", t.elapsed(), pages.len(), fonts_time, content_time);
        let t = std::time::Instant::now();
        let out = read_pdf(&bytes, "big.pdf").unwrap();
        let json = out.json();
        eprintln!("pdf whole {:?} ({} bytes)", t.elapsed(), json.len());
    }
}
