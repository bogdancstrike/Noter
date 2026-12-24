//! `parseFrontMatter`, `unquote` and `propertiesOf` (src/shared/markdown.ts,
//! src/shared/properties.ts): YAML front matter as page properties.

use super::js::{is_lt, is_ws, number_json, number_to_string, trim, trim_start};
use super::json::V;
use rustc_hash::FxHashSet;

/// A front matter value before it is typed.
#[derive(Debug, Clone, PartialEq)]
pub enum Raw {
    Null,
    Bool(bool),
    Num(f64),
    Str(String),
    List(Vec<String>),
}

pub struct Entry {
    pub key: String,
    pub value: Raw,
    pub quoted: bool,
}

/// The text with BOM and CR line ends gone, and the front matter split off.
pub fn parse_front_matter(source: &str) -> (Vec<Entry>, String) {
    let source = source.strip_prefix('\u{FEFF}').unwrap_or(source);
    let text = if source.contains('\r') { source.replace("\r\n", "\n").replace('\r', "\n") } else { source.to_owned() };
    let Some((inner, end)) = front_matter_span(&text) else { return (Vec::new(), text) };
    let lines: Vec<&str> = inner.split('\n').collect();
    let mut data = Vec::new();
    let mut i = 0;
    while i < lines.len() {
        let line = lines[i];
        if trim(line).is_empty() || trim_start(line).starts_with('#') || line.starts_with(is_ws) {
            i += 1;
            continue;
        }
        let Some((key_raw, raw)) = pair(line) else {
            i += 1;
            continue;
        };
        // A key is text whatever it looks like (`2024:`, `true:`).
        let key = match unquote(trim(key_raw)) {
            (Raw::Str(key), true) => key,
            _ => trim(key_raw).to_owned(),
        };
        let raw = trim(raw.unwrap_or(""));
        if matches!(raw, "" | "|" | ">" | "|-" | ">-") {
            let mut items: Vec<String> = Vec::new();
            let mut block: Vec<&str> = Vec::new();
            while i + 1 < lines.len() && (lines[i + 1].starts_with(is_ws) || trim(lines[i + 1]).is_empty()) {
                i += 1;
                let inner = trim(lines[i]);
                if inner.is_empty() {
                    continue;
                }
                if raw.is_empty() && inner.starts_with("- ") {
                    items.push(raw_string(unquote(trim(&inner[2..])).0));
                } else if raw.is_empty() && inner == "-" {
                    items.push(String::new());
                } else {
                    block.push(inner);
                }
            }
            if !items.is_empty() {
                data.push(Entry { key, value: Raw::List(items.into_iter().filter(|s| !s.is_empty()).collect()), quoted: false });
            } else if !block.is_empty() {
                data.push(Entry { key, value: Raw::Str(block.join(if raw.starts_with('>') { " " } else { "\n" })), quoted: true });
            } else {
                data.push(Entry { key, value: Raw::Null, quoted: false });
            }
            i += 1;
            continue;
        }
        if raw.starts_with('[') && raw.ends_with(']') && raw.len() >= 2 {
            let inner = trim(&raw[1..raw.len() - 1]);
            let mut items = Vec::new();
            if !inner.is_empty() {
                for item in split_flow(inner) {
                    items.push(raw_string(unquote(trim(&item)).0));
                }
            }
            data.push(Entry { key, value: Raw::List(items.into_iter().filter(|s| !s.is_empty()).collect()), quoted: false });
            i += 1;
            continue;
        }
        let (value, quoted) = unquote(&strip_comment(raw));
        data.push(Entry { key, value, quoted });
        i += 1;
    }
    (data, text[end..].to_owned())
}

/// `/^---[ \t]*\n([\s\S]*?)\n(?:---|\.\.\.)[ \t]*(?:\n|$)/`: the inside and where the match ends.
fn front_matter_span(text: &str) -> Option<(&str, usize)> {
    let rest = text.strip_prefix("---")?;
    let head = rest.len() - rest.trim_start_matches([' ', '\t']).len();
    let rest = &rest[head..];
    rest.strip_prefix('\n')?;
    let start = 3 + head + 1;
    let mut from = start;
    while let Some(at) = text[from..].find('\n').map(|p| p + from) {
        let after = &text[at + 1..];
        if after.starts_with("---") || after.starts_with("...") {
            let tail = &after[3..];
            let pad = tail.len() - tail.trim_start_matches([' ', '\t']).len();
            let tail = &tail[pad..];
            if tail.is_empty() || tail.starts_with('\n') {
                let end = at + 1 + 3 + pad + usize::from(tail.starts_with('\n'));
                return Some((&text[start..at], end));
            }
        }
        from = at + 1;
    }
    None
}

