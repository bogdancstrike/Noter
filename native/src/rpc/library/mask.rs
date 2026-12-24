//! The File mask of Find in Notes and Replace across notes (src/shared/glob.ts `compileMask`),
//! in the `regex` crate: a mask is tested on every note of the library.

use crate::pattern::compile_simple;
use regex::Regex;
use serde_json::Value;

fn escape_char(ch: char, out: &mut String) {
    if ".*+?^${}()|[]\\/".contains(ch) {
        out.push('\\');
    }
    out.push(ch);
}

/// `globSource`.
fn glob_source(glob: &[char], cross: bool) -> String {
    let star = if cross { ".*" } else { "[^/]*" };
    let mut out = String::new();
    let mut depth = 0;
    let mut i = 0;
    while i < glob.len() {
        let ch = glob[i];
        if ch == '*' {
            if glob.get(i + 1) == Some(&'*') {
                out.push_str(".*");
                i += 1;
                if glob.get(i + 1) == Some(&'/') {
                    out.truncate(out.len() - 2);
                    out.push_str("(?:.*/)?");
                    i += 1;
                }
            } else {
                out.push_str(star);
            }
        } else if ch == '?' {
            out.push_str(if cross { "." } else { "[^/]" });
        } else if ch == '[' {
            let close = glob[i + 1..].iter().position(|&c| c == ']').map(|k| k + i + 1);
            match close {
                None => out.push_str("\\["),
                Some(close) => {
                    let mut body: String = glob[i + 1..close].iter().collect::<String>().replace('\\', "\\\\");
                    if let Some(rest) = body.strip_prefix('!') {
                        body = format!("^{rest}");
                    }
                    out.push('[');
                    out.push_str(&body);
                    out.push(']');
                    i = close;
                }
            }
        } else if ch == '{' {
            depth += 1;
            out.push_str("(?:");
        } else if ch == '}' && depth > 0 {
            depth -= 1;
            out.push(')');
        } else if ch == ',' && depth > 0 {
            out.push('|');
        } else {
            escape_char(ch, &mut out);
        }
        i += 1;
    }
    for _ in 0..depth {
        out.push(')');
    }
    out
}

enum Glob {
    Name(Regex),
    Path(Regex),
    Never,
}

/// `compileGlob`.
fn compile_glob(glob: &str) -> Glob {
    let mut pattern = crate::markdown::js::trim(glob).replace('\\', "/");
    if pattern.ends_with('/') {
        pattern.push('*');
    }
    let chars: Vec<char> = pattern.chars().collect();
    if !pattern.contains('/') {
        return compile_simple(&format!("^{}$", glob_source(&chars, false))).map_or(Glob::Never, Glob::Name);
    }
    let drive = chars.len() >= 3 && chars[0].is_ascii_alphabetic() && chars[1] == ':' && chars[2] == '/';
    let anchored = pattern.starts_with('/') || pattern.starts_with('*') || drive || pattern.starts_with('~');
    let source = glob_source(&chars, true);
    let full = if anchored { format!("^{source}$") } else { format!("(?:^|/){source}$") };
    compile_simple(&full).map_or(Glob::Never, Glob::Path)
}

impl Glob {
    fn test(&self, path: &str) -> bool {
        match self {
            Glob::Name(re) => {
                let flat = path.replace('\\', "/");
                let base = &flat[flat.rfind('/').map_or(0, |at| at + 1)..];
                re.is_match(base)
            }
            Glob::Path(re) => re.is_match(&path.replace('\\', "/")),
            Glob::Never => false,
        }
    }
}

/// `compileMask`: whether a note's path passes the File mask.
pub struct Mask {
    include: Vec<Glob>,
    exclude: Vec<Glob>,
}

impl Mask {
    pub fn of(mask: Option<&Value>) -> Mask {
        let list = |key: &str| -> Vec<Glob> {
            mask.and_then(|m| m.get(key)).and_then(Value::as_array).map(|items| items.iter().filter_map(Value::as_str).map(compile_glob).collect()).unwrap_or_default()
        };
        Mask { include: list("include"), exclude: list("exclude") }
    }

    pub fn passes(&self, path: &str) -> bool {
        if path.is_empty() {
            return self.include.is_empty();
        }
        if !self.include.is_empty() && !self.include.iter().any(|g| g.test(path)) {
            return false;
        }
        !self.exclude.iter().any(|g| g.test(path))
    }
}
