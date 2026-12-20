//! Find in Notes over the library (src/bun/library.ts `searchLibrary`,
//! src/bun/workspace.ts `WorkspaceStore.search`), and the File mask it
//! filters by (src/shared/glob.ts `compileMask`).
//!
//! Every note's units are in the search store; a query runs there on
//! every core (`SearchStore::find_with`) with the matcher of
//! `replace.rs`, which reads a pattern the `regex` crate cannot as
//! JavaScript does through an ECMAScript engine. A pattern that does not
//! compile is reported with JavaScript's own message, which the view adds
//! to the request (`patternError`, src/shared/rpcshims.ts).

use super::model::page_node_id;
use super::store::Store;
use super::workspace::{parse_refs, ref_count, scope_pages, snippet_in, Workspace};
use crate::replace::Matcher;
use rustc_hash::FxHashMap as HashMap;
use serde_json::{json, Value};

/* ------------------------------------------------------------------ *
 * File masks
 * ------------------------------------------------------------------ */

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
    Name(regress::Regex),
    Path(regress::Regex),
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
        return regress::Regex::with_flags(&format!("^{}$", glob_source(&chars, false)), "i").map_or(Glob::Never, Glob::Name);
    }
    let drive = chars.len() >= 3 && chars[0].is_ascii_alphabetic() && chars[1] == ':' && chars[2] == '/';
    let anchored = pattern.starts_with('/') || pattern.starts_with('*') || drive || pattern.starts_with('~');
    let source = glob_source(&chars, true);
    let full = if anchored { format!("^{source}$") } else { format!("(?:^|/){source}$") };
    regress::Regex::with_flags(&full, "i").map_or(Glob::Never, Glob::Path)
}

