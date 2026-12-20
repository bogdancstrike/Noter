//! A value as a JavaScript object holds it (keys in insertion order), and
//! JSON for `JSON.parse` on the Bun side.

use std::borrow::Cow;

pub type Key = Cow<'static, str>;

#[derive(Debug, Clone, PartialEq)]
pub enum V {
    Null,
    B(bool),
    /// A number, as JSON text that parses to the JavaScript value.
    N(String),
    S(String),
    A(Vec<V>),
    O(Vec<(Key, V)>),
}

impl V {
    pub fn s(text: impl Into<String>) -> V {
        V::S(text.into())
    }
    pub fn int(n: i64) -> V {
        V::N(n.to_string())
    }
    pub fn obj(fields: Vec<(&'static str, V)>) -> V {
        V::O(fields.into_iter().map(|(k, v)| (Cow::Borrowed(k), v)).collect())
    }
    pub fn get(&self, key: &str) -> Option<&V> {
        match self {
            V::O(fields) => fields.iter().find(|(k, _)| k == key).map(|(_, v)| v),
            _ => None,
        }
    }
    pub fn get_mut(&mut self, key: &str) -> Option<&mut V> {
        match self {
            V::O(fields) => fields.iter_mut().find(|(k, _)| k == key).map(|(_, v)| v),
            _ => None,
        }
    }
    pub fn as_str(&self) -> Option<&str> {
        match self {
            V::S(s) => Some(s),
            _ => None,
        }
    }
}

pub fn write_str(out: &mut String, s: &str) {
    out.push('"');
    let mut start = 0;
    for (i, b) in s.bytes().enumerate() {
        let escape = match b {
            b'"' => "\\\"",
            b'\\' => "\\\\",
            b'\n' => "\\n",
            b'\r' => "\\r",
            b'\t' => "\\t",
            0..=0x1f => "",
            _ => continue,
        };
        out.push_str(&s[start..i]);
        if escape.is_empty() {
            out.push_str(&format!("\\u{:04x}", b));
        } else {
            out.push_str(escape);
        }
        start = i + 1;
    }
    out.push_str(&s[start..]);
    out.push('"');
}

pub fn write(out: &mut String, v: &V) {
    match v {
        V::Null => out.push_str("null"),
        V::B(b) => out.push_str(if *b { "true" } else { "false" }),
        V::N(n) => out.push_str(n),
        V::S(s) => write_str(out, s),
        V::A(items) => {
            out.push('[');
            for (i, item) in items.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                write(out, item);
            }
            out.push(']');
        }
        V::O(fields) => {
            out.push('{');
            for (i, (k, item)) in fields.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                write_str(out, k);
                out.push(':');
                write(out, item);
            }
            out.push('}');
        }
    }
}
