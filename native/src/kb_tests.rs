//! Unit tests of the knowledge base's link resolution (`cargo test`);
//! src/shared/workspaceindex.native.test.ts holds it to the TypeScript
//! build on generated vaults as well.
use crate::kb::*;

/// A tiny builder: strings are interned as they come.
struct Vault {
    strings: Interner,
    notes: Vec<Option<Note>>,
}

impl Vault {
    fn new() -> Self {
        Vault { strings: Interner::default(), notes: Vec::new() }
    }
    fn s(&mut self, text: &str) -> u32 {
        self.strings.intern(text)
    }
    fn note(&mut self, path: Option<&str>, names: &[&str], pages: Vec<Page>) -> u32 {
        let note = Note { path: path.map(|p| self.s(p)), names: names.iter().map(|n| self.s(n)).collect(), pages };
        self.notes.push(Some(note));
        (self.notes.len() - 1) as u32
    }
    fn page(&mut self, id: &str, title: &str, headings: &[&str], links: Vec<Target>, mentions: Vec<Target>) -> Page {
        Page { id: self.s(id), title: self.s(title), headings: headings.iter().map(|h| self.s(h)).collect(), groups: [links, Vec::new(), mentions] }
    }
}

/// Every page is its own site, in order.
fn build(v: &Vault, order: &[u32]) -> (Lookups, Edges) {
    let l = Lookups::build(&v.notes, order);
    let n = l.page_at.len();
    let site_of: Vec<u32> = (0..n as u32).collect();
    let e = edges(&v.notes, &l, &site_of, n);
    (l, e)
}

fn pairs(e: &Edges) -> Vec<(u32, u32, u8)> {
    (0..e.from.len()).map(|i| (e.from[i], e.to[i], e.kind[i])).collect()
}

#[test]
fn page_links_stay_in_their_note_and_self_links_are_dropped() {
    let mut v = Vault::new();
    let (p1, p2) = (v.s("p1"), v.s("p2"));
    let a1 = v.page("p1", "a", &[], vec![Target::Page(p2), Target::Page(p1)], vec![]);
    let a2 = v.page("p2", "b", &[], vec![], vec![]);
    v.note(Some("/a.md"), &["a"], vec![a1, a2]);
    let b1 = v.page("p1", "c", &[], vec![Target::Page(p2)], vec![]);
    v.note(Some("/b.md"), &["b"], vec![b1]);
    let (_, e) = build(&v, &[0, 1]);
    assert_eq!(pairs(&e), vec![(0, 1, 0)]);
    // b's p2 does not exist in b: unresolved.
    assert_eq!(e.unresolved, vec![0, 0, 1]);
}

#[test]
fn file_links_go_to_the_named_page_or_the_first() {
    let mut v = Vault::new();
    let (path, p2, nope) = (v.s("/x.md"), v.s("p2"), v.s("nope"));
    let x1 = v.page("p1", "x one", &[], vec![], vec![]);
    let x2 = v.page("p2", "x two", &[], vec![], vec![]);
    v.note(Some("/x.md"), &["x"], vec![x1, x2]);
    let y = v.page("p1", "y", &[], vec![Target::File(path, Some(p2)), Target::File(path, Some(nope)), Target::File(path, None)], vec![]);
    v.note(Some("/y.md"), &["y"], vec![y]);
    let (_, e) = build(&v, &[0, 1]);
    assert_eq!(pairs(&e), vec![(2, 1, 0), (2, 0, 0)]);
}

#[test]
fn wikilinks_prefer_this_note_then_a_note_of_that_name_then_any_page_title() {
    let mut v = Vault::new();
    let (topic, other, sub) = (v.s("topic"), v.s("other"), v.s("sub"));
    // Note 0 has a heading "topic"; note 1 is named "other" with a page "sub"; note 2 has a page titled "topic".
    let a = v.page("p1", "home", &["topic"], vec![Target::Wiki(None, topic), Target::Wiki(Some(other), sub), Target::Wiki(None, other)], vec![]);
    v.note(Some("/a.md"), &["a"], vec![a]);
    let o1 = v.page("p1", "intro", &[], vec![], vec![]);
    let o2 = v.page("p2", "sub", &[], vec![Target::Wiki(None, topic)], vec![]);
    v.note(Some("/other.md"), &["other"], vec![o1, o2]);
    let c = v.page("p1", "topic", &[], vec![], vec![]);
    v.note(Some("/c.md"), &["c"], vec![c]);
    let (_, e) = build(&v, &[0, 1, 2]);
    // a's [[topic]] is its own heading (a self link, dropped); [[other#sub]] → page 2; [[other]] → other's first page (1).
    // other's [[topic]] → c's page (3).
    assert_eq!(pairs(&e), vec![(0, 2, 0), (0, 1, 0), (2, 3, 0)]);
}

#[test]
fn a_named_note_without_the_page_falls_back_to_its_first_page() {
    let mut v = Vault::new();
    let (other, missing) = (v.s("other"), v.s("missing"));
    let a = v.page("p1", "a", &[], vec![Target::Wiki(Some(other), missing), Target::Wiki(Some(missing), missing)], vec![]);
    v.note(None, &["a"], vec![a]);
    let o = v.page("p9", "o", &[], vec![], vec![]);
    v.note(None, &["other"], vec![o]);
    let (_, e) = build(&v, &[0, 1]);
    assert_eq!(pairs(&e), vec![(0, 1, 0)]);
    assert_eq!(e.unresolved, vec![1, 0]);
}