/// `/^("(?:[^"\\]|\\.)*"|'[^']*'|[^:]+?)\s*:(?:\s+(.*))?$/` on one line: the key as written and the value.
fn pair(line: &str) -> Option<(&str, Option<&str>)> {
    // What follows the key: `\s*:(?:\s+(.*))?$`.
    let rest_at = |pos: usize| -> Option<Option<&str>> {
        let after = &line[pos..];
        let spaces = after.len() - after.trim_start_matches(is_ws).len();
        let after = after[spaces..].strip_prefix(':')?;
        if after.is_empty() {
            return Some(None);
        }
        if !after.starts_with(is_ws) {
            return None;
        }
        let tail = after.trim_start_matches(is_ws);
        if tail.chars().any(is_lt) {
            return None;
        }
        Some(Some(tail))
    };
    let b = line.as_bytes();
    if b[0] == b'"' {
        let mut k = 1;
        let mut closed = None;
        while k < b.len() {
            match b[k] {
                b'"' => {
                    closed = Some(k);
                    break;
                }
                b'\\' => match line[k + 1..].chars().next() {
                    Some(c) if !is_lt(c) => k += 1 + c.len_utf8(),
                    _ => break,
                },
                _ => k += 1,
            }
        }
        if let Some(close) = closed {
            if let Some(value) = rest_at(close + 1) {
                return Some((&line[..close + 1], value));
            }
        }
    }
    if b[0] == b'\'' {
        if let Some(close) = line[1..].find('\'').map(|p| p + 1) {
            if let Some(value) = rest_at(close + 1) {
                return Some((&line[..close + 1], value));
            }
        }
    }
    let colon = line.find(':')?;
    if colon == 0 {
        return None;
    }
    let value = rest_at(colon)?;
    Some((&line[..colon], value))
}

/// How long the quoted text is that `raw` starts with, when nothing or a comment follows it.
fn quoted_len(raw: &str) -> Option<usize> {
    let quote = raw.chars().next().filter(|c| matches!(c, '"' | '\''))?;
    let mut chars = raw.char_indices().skip(1).peekable();
    while let Some((at, c)) = chars.next() {
        if quote == '"' && c == '\\' {
            chars.next();
        } else if c == quote {
            if quote == '\'' && chars.peek().is_some_and(|(_, c)| *c == '\'') {
                chars.next();
                continue;
            }
            let rest = &raw[at + 1..];
            let after = trim_start(rest);
            return (rest.is_empty() || (after.len() < rest.len() && after.starts_with('#'))).then_some(at + 1);
        }
    }
    None
}

/// A value without the `# comment` after it; a `#` between quotes is part of the value.
fn strip_comment(raw: &str) -> String {
    if let Some(len) = quoted_len(raw) {
        return raw[..len].to_owned();
    }
    let chars: Vec<(usize, char)> = raw.char_indices().collect();
    let mut k = 0;
    while k < chars.len() {
        if !is_ws(chars[k].1) {
            k += 1;
            continue;
        }
        let run_start = chars[k].0;
        while k < chars.len() && is_ws(chars[k].1) {
            k += 1;
        }
        if k < chars.len() && chars[k].1 == '#' && !raw[chars[k].0 + 1..].chars().any(is_lt) {
            return raw[..run_start].to_owned();
        }
    }
    raw.to_owned()
}

fn split_flow(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut current = String::new();
    let mut quote: Option<char> = None;
    for c in text.chars() {
        if let Some(q) = quote {
            current.push(c);
            if c == q {
                quote = None;
            }
        } else if c == '"' || c == '\'' {
            quote = Some(c);
            current.push(c);
        } else if c == ',' {
            out.push(std::mem::take(&mut current));
        } else {
            current.push(c);
        }
    }
    out.push(current);
    out
}

/// `String(value ?? "")`.
fn raw_string(value: Raw) -> String {
    match value {
        Raw::Null => String::new(),
        Raw::Bool(b) => b.to_string(),
        Raw::Num(x) => number_to_string(x),
        Raw::Str(s) => s,
        Raw::List(items) => items.join(","),
    }
}

