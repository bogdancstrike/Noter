//! What the workspace store keeps of a note (`shared/workspaceindex.ts`
//! `NoteEntry`, `PageEntry`, `PageLink`; `shared/search.ts` `NoteOutline`)
//! and the small helpers of those modules that must match JavaScript to
//! the letter: node ids (`refKey`), `lower`, `stemOf`, `mentionPrefixes`,
//! local days (`dayOf`, `dayTime`) and the pages' dates (`datePage`).

use crate::markdown::js::trim;
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// `NoteKey`: a note by its file, and by its session id while it is open.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NoteKey {
    #[serde(default)]
    pub path: Option<String>,
    #[serde(default, deserialize_with = "string_or_empty")]
    pub note_id: String,
}

fn string_or_empty<'de, D: serde::Deserializer<'de>>(d: D) -> Result<String, D::Error> {
    Ok(Option::<String>::deserialize(d)?.unwrap_or_default())
}

/// Paths compare with forward slashes (itemref.ts `normPath`).
pub fn norm_path(path: &str) -> String {
    path.replace('\\', "/")
}

/// itemref.ts `sameNote`.
pub fn same_note(a: &NoteKey, b: &NoteKey) -> bool {
    if !a.note_id.is_empty() && !b.note_id.is_empty() && a.note_id == b.note_id {
        return true;
    }
    matches!((&a.path, &b.path), (Some(x), Some(y)) if !x.is_empty() && !y.is_empty() && norm_path(x) == norm_path(y))
}

fn note_key_string(note: &NoteKey) -> String {
    if !note.note_id.is_empty() {
        format!("id:{}", note.note_id)
    } else {
        format!("path:{}", norm_path(note.path.as_deref().unwrap_or("")))
    }
}

/// `pageNodeId`: the `refKey` of a page ref.
pub fn page_node_id(note: &NoteKey, page_id: &str) -> String {
    format!("page|{}|{page_id}", note_key_string(note))
}

/// `noteGroupId`: the `refKey` of a note ref.
pub fn note_group_id(note: &NoteKey) -> String {
    format!("note|{}", note_key_string(note))
}

/// `blockNodeId`.
pub fn block_node_id(note: &NoteKey, page_id: &str, block_id: &str) -> String {
    format!("block|{}|{page_id}|{block_id}", note_key_string(note))
}

/// `tagNodeId` (graphmodel.ts).
pub fn tag_node_id(key: &str) -> String {
    format!("tag:{key}")
}

/// `lower`: trimmed, lower case (JavaScript's `trim` and `toLowerCase`).
pub fn lower(text: &str) -> String {
    trim(text).to_lowercase()
}

/// `stemOf` of workspaceindex.ts: a file's name without Noter's extensions; "" for none.
pub fn stem_of(path: Option<&str>) -> String {
    match path {
        Some(path) if !path.is_empty() => crate::markdown::entry::stem_of(path),
        _ => String::new(),
    }
}

