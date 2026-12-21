//! Markdown, JSON Canvas and folders of them, opened under Tauri.
//!
//! The reading itself is shared/vaultread.ts (in the view), the code the
//! former TypeScript back end ran over the disk; here the back end gathers what that code will ask
//! for — the folder walk (crate::walk), the Markdown files the native
//! reader reads whole (crate::markdown::import), the texts it leaves to
//! the script, the canvases, the pictures notes embed and the `stat`s the
//! reader takes — and sends it as a bundle (`VaultBundle`). The view's
//! transport reads the bundle (`AFTER`, shared/rpcshims.ts). A file or
//! picture the bundle does not hold is "not there" to the reader, so the
//! bundle holds every file a reference could name: each Markdown text is
//! searched for the references the script resolves (`![[…]]`, `![…](…)`,
//! `<img src>`), generously, and each is resolved as `findFile` does.

use super::super::collate::name_order;
use super::super::jsfs::{self, basename, dirname, extname, join, resolve};
use crate::walk::{self, Dir, STAT_DIR, STAT_FILE, STAT_NONE};
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};
use std::path::Path;

/// The pictures a note takes in (`IMAGE_TYPES`).
pub const IMAGE_TYPES: [(&str, &str); 8] = [
    (".png", "image/png"),
    (".jpg", "image/jpeg"),
    (".jpeg", "image/jpeg"),
    (".gif", "image/gif"),
    (".webp", "image/webp"),
    (".avif", "image/avif"),
    (".bmp", "image/bmp"),
    (".svg", "image/svg+xml"),
];

/// How big a picture may be before it stops being worth embedding (`IMAGE_LIMIT`).
pub const IMAGE_LIMIT: u64 = 12 * 1024 * 1024;
/// `VAULT_PICTURE_BUDGET`, and what the bundle may carry beyond it for references read generously.
const PICTURE_BUDGET: u64 = 150 * 1024 * 1024;
const BUNDLE_PICTURES: u64 = PICTURE_BUDGET + 50 * 1024 * 1024;

pub fn image_type(path: &str) -> Option<&'static str> {
    let ext = extname(path).to_lowercase();
    IMAGE_TYPES.iter().find(|(e, _)| *e == ext).map(|(_, mime)| *mime)
}

pub fn is_markdown(path: &str) -> bool {
    let lower = path.to_lowercase();
    lower.ends_with(".md") || lower.ends_with(".markdown")
}

pub fn is_canvas(path: &str) -> bool {
    path.to_lowercase().ends_with(".canvas")
}

/// vault.ts `stem`: the name without `.md`, `.markdown` or `.canvas`.
pub fn stem(path: &str) -> String {
    let base = basename(path);
    let lower = base.to_lowercase();
    for ext in [".markdown", ".md", ".canvas"] {
        if lower.ends_with(ext) {
            return base[..base.len() - ext.len()].to_string();
        }
    }
    base
}

fn wanted_in_index(name: &str) -> bool {
    let ext = extname(name).to_lowercase();
    ext == ".canvas" || IMAGE_TYPES.iter().any(|(e, _)| *e == ext)
}

/// Whether a JSON Canvas text reads (`canvasToDiagram` would not throw).
pub fn canvas_reads(text: &str) -> bool {
    let Ok(value) = serde_json::from_str::<Value>(text) else { return false };
    let Some(object) = value.as_object() else { return false };
    object.get("nodes").is_some_and(Value::is_array) || object.get("edges").is_some_and(Value::is_array)
}

/// `readFileSync(path, "utf8")`.
fn read_text(path: &str) -> Result<String, String> {
    jsfs::read(path).map(|bytes| String::from_utf8_lossy(&bytes).into_owned())
}

/* ------------------------------------------------------------------ *
 * The bundle being gathered
 * ------------------------------------------------------------------ */

struct Gather<'a> {
    root: String,
    dirs: &'a [Dir],
    /// lower-case file name → paths (`indexFiles`).
    index: HashMap<String, Vec<String>>,
    texts: Map<String, Value>,
    pages: Map<String, Value>,
    stats: Map<String, Value>,
    images: Map<String, Value>,
    picture_bytes: u64,
}