/// `JSON.parse` of a string literal; None where it throws. Half a surrogate pair is U+FFFD.
fn json_string(raw: &str) -> Option<String> {
    let b = raw.as_bytes();
    let unit_at = |k: usize| raw.get(k..k + 4).filter(|digits| digits.bytes().all(|d| d.is_ascii_hexdigit())).and_then(|digits| u16::from_str_radix(digits, 16).ok());
    let mut out = String::new();
    let mut k = 1;
    while k + 1 < b.len() {
        match b[k] {
            b'"' | 0..=0x1f => return None,
            b'\\' => {
                let escaped = b[k + 1];
                k += 2;
                match escaped {
                    b'"' | b'\\' | b'/' => out.push(escaped as char),
                    b'b' => out.push('\u{8}'),
                    b'f' => out.push('\u{c}'),
                    b'n' => out.push('\n'),
                    b'r' => out.push('\r'),
                    b't' => out.push('\t'),
                    b'u' => {
                        let first = unit_at(k)?;
                        k += 4;
                        let second = if raw[k..].starts_with("\\u") { unit_at(k + 2) } else { None };
                        let decoded = char::decode_utf16([first].into_iter().chain(second)).next();
                        let c = decoded.and_then(Result::ok).unwrap_or('\u{FFFD}');
                        k += if c.len_utf16() == 2 { 6 } else { 0 };
                        out.push(c);
                    }
                    _ => return None,
                }
            }
            _ => {
                let c = raw[k..].chars().next()?;
                out.push(c);
                k += c.len_utf8();
            }
        }
    }
    // A backslash before the last quote leaves the string open.
    (k + 1 == b.len()).then_some(out)
}

fn is_number(raw: &str) -> bool {
    // /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/
    let b = raw.as_bytes();
    let mut k = 0;
    if k < b.len() && (b[k] == b'-' || b[k] == b'+') {
        k += 1;
    }
    let digits = |k: &mut usize| {
        let s = *k;
        while *k < b.len() && b[*k].is_ascii_digit() {
            *k += 1;
        }
        *k - s
    };
    if k < b.len() && b[k] == b'.' {
        k += 1;
        if digits(&mut k) == 0 {
            return false;
        }
    } else {
        if digits(&mut k) == 0 {
            return false;
        }
        if k < b.len() && b[k] == b'.' {
            k += 1;
            digits(&mut k);
        }
    }
    if k < b.len() && (b[k] == b'e' || b[k] == b'E') {
        k += 1;
        if k < b.len() && (b[k] == b'-' || b[k] == b'+') {
            k += 1;
        }
        if digits(&mut k) == 0 {
            return false;
        }
    }
    k == b.len()
}

/// `unquote`: the value and whether it was quoted.
pub fn unquote(raw: &str) -> (Raw, bool) {
    if raw.len() >= 2 && raw.starts_with('"') && raw.ends_with('"') {
        return match json_string(raw) {
            Some(s) => (Raw::Str(s), true),
            None => (Raw::Str(raw[1..raw.len() - 1].to_owned()), true),
        };
    }
    if raw.len() >= 2 && raw.starts_with('\'') && raw.ends_with('\'') {
        return (Raw::Str(raw[1..raw.len() - 1].replace("''", "'")), true);
    }
    if raw.eq_ignore_ascii_case("true") || raw.eq_ignore_ascii_case("false") {
        return (Raw::Bool(raw.eq_ignore_ascii_case("true")), false);
    }
    if raw.eq_ignore_ascii_case("null") || raw == "~" {
        return (Raw::Null, false);
    }
    if is_number(raw) {
        if let Ok(x) = raw.trim_start_matches('+').parse() {
            return (Raw::Num(x), false);
        }
    }
    (Raw::Str(raw.to_owned()), false)
}

fn iso_date(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 10 && b[4] == b'-' && b[7] == b'-' && b.iter().enumerate().all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit())
}

/// A page property: key, type, value.
pub struct Property {
    pub key: String,
    /// The property's type as `propertiesOf` names it (text, number, checkbox, list, date).
    pub kind: &'static str,
    pub value: V,
}

/// `propertiesOf`: front matter as page properties, typed by what they hold.
pub fn properties_of(data: Vec<Entry>) -> Vec<Property> {
    let mut seen: FxHashSet<String> = FxHashSet::default();
    let mut out = Vec::new();
    for Entry { key, value, quoted } in data {
        let name = trim(&key).to_owned();
        if name.is_empty() || !seen.insert(name.to_lowercase()) {
            continue;
        }
        let kind = if quoted || value == Raw::Null {
            "text"
        } else {
            match &value {
                Raw::Bool(_) => "checkbox",
                Raw::Num(_) => "number",
                Raw::List(_) => "list",
                Raw::Str(s) if iso_date(trim(s)) => "date",
                _ => "text",
            }
        };
        let coerced = match (kind, value) {
            ("number", Raw::Num(x)) => {
                if x.is_finite() {
                    V::N(number_json(x))
                } else {
                    V::Null
                }
            }
            ("checkbox", Raw::Bool(b)) => V::B(b),
            ("list", Raw::List(items)) => V::A(items.iter().map(|s| trim(s)).filter(|s| !s.is_empty()).map(V::s).collect()),
            ("date", Raw::Str(s)) => V::s(trim(&s)),
            (_, Raw::Null) => V::s(""),
            (_, other) => V::S(raw_string(other)),
        };
        out.push(Property { key: name, kind, value: coerced });
    }
    out
}