/// Where a link goes, as written (`PageTarget`).
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Target {
    #[serde(rename_all = "camelCase")]
    Page { page_id: String },
    #[serde(rename_all = "camelCase")]
    File {
        path: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        page_id: Option<String>,
    },
    Wiki {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        note: Option<String>,
        page: String,
    },
    Mention { text: String },
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageLink {
    pub to: Target,
    pub block_id: String,
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub item: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Heading {
    pub block_id: String,
    pub text: String,
    #[serde(default)]
    pub level: Value,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Feature {
    pub block_id: String,
    pub kind: String,
    pub title: String,
    pub items: f64,
}

/// `PageEntry`, less `note` (its note's) and `properties` (read for the dates, then let go), as
/// the readers give it and the index on disk keeps it; held packed (`PageEntry`).
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageWire {
    pub page_id: String,
    pub title: String,
    pub trail: Vec<String>,
    pub parent_id: Option<String>,
    pub level: f64,
    pub folder: bool,
    pub tags: Vec<String>,
    #[serde(default, skip_serializing)]
    pub properties: Option<serde_json::Map<String, Value>>,
    pub headings: Vec<Heading>,
    pub block_ids: Vec<String>,
    pub links: Vec<PageLink>,
    pub mentions: Vec<PageLink>,
    pub embeds: Vec<PageLink>,
    pub features: Vec<Feature>,
    #[serde(default)]
    pub created: String,
    #[serde(default)]
    pub updated: String,
    /// The created day came from a property (else the file's day).
    #[serde(default)]
    pub created_from_property: bool,
}

/* ------------------------------------------------------------------ *
 * A page as the store holds it: every string of the page in one
 * buffer (the same string kept once), the lists as spans into it.
 * A vault's pages hold mostly short strings (block ids, link texts,
 * tags): kept one allocation each they cost several times their bytes.
 * ------------------------------------------------------------------ */

/// A piece of a page's text; `NONE` for a string that is not there.
#[derive(Clone, Copy, Debug, PartialEq)]
struct Span {
    at: u32,
    len: u32,
}

const NONE: Span = Span { at: u32::MAX, len: 0 };

#[derive(Clone, Copy, Debug)]
enum Kind {
    Page,
    File,
    Wiki,
    Mention,
}

/// A link as held: what it goes to (`a`, `b` as `Target`'s fields), its block, text and item.
#[derive(Clone, Debug)]
struct Link {
    kind: Kind,
    a: Span,
    b: Span,
    block: Span,
    text: Span,
    item: Span,
}

#[derive(Clone, Debug)]
struct PackedHeading {
    block: Span,
    text: Span,
    level: Value,
}

#[derive(Clone, Debug)]
struct PackedFeature {
    block: Span,
    kind: Span,
    title: Span,
    items: f64,
}

/// Where a link goes, borrowed from a page (`Target`'s fields).
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum TargetRef<'a> {
    Page { page_id: &'a str },
    File { path: &'a str, page_id: Option<&'a str> },
    Wiki { note: Option<&'a str>, page: &'a str },
    Mention { text: &'a str },
}

/// A link of a page, borrowed.
#[derive(Clone, Copy, Debug)]
pub struct LinkRef<'a> {
    pub to: TargetRef<'a>,
    pub block_id: &'a str,
    pub text: &'a str,
    pub item: Option<&'a str>,
}

/// A heading of a page, borrowed.
pub struct HeadingRef<'a> {
    pub block_id: &'a str,
    pub text: &'a str,
    pub level: &'a Value,
}

/// A feature block of a page, borrowed.
pub struct FeatureRef<'a> {
    pub block_id: &'a str,
    pub kind: &'a str,
    pub title: &'a str,
    pub items: f64,
}

/// A page of a note as the store holds it (`PageWire`, packed).
#[derive(Clone, Debug)]
pub struct PageEntry {
    text: Box<str>,
    page_id: Span,
    title: Span,
    parent_id: Span,
    created: Span,
    updated: Span,
    pub level: f64,
    pub folder: bool,
    /// The created day came from a property (else the file's day).
    pub created_from_property: bool,
    trail: Box<[Span]>,
    tags: Box<[Span]>,
    block_ids: Box<[Span]>,
    headings: Box<[PackedHeading]>,
    /// Links, then mentions, then embeds; `ends` closes the first two.
    links: Box<[Link]>,
    ends: [u32; 2],
    features: Box<[PackedFeature]>,
}

/// Packs a page's strings, each distinct one once.
struct Packer<'w> {
    text: String,
    seen: rustc_hash::FxHashMap<&'w str, Span>,
}

impl<'w> Packer<'w> {
    fn put(&mut self, s: &'w str) -> Span {
        if let Some(&span) = self.seen.get(s) {
            return span;
        }
        let span = Span { at: self.text.len() as u32, len: s.len() as u32 };
        self.text.push_str(s);
        self.seen.insert(s, span);
        span
    }

    fn opt(&mut self, s: Option<&'w str>) -> Span {
        s.map_or(NONE, |s| self.put(s))
    }

    fn link(&mut self, link: &'w PageLink) -> Link {
        let (kind, a, b) = match &link.to {
            Target::Page { page_id } => (Kind::Page, self.put(page_id), NONE),
            Target::File { path, page_id } => (Kind::File, self.put(path), self.opt(page_id.as_deref())),
            Target::Wiki { note, page } => (Kind::Wiki, self.opt(note.as_deref()), self.put(page)),
            Target::Mention { text } => (Kind::Mention, self.put(text), NONE),
        };
        Link { kind, a, b, block: self.put(&link.block_id), text: self.put(&link.text), item: self.opt(link.item.as_deref()) }
    }
}