impl<'a> Gather<'a> {
    fn new(root: &str, dirs: &'a [Dir]) -> Gather<'a> {
        let mut gather = Gather { root: root.to_string(), dirs, index: HashMap::new(), texts: Map::new(), pages: Map::new(), stats: Map::new(), images: Map::new(), picture_bytes: 0 };
        gather.build_index();
        gather
    }

    /// `indexScanned`: the walk replayed in readdir's order, depth first.
    fn build_index(&mut self) {
        if self.dirs.is_empty() {
            return;
        }
        let mut visited = HashSet::new();
        let mut stack: Vec<(usize, String, usize)> = vec![(0, self.root.clone(), 0)];
        visited.insert(0usize);
        // An explicit stack that resumes each folder where it left off keeps the recursion's order.
        while let Some((d, dir, from)) = stack.pop() {
            let entries = &self.dirs[d].entries;
            let mut at = from;
            while at < entries.len() {
                let entry = &entries[at];
                at += 1;
                if entry.stat == STAT_NONE {
                    continue;
                }
                let full = join(&dir, &entry.name);
                if entry.stat == STAT_DIR {
                    if entry.child >= 0 && visited.insert(entry.child as usize) {
                        stack.push((d, dir.clone(), at));
                        stack.push((entry.child as usize, full, 0));
                        break;
                    }
                } else if wanted_in_index(&entry.name) {
                    self.index.entry(entry.name.to_lowercase()).or_default().push(full);
                }
            }
        }
    }

    /// One `stat`, taken and kept for the reader: [0 nothing, 1 file, 2 something else, size].
    fn stat(&mut self, path: &str) -> (u8, u64) {
        if let Some(Value::Array(known)) = self.stats.get(path) {
            return (known[0].as_u64().unwrap_or(0) as u8, known[1].as_u64().unwrap_or(0));
        }
        let (kind, size) = match std::fs::metadata(path) {
            Ok(meta) if meta.is_file() => (1u8, meta.len()),
            Ok(meta) => (2u8, meta.len()),
            Err(_) => (0u8, 0),
        };
        self.stats.insert(path.to_string(), json!([kind, size]));
        (kind, size)
    }

    /// `findFile(reference, fromDir, index)`, every `stat` it takes kept.
    fn find_file(&mut self, reference: &str, from_dir: &str) -> Option<String> {
        let cut = reference.find(['#', '?']).map_or(reference, |at| &reference[..at]);
        let clean = crate::js::trim(cut).to_string();
        if clean.is_empty() {
            return None;
        }
        let root = self.root.clone();
        for candidate in [resolve(from_dir, &clean), resolve(&root, &clean)] {
            if !candidate.starts_with(&root) && !candidate.starts_with(from_dir) {
                continue;
            }
            if self.stat(&candidate).0 == 1 {
                return Some(candidate);
            }
        }
        self.index.get(&basename(&clean).to_lowercase()).and_then(|paths| paths.first().cloned())
    }

    /// What a resolved file gives the reader: its size; a picture's data URI; a canvas's text.
    fn take(&mut self, path: &str) {
        let (kind, size) = self.stat(path);
        if kind == 0 {
            return;
        }
        if let Some(mime) = image_type(path) {
            if size > IMAGE_LIMIT || self.images.contains_key(path) || self.picture_bytes + size > BUNDLE_PICTURES {
                return;
            }
            if let Ok(bytes) = std::fs::read(path) {
                self.picture_bytes += bytes.len() as u64;
                self.images.insert(path.to_string(), Value::from(format!("data:{mime};base64,{}", super::base64_encode(&bytes))));
            }
        } else if is_canvas(path) && !self.texts.contains_key(path) {
            if let Ok(text) = read_text(path) {
                self.texts.insert(path.to_string(), Value::from(text));
            }
        }
    }

    /// Every file a Markdown text at `path` may embed, gathered.
    fn embeds_of(&mut self, path: &str, text: &str) {
        let from_dir = dirname(path);
        for reference in references(text) {
            if let Some(found) = self.find_file(&reference, &from_dir) {
                self.take(&found);
            }
        }
    }

    fn add_text(&mut self, path: &str) {
        if self.texts.contains_key(path) {
            return;
        }
        if let Ok(text) = read_text(path) {
            if is_markdown(path) {
                self.embeds_of(path, &text);
            }
            self.texts.insert(path.to_string(), Value::from(text));
        }
    }

    /// The walk as the view's lister takes it: folders, Markdown, canvases and pictures only.
    fn scan_json(&self) -> Value {
        if self.dirs.is_empty() {
            return Value::Null;
        }
        let mut names = String::new();
        let mut stats = Vec::new();
        let mut children = Vec::new();
        let mut entry_at = vec![0usize];
        let mut listed = Vec::new();
        for dir in self.dirs {
            listed.push(u8::from(dir.listed));
            for entry in &dir.entries {
                if !(entry.stat == STAT_DIR || is_markdown(&entry.name) || is_canvas(&entry.name) || (entry.stat == STAT_FILE && wanted_in_index(&entry.name))) {
                    continue;
                }
                names.push_str(&entry.name);
                names.push('\0');
                stats.push(entry.stat);
                children.push(entry.child);
            }
            entry_at.push(stats.len());
        }
        json!({ "names": names, "stats": stats, "children": children, "entryAt": entry_at, "listed": listed })
    }

    fn bundle(self, kind: &str, path: &str, with_scan: bool) -> Value {
        let scan = if with_scan { self.scan_json() } else { Value::Null };
        json!({ "kind": kind, "path": path, "root": self.root, "scan": scan, "texts": self.texts, "pages": self.pages, "stats": self.stats, "images": self.images })
    }
}

/* ------------------------------------------------------------------ *
 * References a Markdown text may resolve (a superset of the script's)
 * ------------------------------------------------------------------ */

/// `decodeURI(value)`, or None where it throws.
fn decode_uri(value: &str) -> Option<String> {
    const RESERVED: &str = ";/?:@&=+$,#";
    let bytes = value.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let hex = |at: usize| -> Option<u8> {
        let pair = value.get(at + 1..at + 3)?;
        u8::from_str_radix(pair, 16).ok().filter(|_| pair.bytes().all(|c| c.is_ascii_hexdigit()))
    };
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] != b'%' {
            out.push(bytes[i]);
            i += 1;
            continue;
        }
        let first = hex(i)?;
        if first < 0x80 {
            if RESERVED.as_bytes().contains(&first) {
                out.extend_from_slice(&bytes[i..i + 3]);
            } else {
                out.push(first);
            }
            i += 3;
            continue;
        }
        let count = match first {
            0xC2..=0xDF => 2,
            0xE0..=0xEF => 3,
            0xF0..=0xF4 => 4,
            _ => return None,
        };
        let mut sequence = vec![first];
        let mut at = i + 3;
        for _ in 1..count {
            if bytes.get(at) != Some(&b'%') {
                return None;
            }
            sequence.push(hex(at)?);
            at += 3;
        }
        std::str::from_utf8(&sequence).ok()?;
        out.extend_from_slice(&sequence);
        i = at;
    }
    String::from_utf8(out).ok()
}

