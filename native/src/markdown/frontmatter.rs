//! `parseFrontMatter`, `unquote` and `propertiesOf` (src/shared/markdown.ts,
//! src/shared/properties.ts): YAML front matter as page properties.

use super::js::{is_lt, is_ws, number_json, number_to_string, trim, trim_start, Bail, R};
use super::json::V;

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
pub fn parse_front_matter(source: &str) -> R<(Vec<Entry>, String)> {
    let source = source.strip_prefix('\u{FEFF}').unwrap_or(source);
    let text = if source.contains('\r') { source.replace("\r\n", "\n").replace('\r', "\n") } else { source.to_owned() };
    let Some((inner, end)) = front_matter_span(&text) else { return Ok((Vec::new(), text)) };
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
        let key = match unquote(trim(key_raw))? {
            (Raw::Str(key), _) => key,
            // A key that reads as a number, true or null is not a string: TypeScript throws on it.
            _ => return Err(Bail),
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
                    items.push(raw_string(unquote(trim(&inner[2..]))?.0));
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
                    items.push(raw_string(unquote(trim(&item))?.0));
                }
            }
            data.push(Entry { key, value: Raw::List(items.into_iter().filter(|s| !s.is_empty()).collect()), quoted: false });
            i += 1;
            continue;
        }
        let (value, quoted) = unquote(&strip_comment(raw))?;
        data.push(Entry { key, value, quoted });
        i += 1;
    }
    Ok((data, text[end..].to_owned()))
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

/// `raw.replace(/\s+#.*$/, "")`.
fn strip_comment(raw: &str) -> String {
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

/// `JSON.parse` of a string literal; None where it throws; Bail for a lone surrogate.
fn json_string(raw: &str) -> R<Option<String>> {
    let chars: Vec<char> = raw.chars().collect();
    let mut out = String::new();
    let mut k = 1;
    let mut pending_high: Option<u32> = None;
    let flush = |out: &mut String, pending: &mut Option<u32>| -> R<()> {
        if pending.take().is_some() {
            return Err(Bail);
        }
        let _ = out;
        Ok(())
    };
    while k < chars.len() {
        let c = chars[k];
        if c == '"' {
            if k != chars.len() - 1 {
                return Ok(None);
            }
            flush(&mut out, &mut pending_high)?;
            return Ok(Some(out));
        }
        if (c as u32) < 0x20 {
            return Ok(None);
        }
        if c != '\\' {
            flush(&mut out, &mut pending_high)?;
            out.push(c);
            k += 1;
            continue;
        }
        let Some(&e) = chars.get(k + 1) else { return Ok(None) };
        k += 2;
        let simple = match e {
            '"' => Some('"'),
            '\\' => Some('\\'),
            '/' => Some('/'),
            'b' => Some('\u{8}'),
            'f' => Some('\u{c}'),
            'n' => Some('\n'),
            'r' => Some('\r'),
            't' => Some('\t'),
            'u' => None,
            _ => return Ok(None),
        };
        if let Some(s) = simple {
            flush(&mut out, &mut pending_high)?;
            out.push(s);
            continue;
        }
        if k + 4 > chars.len() {
            return Ok(None);
        }
        let digits: String = chars[k..k + 4].iter().collect();
        let Ok(unit) = u32::from_str_radix(&digits, 16) else { return Ok(None) };
        if !digits.chars().all(|d| d.is_ascii_hexdigit()) {
            return Ok(None);
        }
        k += 4;
        if (0xD800..0xDC00).contains(&unit) {
            flush(&mut out, &mut pending_high)?;
            pending_high = Some(unit);
        } else if (0xDC00..0xE000).contains(&unit) {
            let Some(high) = pending_high.take() else { return Err(Bail) };
            let code = 0x10000 + ((high - 0xD800) << 10) + (unit - 0xDC00);
            out.push(char::from_u32(code).ok_or(Bail)?);
        } else {
            flush(&mut out, &mut pending_high)?;
            out.push(char::from_u32(unit).ok_or(Bail)?);
        }
    }
    Ok(None)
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
pub fn unquote(raw: &str) -> R<(Raw, bool)> {
    if raw.len() >= 2 && raw.starts_with('"') && raw.ends_with('"') {
        return Ok(match json_string(raw)? {
            Some(s) => (Raw::Str(s), true),
            None => (Raw::Str(raw[1..raw.len() - 1].to_owned()), true),
        });
    }
    if raw.len() >= 2 && raw.starts_with('\'') && raw.ends_with('\'') {
        return Ok((Raw::Str(raw[1..raw.len() - 1].replace("''", "'")), true));
    }
    if raw.eq_ignore_ascii_case("true") || raw.eq_ignore_ascii_case("false") {
        return Ok((Raw::Bool(raw.eq_ignore_ascii_case("true")), false));
    }
    if raw.eq_ignore_ascii_case("null") || raw == "~" {
        return Ok((Raw::Null, false));
    }
    if is_number(raw) {
        let x: f64 = raw.trim_start_matches('+').parse().map_err(|_| Bail)?;
        return Ok((Raw::Num(x), false));
    }
    Ok((Raw::Str(raw.to_owned()), false))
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
    let mut seen: Vec<String> = Vec::new();
    let mut out = Vec::new();
    for Entry { key, value, quoted } in data {
        let name = trim(&key).to_owned();
        let lower = name.to_lowercase();
        if name.is_empty() || seen.contains(&lower) {
            continue;
        }
        seen.push(lower);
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