impl From<PageWire> for PageEntry {
    fn from(wire: PageWire) -> PageEntry {
        PageEntry::pack(&wire)
    }
}

impl PageEntry {
    pub fn pack(w: &PageWire) -> PageEntry {
        let mut p = Packer { text: String::new(), seen: Default::default() };
        let page_id = p.put(&w.page_id);
        let title = p.put(&w.title);
        let parent_id = p.opt(w.parent_id.as_deref());
        let created = p.put(&w.created);
        let updated = p.put(&w.updated);
        let trail = w.trail.iter().map(|t| p.put(t)).collect();
        let tags = w.tags.iter().map(|t| p.put(t)).collect();
        let block_ids = w.block_ids.iter().map(|b| p.put(b)).collect();
        let headings = w.headings.iter().map(|h| PackedHeading { block: p.put(&h.block_id), text: p.put(&h.text), level: h.level.clone() }).collect();
        let mut links: Vec<Link> = Vec::with_capacity(w.links.len() + w.mentions.len() + w.embeds.len());
        links.extend(w.links.iter().map(|l| p.link(l)));
        let first = links.len() as u32;
        links.extend(w.mentions.iter().map(|l| p.link(l)));
        let second = links.len() as u32;
        links.extend(w.embeds.iter().map(|l| p.link(l)));
        let features = w.features.iter().map(|f| PackedFeature { block: p.put(&f.block_id), kind: p.put(&f.kind), title: p.put(&f.title), items: f.items }).collect();
        PageEntry {
            text: p.text.into_boxed_str(),
            page_id,
            title,
            parent_id,
            created,
            updated,
            level: w.level,
            folder: w.folder,
            created_from_property: w.created_from_property,
            trail,
            tags,
            block_ids,
            headings,
            links: links.into_boxed_slice(),
            ends: [first, second],
            features,
        }
    }

    fn get(&self, span: Span) -> &str {
        &self.text[span.at as usize..(span.at + span.len) as usize]
    }

    fn opt(&self, span: Span) -> Option<&str> {
        (span != NONE).then(|| self.get(span))
    }

    pub fn page_id(&self) -> &str {
        self.get(self.page_id)
    }

    pub fn title(&self) -> &str {
        self.get(self.title)
    }

    pub fn parent_id(&self) -> Option<&str> {
        self.opt(self.parent_id)
    }

    pub fn created(&self) -> &str {
        self.get(self.created)
    }

    pub fn updated(&self) -> &str {
        self.get(self.updated)
    }