/// The common HTML entities (`decodeEntities`), for `<img src>` values.
fn decode_entities(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    let mut rest = value;
    while let Some(at) = rest.find('&') {
        out.push_str(&rest[..at]);
        let tail = &rest[at..];
        let end = tail.find(';').filter(|end| *end <= 10);
        let decoded = end.and_then(|end| {
            let name = &tail[1..end];
            let c = match name {
                "amp" => Some('&'),
                "lt" => Some('<'),
                "gt" => Some('>'),
                "quot" => Some('"'),
                "apos" | "#39" => Some('\''),
                "nbsp" => Some('\u{a0}'),
                _ if name.starts_with("#x") || name.starts_with("#X") => u32::from_str_radix(&name[2..], 16).ok().and_then(char::from_u32),
                _ if name.starts_with('#') => name[1..].parse::<u32>().ok().and_then(char::from_u32),
                _ => None,
            };
            c.map(|c| (c, end))
        });
        match decoded {
            Some((c, end)) => {
                out.push(c);
                rest = &tail[end + 1..];
            }
            None => {
                out.push('&');
                rest = &tail[1..];
            }
        }
    }
    out.push_str(rest);
    out
}

fn push_variants(out: &mut Vec<String>, value: &str) {
    let trimmed = crate::js::trim(value);
    for candidate in [trimmed.to_string(), decode_uri(trimmed).unwrap_or_default()] {
        if !candidate.is_empty() && !out.contains(&candidate) {
            out.push(candidate);
        }
    }
}

