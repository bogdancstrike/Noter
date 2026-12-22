//! What an answer, a host call or a file is compared as, how the difference
//! is told, and how a case file is printed.

use regex::Regex;
use serde_json::{Map, Value};
use std::sync::LazyLock;
use std::time::{SystemTime, UNIX_EPOCH};

/// Text longer than this is stated by its length and checksum, not whole.
const LONG: usize = 2000;
/// A value that fits on a line of this many characters is printed on one.
const WIDE: usize = 110;

/// Whole numbers as integers (the recordings went through JavaScript, where 10.0 is 10).
pub fn whole(value: &Value) -> Value {
    match value {
        Value::Number(n) => match n.as_f64() {
            Some(f) if n.is_f64() && f.fract() == 0.0 && f.abs() < 9.0e15 => Value::from(f as i64),
            _ => value.clone(),
        },
        Value::Array(items) => Value::Array(items.iter().map(whole).collect()),
        Value::Object(map) => Value::Object(map.iter().map(|(k, v)| (k.clone(), whole(v))).collect()),
        other => other.clone(),
    }
}

/// `value` with every string (not the keys) put through `f`.
pub fn each_text(value: &Value, f: &dyn Fn(&str) -> String) -> Value {
    match value {
        Value::String(s) => Value::String(f(s)),
        Value::Array(items) => Value::Array(items.iter().map(|v| each_text(v, f)).collect()),
        Value::Object(map) => Value::Object(map.iter().map(|(k, v)| (k.clone(), each_text(v, f))).collect()),
        other => other.clone(),
    }
}

/// `value` with what `keys` name, at any depth, put through `f`.
pub fn each_named(value: &Value, keys: &[String], f: &dyn Fn(&Value) -> Value) -> Value {
    match value {
        Value::Array(items) => Value::Array(items.iter().map(|v| each_named(v, keys, f)).collect()),
        Value::Object(map) => Value::Object(map.iter().map(|(k, v)| (k.clone(), if keys.contains(k) { f(v) } else { each_named(v, keys, f) })).collect()),
        other => other.clone(),
    }
}

static ISO: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d)(\.\d+)?Z").unwrap());

/// The moments of this run (within the hour) as `<now>`; dates the case's own files hold stay.
pub fn hide_now(text: &str) -> String {
    let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_secs() as i64;
    ISO.replace_all(text, |caps: &regex::Captures| {
        let n = |i: usize| caps[i].parse::<i64>().unwrap();
        let (year, month, day) = (n(1) - i64::from(n(2) <= 2), (n(2) + 9) % 12, n(3));
        let days = 365 * year + year.div_euclid(4) - year.div_euclid(100) + year.div_euclid(400) + (153 * month + 2) / 5 + day - 1 - 719_468;
        let at = days * 86_400 + n(4) * 3600 + n(5) * 60 + n(6);
        if (now - at).abs() < 3600 { "<now>".to_string() } else { caps[0].to_string() }
    })
    .into_owned()
}

/// Long text by its length and checksum.
pub fn shorten(text: &str) -> String {
    let count = text.chars().count();
    if count <= LONG {
        return text.to_string();
    }
    let start: String = text.chars().take(60).collect();
    format!("<{count} characters, crc32 {:08x}: {start}…>", crc32fast::hash(text.as_bytes()))
}

/// A value by the size and checksum of its JSON with sorted keys, for one too big to state.
pub fn brief(value: &Value) -> Value {
    fn sorted(value: &Value) -> Value {
        match value {
            Value::Array(items) => Value::Array(items.iter().map(sorted).collect()),
            Value::Object(map) => {
                let mut keys: Vec<&String> = map.keys().collect();
                keys.sort();
                Value::Object(keys.into_iter().map(|k| (k.clone(), sorted(&map[k]))).collect())
            }
            other => other.clone(),
        }
    }
    let text = sorted(value).to_string();
    Value::from(format!("<JSON of {} characters, crc32 {:08x}>", text.chars().count(), crc32fast::hash(text.as_bytes())))
}

/// What `after` has that `before` had not: `{ "settings.theme": "dark" }`, with "<gone>" for a key taken out.
pub fn changed(before: &Value, after: &Value) -> Map<String, Value> {
    fn visit(at: &str, before: &Value, after: &Value, out: &mut Map<String, Value>) {
        if let (Value::Object(a), Value::Object(b)) = (before, after) {
            let name = |key: &str| if at.is_empty() { key.to_string() } else { format!("{at}.{key}") };
            for (key, value) in b {
                match a.get(key) {
                    Some(old) => visit(&name(key), old, value, out),
                    None => drop(out.insert(name(key), value.clone())),
                }
            }
            for key in a.keys().filter(|key| !b.contains_key(*key)) {
                out.insert(name(key), Value::from("<gone>"));
            }
        } else if before != after {
            out.insert(at.to_string(), after.clone());
        }
    }
    let mut out = Map::new();
    visit("", before, after, &mut out);
    out
}