    pub fn trail(&self) -> impl ExactSizeIterator<Item = &str> + '_ {
        self.trail.iter().map(|&s| self.get(s))
    }

    pub fn tags(&self) -> impl ExactSizeIterator<Item = &str> + '_ {
        self.tags.iter().map(|&s| self.get(s))
    }

    pub fn has_tags(&self) -> bool {
        !self.tags.is_empty()
    }

    pub fn block_ids(&self) -> impl ExactSizeIterator<Item = &str> + '_ {
        self.block_ids.iter().map(|&s| self.get(s))
    }

    pub fn headings(&self) -> impl ExactSizeIterator<Item = HeadingRef<'_>> + '_ {
        self.headings.iter().map(|h| HeadingRef { block_id: self.get(h.block), text: self.get(h.text), level: &h.level })
    }

    pub fn features(&self) -> impl ExactSizeIterator<Item = FeatureRef<'_>> + '_ {
        self.features.iter().map(|f| FeatureRef { block_id: self.get(f.block), kind: self.get(f.kind), title: self.get(f.title), items: f.items })
    }

    fn link(&self, link: &Link) -> LinkRef<'_> {
        let to = match link.kind {
            Kind::Page => TargetRef::Page { page_id: self.get(link.a) },
            Kind::File => TargetRef::File { path: self.get(link.a), page_id: self.opt(link.b) },
            Kind::Wiki => TargetRef::Wiki { note: self.opt(link.a), page: self.get(link.b) },
            Kind::Mention => TargetRef::Mention { text: self.get(link.a) },
        };
        LinkRef { to, block_id: self.get(link.block), text: self.get(link.text), item: self.opt(link.item) }
    }

    /// Links (0), mentions (1) or embeds (2).
    pub fn group(&self, group: usize) -> impl ExactSizeIterator<Item = LinkRef<'_>> + '_ {
        let [first, second] = self.ends.map(|e| e as usize);
        let range = match group {
            0 => 0..first,
            1 => first..second,
            _ => second..self.links.len(),
        };
        self.links[range].iter().map(|l| self.link(l))
    }

    pub fn links(&self) -> impl ExactSizeIterator<Item = LinkRef<'_>> + '_ {
        self.group(0)
    }

    pub fn mentions(&self) -> impl ExactSizeIterator<Item = LinkRef<'_>> + '_ {
        self.group(1)
    }

    pub fn embeds(&self) -> impl ExactSizeIterator<Item = LinkRef<'_>> + '_ {
        self.group(2)
    }

    /// Back to the wire form (the index on disk).
    pub fn to_wire(&self) -> PageWire {
        let owned = |l: LinkRef<'_>| PageLink {
            to: match l.to {
                TargetRef::Page { page_id } => Target::Page { page_id: page_id.to_owned() },
                TargetRef::File { path, page_id } => Target::File { path: path.to_owned(), page_id: page_id.map(str::to_owned) },
                TargetRef::Wiki { note, page } => Target::Wiki { note: note.map(str::to_owned), page: page.to_owned() },
                TargetRef::Mention { text } => Target::Mention { text: text.to_owned() },
            },
            block_id: l.block_id.to_owned(),
            text: l.text.to_owned(),
            item: l.item.map(str::to_owned),
        };
        PageWire {
            page_id: self.page_id().to_owned(),
            title: self.title().to_owned(),
            trail: self.trail().map(str::to_owned).collect(),
            parent_id: self.parent_id().map(str::to_owned),
            level: self.level,
            folder: self.folder,
            tags: self.tags().map(str::to_owned).collect(),
            properties: None,
            headings: self.headings().map(|h| Heading { block_id: h.block_id.to_owned(), text: h.text.to_owned(), level: h.level.clone() }).collect(),
            block_ids: self.block_ids().map(str::to_owned).collect(),
            links: self.links().map(owned).collect(),
            mentions: self.mentions().map(owned).collect(),
            embeds: self.embeds().map(owned).collect(),
            features: self.features().map(|f| Feature { block_id: f.block_id.to_owned(), kind: f.kind.to_owned(), title: f.title.to_owned(), items: f.items }).collect(),
            created: self.created().to_owned(),
            updated: self.updated().to_owned(),
            created_from_property: self.created_from_property,
        }
    }
}

impl Serialize for PageEntry {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        self.to_wire().serialize(s)
    }
}

impl<'de> Deserialize<'de> for PageEntry {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<PageEntry, D::Error> {
        PageWire::deserialize(d).map(|w| PageEntry::pack(&w))
    }
}

/// `NoteEntry`.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteEntry {
    pub note: NoteKey,
    pub title: String,
    pub path: Option<String>,
    pub mtime: f64,
    pub size: f64,
    pub pages: Vec<PageEntry>,
}