/// Every reference the script's Markdown reader might hand `resolveAttachment` or `resolveCanvas`, and then some.
pub fn references(text: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    // `![[name|size]]`
    let mut rest = text;
    while let Some(at) = rest.find("![[") {
        let inner = &rest[at + 3..];
        let end = inner.find(']').unwrap_or(inner.len());
        let reference = inner[..end].split('|').next().unwrap_or("");
        push_variants(&mut out, reference);
        rest = &inner[end.min(inner.len())..];
    }
    // `![alt](<url> "title")`, in a line or in a table cell
    let mut rest = text;
    while let Some(at) = rest.find("](") {
        let inner = &rest[at + 2..];
        let end = inner.find(')').unwrap_or(inner.len());
        let raw = inner[..end].trim_start_matches(|c: char| crate::js::is_js_space(c));
        let raw = raw.strip_prefix('<').unwrap_or(raw);
        let whole = crate::js::trim(raw);
        let whole = whole.strip_suffix('>').unwrap_or(whole);
        push_variants(&mut out, whole);
        if let Some(title) = whole.find(" \"").or_else(|| whole.find("\t\"")) {
            let before = crate::js::trim(&whole[..title]);
            push_variants(&mut out, before.strip_suffix('>').unwrap_or(before));
        }
        if let Some(space) = whole.find(|c: char| crate::js::is_js_space(c) || c == '>') {
            push_variants(&mut out, &whole[..space]);
        }
        rest = &inner[end.min(inner.len())..];
    }
    // `<img src="…">`
    let lower = text.to_ascii_lowercase();
    let mut from = 0;
    while let Some(at) = lower[from..].find("src") {
        let start = from + at + 3;
        from = start;
        let after = &text[start..];
        let after_trim = after.trim_start();
        let Some(value) = after_trim.strip_prefix('=') else { continue };
        let value = value.trim_start();
        let raw = if let Some(quoted) = value.strip_prefix('"') {
            &quoted[..quoted.find('"').unwrap_or(quoted.len())]
        } else if let Some(quoted) = value.strip_prefix('\'') {
            &quoted[..quoted.find('\'').unwrap_or(quoted.len())]
        } else {
            &value[..value.find(|c: char| c.is_whitespace() || c == '>').unwrap_or(value.len())]
        };
        let decoded = decode_entities(raw);
        push_variants(&mut out, &decoded);
        push_variants(&mut out, raw);
    }
    out
}

/* ------------------------------------------------------------------ *
 * The three kinds
 * ------------------------------------------------------------------ */

/// One `.md` file: its text, the walk of its folder (for the pictures it embeds), what it embeds.
pub fn markdown_bundle(full: &str) -> Result<Value, String> {
    let text = read_text(full)?;
    let root = dirname(full);
    let dirs = walk::scan(Path::new(&root), walk::MODE_ALL);
    let mut gather = Gather::new(&root, &dirs);
    gather.embeds_of(full, &text);
    gather.texts.insert(full.to_string(), Value::from(text));
    Ok(gather.bundle("markdown", full, true))
}

/// One `.canvas` file: its text, and whether it reads.
pub fn canvas_bundle(full: &str) -> Result<(Value, bool), String> {
    let text = read_text(full)?;
    let reads = canvas_reads(&text);
    let dirs: Vec<Dir> = Vec::new();
    let mut gather = Gather::new(&dirname(full), &dirs);
    gather.texts.insert(full.to_string(), Value::from(text));
    Ok((gather.bundle("canvas", full, false), reads))
}

/// What the lister's walk meets: Markdown (path, title), folder notes beside their folder (path,
/// folder), canvases, and the folder notes it asks about inside each folder.
#[derive(Default)]
struct Found {
    markdown: Vec<(String, String)>,
    folder_notes: Vec<(String, String)>,
    canvases: Vec<String>,
    insides: Vec<String>,
}