/// Where two values differ, one line for each place: `answer.tree[3].name: "a" → "b"`.
pub fn differences(at: &str, want: &Value, got: &Value) -> Vec<String> {
    fn show(value: &Value) -> String {
        cut(&value.to_string(), 0, 300)
    }
    fn cut(text: &str, from: usize, many: usize) -> String {
        let part: String = text.chars().skip(from).take(many).collect();
        let more = if text.chars().count() > from + many { "…" } else { "" };
        format!("{}{part}{more}", if from > 0 { "…" } else { "" })
    }
    fn visit(at: &str, want: &Value, got: &Value, out: &mut Vec<String>) {
        match (want, got) {
            (a, b) if a == b => {}
            (Value::Object(a), Value::Object(b)) => {
                for (key, value) in a {
                    match b.get(key) {
                        Some(other) => visit(&format!("{at}.{key}"), value, other, out),
                        None => out.push(format!("{at}.{key}: {} → nothing", show(value))),
                    }
                }
                out.extend(b.iter().filter(|(key, _)| !a.contains_key(*key)).map(|(key, value)| format!("{at}.{key}: nothing → {}", show(value))));
            }
            (Value::Array(a), Value::Array(b)) => {
                a.iter().zip(b).enumerate().for_each(|(i, (x, y))| visit(&format!("{at}[{i}]"), x, y, out));
                out.extend(a.iter().enumerate().skip(b.len()).map(|(i, value)| format!("{at}[{i}]: {} → nothing", show(value))));
                out.extend(b.iter().enumerate().skip(a.len()).map(|(i, value)| format!("{at}[{i}]: nothing → {}", show(value))));
            }
            (Value::String(a), Value::String(b)) if a.len() > 200 || b.len() > 200 || a.contains('\n') => {
                let same = a.chars().zip(b.chars()).take_while(|(x, y)| x == y).count();
                let line = a.chars().take(same).filter(|c| *c == '\n').count() + 1;
                let from = same.saturating_sub(60);
                out.push(format!("{at}, line {line}: {:?} → {:?}", cut(a, from, 160), cut(b, from, 160)));
            }
            (a, b) => out.push(format!("{at}: {} → {}", show(a), show(b))),
        }
    }
    let mut out = Vec::new();
    visit(at, want, got, &mut out);
    out
}

/// JSON as the case files hold it: two spaces a level, and what fits on a line on one line.
pub fn print(value: &Value) -> String {
    fn flat(value: &Value) -> String {
        match value {
            Value::Array(items) if !items.is_empty() => format!("[{}]", items.iter().map(flat).collect::<Vec<_>>().join(", ")),
            Value::Object(map) if !map.is_empty() => format!("{{ {} }}", map.iter().map(|(k, v)| format!("{}: {}", Value::from(k.as_str()), flat(v))).collect::<Vec<_>>().join(", ")),
            other => other.to_string(),
        }
    }
    fn write(out: &mut String, value: &Value, depth: usize, used: usize) {
        let line = flat(value);
        if depth > 0 && depth * 2 + used + line.chars().count() <= WIDE {
            out.push_str(&line);
            return;
        }
        let pad = "  ".repeat(depth + 1);
        match value {
            Value::Array(items) if !items.is_empty() => {
                for (i, item) in items.iter().enumerate() {
                    out.push_str(if i == 0 { "[\n" } else { ",\n" });
                    out.push_str(&pad);
                    write(out, item, depth + 1, 0);
                }
                out.push_str(&format!("\n{}]", "  ".repeat(depth)));
            }
            Value::Object(map) if !map.is_empty() => {
                for (i, (key, item)) in map.iter().enumerate() {
                    out.push_str(if i == 0 { "{\n" } else { ",\n" });
                    let key = Value::from(key.as_str()).to_string();
                    out.push_str(&format!("{pad}{key}: "));
                    write(out, item, depth + 1, key.chars().count() + 2);
                }
                out.push_str(&format!("\n{}}}", "  ".repeat(depth)));
            }
            _ => out.push_str(&line),
        }
    }
    let mut out = String::new();
    write(&mut out, value, 0, 0);
    out.push('\n');
    out
}

/// The checks of this file itself (the test binary has its own runner, so no `#[test]`).
pub fn check() {
    let json = |text: &str| serde_json::from_str::<Value>(text).unwrap();
    assert_eq!(print(&json(r#"{"a":[1,{"b":"c"}],"d":{}}"#)), "{\n  \"a\": [1, { \"b\": \"c\" }],\n  \"d\": {}\n}\n");
    assert_eq!(differences("answer", &json(r#"{"a":[1,2],"b":1}"#), &json(r#"{"a":[1,3,4],"c":2}"#)), ["answer.a[1]: 2 → 3", "answer.a[2]: nothing → 4", "answer.b: 1 → nothing", "answer.c: nothing → 2"]);
    assert_eq!(Value::Object(changed(&json(r#"{"s":{"t":1,"u":[1]},"x":1}"#), &json(r#"{"s":{"t":2,"u":[1]}}"#))), json(r#"{"s.t":2,"x":"<gone>"}"#));
    assert_eq!(hide_now("2020-02-29T10:00:00.000Z"), "2020-02-29T10:00:00.000Z");
    let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_secs();
    let today = std::process::Command::new("date").args(["-u", "-d", &format!("@{now}"), "+%Y-%m-%dT%H:%M:%S.123Z"]).output();
    if let Ok(out) = today.map(|out| String::from_utf8_lossy(&out.stdout).trim().to_string()).map_err(drop).and_then(|t| if t.is_empty() { Err(()) } else { Ok(t) }) {
        assert_eq!(hide_now(&format!("at {out}.")), "at <now>.");
    }
    assert_eq!(shorten("short"), "short");
    assert!(shorten(&"x".repeat(LONG + 1)).starts_with("<2001 characters, crc32 "));
}