/// `NoteOutline`: what result rows read of a note.
#[derive(Clone, Debug, Serialize, Deserialize, Default)]
pub struct Outline {
    pub title: String,
    pub pages: Vec<OutlinePage>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct OutlinePage {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub level: Value,
}

/// What the readers (note/index.rs, markdown/) give for one note.
#[derive(Deserialize)]
pub struct ReadNote {
    pub outline: Outline,
    pub title: String,
    pub pages: Vec<PageWire>,
}

/* ------------------------------------------------------------------ *
 * Days
 * ------------------------------------------------------------------ */

fn local_tm(ms: f64) -> Option<libc::tm> {
    if !ms.is_finite() {
        return None;
    }
    let secs = (ms / 1000.0).floor() as libc::time_t;
    // SAFETY: localtime_r fills the struct given; both live for the call.
    unsafe {
        let mut tm: libc::tm = std::mem::zeroed();
        #[cfg(unix)]
        let filled = !libc::localtime_r(&secs, &mut tm).is_null();
        #[cfg(windows)]
        let filled = libc::localtime_s(&mut tm, &secs) == 0;
        filled.then_some(tm)
    }
}

/// `dayOf`: a time as a local day, `YYYY-MM-DD`.
pub fn day_of(ms: f64) -> String {
    match local_tm(ms) {
        Some(tm) => format!("{}-{:02}-{:02}", tm.tm_year as i64 + 1900, tm.tm_mon + 1, tm.tm_mday),
        None => "NaN-NaN-NaN".into(),
    }
}

/// Reads the time zone again (`TZ` may have changed since the process started: a test runner sets it).
pub fn sync_time_zone() {
    extern "C" {
        #[cfg_attr(windows, link_name = "_tzset")]
        fn tzset();
    }
    // SAFETY: tzset only reads the environment and sets libc's zone globals.
    unsafe { tzset() }
}

#[cfg(unix)]
use libc::mktime;
#[cfg(windows)]
extern "C" {
    /// The C runtime's; the libc crate leaves it out on Windows. Days before 1970 it does not know.
    #[link_name = "_mktime64"]
    fn mktime(tm: *mut libc::tm) -> libc::time_t;
}

/// `new Date(y, m - 1, d).getTime()`: local midnight (dates roll over as JavaScript's do).
pub fn local_midnight(y: i64, m: i64, d: i64) -> f64 {
    // SAFETY: mktime reads and normalises the struct given.
    unsafe {
        let mut tm: libc::tm = std::mem::zeroed();
        tm.tm_year = (y - 1900) as libc::c_int;
        tm.tm_mon = (m - 1) as libc::c_int;
        tm.tm_mday = d as libc::c_int;
        tm.tm_isdst = -1;
        let t = mktime(&mut tm);
        if t == -1 && !(tm.tm_year == 69 && tm.tm_mon == 11 && tm.tm_mday == 31) {
            return f64::NAN;
        }
        t as f64 * 1000.0
    }
}

/// `dayTime`: a `YYYY-MM-DD` day's local midnight, NaN for none.
pub fn day_time(day: &str) -> f64 {
    if day.is_empty() {
        return f64::NAN;
    }
    let parts: Vec<f64> = day.split('-').map(|p| if p.is_empty() { 0.0 } else { p.parse::<f64>().unwrap_or(f64::NAN) }).collect();
    let get = |i: usize| parts.get(i).copied().unwrap_or(f64::NAN);
    let (y, m, d) = (get(0), get(1), get(2));
    if !y.is_finite() || !m.is_finite() || !d.is_finite() {
        return f64::NAN;
    }
    local_midnight(y as i64, m as i64, d as i64)
}

const MONTHS: [&str; 12] = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/// The common shapes of `Date.parse` that are not ISO (those are read before it is asked):
/// `March 7, 2024`, `7 Mar 2024`, `Thu, 07 Mar 2024 10:00`, `2024/03/07`, `3/7/2024`, each
/// maybe with a time. The local day, or None where JavaScript gives NaN (or a shape this
/// does not read).
fn parse_date_day(text: &str) -> Option<String> {
    let lower = text.to_ascii_lowercase();
    let tokens: Vec<&str> = lower.split(|c: char| c.is_whitespace() || c == ',').filter(|t| !t.is_empty()).collect();
    let mut month: Option<i64> = None;
    let mut numbers: Vec<i64> = Vec::new();
    let mut slashed: Option<Vec<i64>> = None;
    for token in &tokens {
        if token.contains(':') {
            continue; // a time of day
        }
        if token.contains('/') {
            let parts: Option<Vec<i64>> = token.split('/').map(|p| p.parse().ok()).collect();
            slashed = Some(parts?);
            continue;
        }
        if let Ok(n) = token.parse::<i64>() {
            numbers.push(n);
            continue;
        }
        let word = token.trim_end_matches('.');
        if let Some(at) = MONTHS.iter().position(|m| word.starts_with(m)) {
            month = Some(at as i64 + 1);
            continue;
        }
        if ["mon", "tue", "wed", "thu", "fri", "sat", "sun", "am", "pm", "gmt", "utc", "z"].iter().any(|w| word.starts_with(w)) {
            continue;
        }
        if word.starts_with('+') || word.starts_with('-') {
            continue;
        }
        return None;
    }
    let (y, m, d) = if let Some(parts) = slashed {
        match parts.as_slice() {
            [y, m, d] if *y > 31 => (*y, *m, *d),
            [m, d, y] => (if *y < 50 { y + 2000 } else if *y < 100 { y + 1900 } else { *y }, *m, *d),
            _ => return None,
        }
    } else {
        let month = month?;
        let (d, y) = match numbers.as_slice() {
            [a, b] if *a > 31 => (*b, *a),
            [a, b] => (*a, *b),
            _ => return None,
        };
        (y, month, d)
    };
    if !(1..=12).contains(&m) || !(1..=31).contains(&d) {
        return None;
    }
    let ms = local_midnight(y, m, d);
    ms.is_finite().then(|| day_of(ms))
}

/// `dayOfValue`: a property value as a day, or None when it does not read as a date.
fn day_of_value(value: Option<&Value>) -> Option<String> {
    let Some(Value::String(text)) = value else { return None };
    let text = trim(text);
    if text.is_empty() {
        return None;
    }
    let b = text.as_bytes();
    if b.len() >= 10 && b[..4].iter().all(u8::is_ascii_digit) && b[4] == b'-' && b[5..7].iter().all(u8::is_ascii_digit) && b[7] == b'-' && b[8..10].iter().all(u8::is_ascii_digit) {
        return Some(text[..10].to_owned());
    }
    parse_date_day(text)
}

const CREATED_KEYS: [&str; 3] = ["created", "date", "created at"];
const UPDATED_KEYS: [&str; 4] = ["updated", "modified", "updated at", "last modified"];

fn date_property(properties: Option<&serde_json::Map<String, Value>>, keys: &[&str]) -> Option<String> {
    let properties = properties?;
    keys.iter().find_map(|key| day_of_value(properties.get(*key)))
}

/// `datePage`: a page's dates from its properties, else the file's day.
pub fn date_page(page: &mut PageWire, file_day: &str) {
    let created = date_property(page.properties.as_ref(), &CREATED_KEYS);
    let updated = date_property(page.properties.as_ref(), &UPDATED_KEYS);
    page.created_from_property = created.is_some();
    page.created = created.unwrap_or_else(|| file_day.to_owned());
    page.updated = updated.unwrap_or_else(|| file_day.to_owned());
    page.properties = None;
}

/* ------------------------------------------------------------------ *
 * Mentions
 * ------------------------------------------------------------------ */

fn title_end(unit: u16) -> bool {
    let Some(ch) = char::from_u32(unit as u32) else { return false };
    crate::markdown::js::is_ws(ch) || matches!(ch, '.' | ',' | ';' | ':' | '!' | '?' | ')' | ']' | '}' | '"' | '\'' | '\u{2026}')
}

/// `mentionPrefixes`: the titles a plain-text mention may name, longest first.
pub fn mention_prefixes(text: &str) -> Vec<String> {
    // `text.replace(/\s+/g, " ").slice(0, 60)`, in UTF-16 units.
    let mut clean: Vec<u16> = Vec::new();
    let mut space = false;
    for ch in text.chars() {
        if crate::markdown::js::is_ws(ch) {
            if !space {
                clean.push(b' ' as u16);
            }
            space = true;
            continue;
        }
        space = false;
        let mut buf = [0u16; 2];
        clean.extend_from_slice(ch.encode_utf16(&mut buf));
    }
    clean.truncate(60);
    let mut out: Vec<String> = Vec::new();
    let len = clean.len();
    for end in (1..=len).rev() {
        if end < len && !title_end(clean[end]) {
            continue;
        }
        let prefix = String::from_utf16_lossy(&clean[..end]);
        let prefix = trim(&prefix);
        if !prefix.is_empty() && !out.iter().any(|known| known == prefix) {
            out.push(prefix.to_owned());
        }
    }
    out
}

/// What `Number(x)` prints as JSON for a level and the like (`1`, not `1.0`).
pub fn num(n: f64) -> Value {
    if n.fract() == 0.0 && n.abs() < 9.0e15 {
        Value::from(n as i64)
    } else {
        serde_json::Number::from_f64(n).map_or(Value::Null, Value::Number)
    }
}

/// A JSON object of values already made, moved in (`json!` would copy each one).
pub fn obj<const N: usize>(fields: [(&str, serde_json::Value); N]) -> serde_json::Value {
    serde_json::Value::Object(fields.into_iter().map(|(k, v)| (k.to_owned(), v)).collect())
}