/// The lister's walk: depth first in the collator's order, each folder once, under the path it is first met by.
fn visit(dirs: &[Dir], d: usize, dir: &str, seen: &mut HashSet<usize>, found: &mut Found) {
    if !seen.insert(d) || !dirs[d].listed {
        return;
    }
    let mut entries: Vec<&walk::Entry> = dirs[d].entries.iter().filter(|e| e.stat == STAT_DIR || is_markdown(&e.name) || is_canvas(&e.name)).collect();
    entries.sort_by(|a, b| name_order(&a.name, &b.name));
    let folders: Vec<&str> = entries.iter().filter(|e| e.stat == STAT_DIR).map(|e| e.name.as_str()).collect();
    for entry in &entries {
        let full = join(dir, &entry.name);
        if entry.stat == STAT_DIR {
            for ext in [".md", ".markdown"] {
                found.insides.push(join(&full, &format!("{}{ext}", entry.name)));
            }
            if entry.child >= 0 {
                visit(dirs, entry.child as usize, &full, seen, found);
            }
        } else if is_markdown(&entry.name) {
            let title = stem(&entry.name);
            // A folder note beside its folder is read under the folder's name.
            if let Some(folder) = folders.iter().find(|folder| folder.to_lowercase() == title.to_lowercase() && **folder != title) {
                found.folder_notes.push((full.clone(), folder.to_string()));
            }
            found.markdown.push((full, title));
        } else if is_canvas(&entry.name) {
            found.canvases.push(full);
        }
    }
}

/// A folder: the walk, the Markdown read natively, the rest's texts, what they embed; and whether
/// the import will find a page in it (the reader throws "has no Markdown notes in it" otherwise).
pub fn folder_bundle(root: &str) -> (Value, bool) {
    let dirs = walk::scan(Path::new(root), walk::MODE_ALL);
    let mut gather = Gather::new(root, &dirs);
    // The lister's walk: depth first in the collator's order, each folder once, under the path it is first met by.
    let mut found = Found::default();
    if !dirs.is_empty() {
        let mut seen: HashSet<usize> = HashSet::new();
        visit(&dirs, 0, root, &mut seen, &mut found);
    }
    let Found { markdown, folder_notes, canvases, insides } = found;
    // The folder notes inside folders (`Folder/Folder.md`): the reader asks whether they exist.
    for path in &insides {
        gather.stat(path);
    }
    let paths: Vec<String> = markdown.iter().map(|(path, _)| path.clone()).collect();
    let titles: Vec<String> = markdown.iter().map(|(_, title)| title.clone()).collect();
    let pages = crate::markdown::import::read_markdown_pages(paths.clone(), titles.clone());
    let mut readable = false;
    for ((path, title), page) in markdown.iter().zip(pages) {
        if page.is_empty() {
            gather.add_text(path);
            readable |= gather.texts.contains_key(path);
        } else {
            gather.pages.insert(path.clone(), json!([title, page]));
            readable = true;
        }
    }
    for (path, _) in &folder_notes {
        gather.add_text(path);
    }
    for path in &canvases {
        gather.add_text(path);
        readable |= gather.texts.get(path).and_then(Value::as_str).is_some_and(canvas_reads);
    }
    (gather.bundle("folder", root, true), readable)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decode_uri_as_javascript() {
        assert_eq!(decode_uri("a%20b").as_deref(), Some("a b"));
        assert_eq!(decode_uri("a%2Fb%23c").as_deref(), Some("a%2Fb%23c"));
        assert_eq!(decode_uri("%C3%A9t%C3%A9").as_deref(), Some("été"));
        assert_eq!(decode_uri("100%"), None);
        assert_eq!(decode_uri("%E9"), None);
    }

    #[test]
    fn references_cover_the_script_s_forms() {
        let found = references("![[pic one.png|200]]\n\n![alt](<img/a b.png> \"title\")\n| ![x](cell%20y.png) |\n<p><img alt=\"\" SRC='p&amp;q.svg' width=3></p>\n![[board.canvas]]");
        for wanted in ["pic one.png", "img/a b.png", "cell y.png", "cell%20y.png", "p&q.svg", "board.canvas"] {
            assert!(found.iter().any(|f| f == wanted), "{wanted} in {found:?}");
        }
    }

    #[test]
    fn stems_and_kinds() {
        assert_eq!(stem("/a/Note.MD"), "Note");
        assert_eq!(stem("/a/x.markdown"), "x");
        assert_eq!(stem("/a/b.canvas"), "b");
        assert!(canvas_reads("{\"nodes\":[]}"));
        assert!(!canvas_reads("[]"));
        assert!(!canvas_reads("{ nope"));
    }
}