impl Glob {
    fn test(&self, path: &str) -> bool {
        match self {
            Glob::Name(re) => {
                let flat = path.replace('\\', "/");
                let base = &flat[flat.rfind('/').map_or(0, |at| at + 1)..];
                re.find(base).is_some()
            }
            Glob::Path(re) => re.find(&path.replace('\\', "/")).is_some(),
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

/* ------------------------------------------------------------------ *
 * Find in Notes
 * ------------------------------------------------------------------ */

/// `rowsOf`'s names for a note: each page's title and trail.
fn names_of(outline: &super::model::Outline) -> HashMap<&str, (String, Vec<String>)> {
    let mut out: HashMap<&str, (String, Vec<String>)> = HashMap::default();
    let mut stack: Vec<String> = Vec::new();
    for page in &outline.pages {
        let level = page.level.as_f64().unwrap_or(0.0).max(0.0) as usize;
        stack.truncate(level);
        let title = if page.title.is_empty() { "Untitled page".to_owned() } else { page.title.clone() };
        out.insert(&page.id, (title.clone(), stack.clone()));
        stack.push(title);
    }
    out
}

/// `searchLibrary(query, options, exclude, limit, mask, refs)` over the files as they are.
pub fn search_library(store: &Store, ws: &Workspace, params: &Value, cwd: &str) -> Value {
    let query = params.get("query").and_then(Value::as_str).unwrap_or("");
    let options = params.get("options").cloned().unwrap_or(Value::Null);
    let flag = |key: &str| options.get(key).is_some_and(super::workspace::truthy);
    let (case_sensitive, whole_word, regex) = (flag("caseSensitive"), flag("wholeWord"), flag("regex"));
    let limit = match params.get("limit") {
        None => 500.0,
        Some(Value::Number(n)) => n.as_f64().unwrap_or(f64::NAN),
        Some(Value::Null) => 0.0,
        Some(_) => f64::NAN,
    };
    let skip: Vec<String> = params.get("exclude").and_then(Value::as_array).map(|items| items.iter().filter_map(Value::as_str).map(|p| super::super::jsfs::resolve(cwd, p)).collect()).unwrap_or_default();
    let mask = Mask::of(params.get("mask"));
    let any_refs = ref_count(params.get("refs")) > 0;
    let in_scope = any_refs.then(|| scope_pages(ws, &parse_refs(params.get("refs")), true));
    let mut chosen: Vec<(&super::store::Record, Option<Vec<String>>)> = Vec::new();
    for record in store.records() {
        if skip.contains(&record.path) || !mask.passes(&record.path) {
            continue;
        }
        let mut pages = None;
        if let Some(scope) = &in_scope {
            let ids: Vec<String> = record.entry.pages.iter().filter(|page| scope.contains(&page_node_id(&record.entry.note, &page.page_id()))).map(|page| page.page_id().to_owned()).collect();
            if ids.is_empty() {
                continue;
            }
            pages = Some(ids);
        }
        chosen.push((record, pages));
    }
    let empty = json!({ "rows": [], "matchCount": 0, "fileCount": 0, "truncated": false });
    if chosen.is_empty() {
        return empty;
    }
    // A pattern that does not compile is reported by the first note looked at (as `query` would).
    let error = params.get("patternError").and_then(Value::as_str).map(str::to_owned);
    let matcher = match error {
        Some(error) => Err(error),
        None => Matcher::with_js(query, case_sensitive, whole_word, regex),
    };
    let matcher = match matcher {
        Err(error) => return json!({ "rows": [], "matchCount": 0, "fileCount": 1, "truncated": false, "error": error }),
        Ok(matcher) => matcher,
    };
    let file_count = chosen.len();
    let Some(matcher) = matcher.filter(|_| !query.is_empty()) else {
        return json!({ "rows": [], "matchCount": 0, "fileCount": file_count, "truncated": false });
    };
    // Whole hits up to the first whole number at or past `limit` (as `query` keeps hits while fewer than its limit).
    let keep = if limit.is_nan() { 0 } else { limit.max(0.0).ceil().min(u32::MAX as f64) as usize };
    let slots: Vec<u32> = chosen.iter().map(|(r, _)| r.slot).collect();
    let scopes: Option<Vec<Option<Vec<String>>>> = in_scope.as_ref().map(|_| chosen.iter().map(|(_, pages)| pages.clone()).collect());
    let (matches, hits) = store.search.find_with(&matcher, query, whole_word, regex, &slots, scopes.as_deref(), keep);
    let mut rows: Vec<Value> = Vec::with_capacity(hits.len());
    let mut names_cache: Option<(u32, HashMap<&str, (String, Vec<String>)>)> = None;
    for (place, unit, count, start, end) in hits {
        let record = chosen[place as usize].0;
        if names_cache.as_ref().map_or(true, |(p, _)| *p != place) {
            names_cache = Some((place, names_of(&record.outline)));
        }
        let names = &names_cache.as_ref().expect("just made").1;
        let Some((page_id, block_id, kind, piece, base, length, start16, end16)) = store.search.hit_parts(record.slot, unit, start, end) else { continue };
        let piece: Vec<u16> = piece.encode_utf16().collect();
        let snippet = snippet_in(&piece, base as usize, length as usize, start16 as usize, end16 as usize);
        let (page_title, trail) = names.get(page_id).cloned().unwrap_or_default();
        rows.push(json!({
            "source": record.path,
            "path": record.path,
            "noteTitle": if record.outline.title.is_empty() { "Untitled note" } else { record.outline.title.as_str() },
            "pageId": page_id,
            "pageTitle": page_title,
            "trail": trail,
            "blockId": block_id,
            "kind": kind,
            "snippet": snippet,
            "count": count,
        }));
    }
    // `query`'s own rule, note by note: some note was cut short once the rows reach the limit.
    let truncated = rows.len() as f64 >= limit;
    super::model::obj([("rows", Value::Array(rows)), ("matchCount", json!(matches)), ("fileCount", json!(file_count)), ("truncated", Value::Bool(truncated))])
}