#[test]
fn mentions_take_the_longest_title_this_note_first_and_never_count_as_unresolved() {
    let mut v = Vault::new();
    let (long, short, none) = (v.s("project plan"), v.s("project"), v.s("zzz"));
    let a = v.page("p1", "a", &[], vec![], vec![Target::Mention(vec![long, short]), Target::Mention(vec![none])]);
    let a2 = v.page("p2", "project", &[], vec![], vec![]);
    v.note(None, &["a"], vec![a, a2]);
    let b = v.page("p1", "project plan", &[], vec![], vec![]);
    v.note(None, &["b"], vec![b]);
    let (_, e) = build(&v, &[0, 1]);
    assert_eq!(pairs(&e), vec![(0, 2, 1)]);
    assert_eq!(e.unresolved, vec![0, 0, 0]);
}

#[test]
fn one_edge_per_pair_and_a_link_outranks_a_mention() {
    let mut v = Vault::new();
    let (p2, t) = (v.s("p2"), v.s("two"));
    let a = v.page("p1", "one", &[], vec![Target::Page(p2), Target::Page(p2)], vec![Target::Mention(vec![t])]);
    let b = v.page("p2", "two", &[], vec![], vec![Target::Mention(vec![v.strings.get("one").unwrap()])]);
    v.note(None, &["n"], vec![a, b]);
    let (_, e) = build(&v, &[0]);
    assert_eq!(pairs(&e), vec![(0, 1, 0), (1, 0, 1)]);
    // Mention first, then a link: the edge becomes a link.
    let mut w = Vault::new();
    let (p2, t) = (w.s("p2"), w.s("two"));
    let mut a = w.page("p1", "one", &[], vec![], vec![Target::Mention(vec![t])]);
    a.groups[1].push(Target::Page(p2)); // an embed counts as a link
    let b = w.page("p2", "two", &[], vec![], vec![]);
    w.note(None, &["n"], vec![a, b]);
    let (_, e) = build(&w, &[0]);
    assert_eq!(pairs(&e), vec![(0, 1, 0)]);
}

#[test]
fn the_last_note_with_a_path_wins_and_order_decides_names() {
    let mut v = Vault::new();
    let path = v.s("/same.md");
    let x = v.page("p1", "x", &[], vec![], vec![]);
    v.note(Some("/same.md"), &["same"], vec![x]);
    let y = v.page("p1", "y", &[], vec![], vec![]);
    v.note(Some("/same.md"), &["same"], vec![y]);
    let z = v.page("p1", "z", &[], vec![Target::File(path, None)], vec![]);
    v.note(None, &["z"], vec![z]);
    let (_, e) = build(&v, &[0, 1, 2]);
    assert_eq!(pairs(&e), vec![(2, 1, 0)]);
    let (_, e) = build(&v, &[1, 0, 2]);
    // Order [1, 0, 2]: page numbers follow the order, so note 0 is page 1 and wins.
    assert_eq!(pairs(&e), vec![(2, 1, 0)]);
}

#[test]
fn duplicate_page_ids_make_one_site_holding_the_last_page() {
    let mut v = Vault::new();
    let p1 = v.s("p1");
    let a = v.page("p1", "first", &[], vec![], vec![]);
    let b = v.page("p1", "second", &[], vec![], vec![]);
    let c = v.page("p3", "third", &[], vec![Target::Page(p1)], vec![]);
    v.note(None, &["n"], vec![a, b, c]);
    let l = Lookups::build(&v.notes, &[0]);
    // Pages 0 and 1 share site 0; page 2 is site 1.
    let e = edges(&v.notes, &l, &[0, 0, 1], 2);
    assert_eq!(pairs(&e), vec![(1, 0, 0)]);
    assert_eq!(l.resolve(0, &Target::Page(p1)), Some(1));
}

#[test]
fn the_encoding_reads_back() {
    let nums = [1, 1, 1, /* page */ 1, /* links */ 3, 0, 2, 5, 2, /* embeds */ 0, /* mentions */ 1, 4];
    let strs = ["/a.md", "a", "p1", "title", "heading", "p2", "/b.md", "p3", "x y", "x", "note", "page"];
    let mut strings = Interner::default();
    let mut r = Reader { nums: &nums, at: 0, strs: strs.iter().copied() };
    let note = r.note(&mut strings).expect("reads");
    assert_eq!(r.at, nums.len());
    let id = |s: &str| strings.get(s).unwrap();
    assert_eq!(note.path, Some(id("/a.md")));
    assert_eq!(note.names, vec![id("a")]);
    let page = &note.pages[0];
    assert_eq!((page.id, page.title, page.headings.clone()), (id("p1"), id("title"), vec![id("heading")]));
    assert_eq!(page.groups[0], vec![Target::Page(id("p2")), Target::File(id("/b.md"), Some(id("p3"))), Target::Mention(vec![id("x y"), id("x")])]);
    assert_eq!(page.groups[2], vec![Target::Wiki(Some(id("note")), id("page"))]);
    // Cut short: no note.
    let mut r = Reader { nums: &nums[..5], at: 0, strs: strs.iter().copied() };
    assert!(r.note(&mut Interner::default()).is_none());
}
