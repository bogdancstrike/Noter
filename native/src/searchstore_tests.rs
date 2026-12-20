//! Unit tests of the library search (`cargo test`); the Bun tests
//! (src/bun/nativesearch.test.ts) hold it to `shared/search.ts` `query`.
use super::*;

fn store_of(notes: &[&[(&str, Option<&str>, &str, &str)]]) -> (SearchStore, Vec<u32>) {
    let mut store = SearchStore::new();
    let slots = notes.iter().map(|units| store.put_units(units)).collect();
    (store, slots)
}

/// (note place, unit, matches) of each hit.
fn hits(store: &SearchStore, slots: &[u32], query: &str, case: bool, whole: bool, regex: bool, keep: usize) -> (u64, Vec<(u32, u32, u32)>) {
    let (count, hits) = store.find(query, case, whole, regex, slots, None, keep).expect("supported");
    (count, hits.into_iter().map(|(place, unit, n, _, _)| (place, unit, n)).collect())
}

const NOTE_A: &[(&str, Option<&str>, &str, &str)] = &[
    ("p1", None, "title", "OAuth tokens"),
    ("p1", Some("b1"), "paragraph", "The auth server issues tokens; auth is hard."),
    ("p2", Some("b2"), "paragraph", "Nothing to see"),
];
const NOTE_B: &[(&str, Option<&str>, &str, &str)] = &[("q1", None, "title", "Authors"), ("q1", Some("c1"), "code", "auth()")];

#[test]
fn finds_parts_of_words_without_case_in_note_and_unit_order() {
    let (store, slots) = store_of(&[NOTE_A, NOTE_B]);
    let (count, found) = hits(&store, &slots, "auth", false, false, false, 500);
    assert_eq!(found, [(0, 0, 1), (0, 1, 2), (1, 0, 1), (1, 1, 1)]);
    assert_eq!(count, 5);
}

#[test]
fn whole_words_and_case() {
    let (store, slots) = store_of(&[NOTE_A, NOTE_B]);
    assert_eq!(hits(&store, &slots, "auth", false, true, false, 500).1, [(0, 1, 2), (1, 1, 1)]);
    assert_eq!(hits(&store, &slots, "Auth", true, false, false, 500).1, [(0, 0, 1), (1, 0, 1)]);
    assert_eq!(hits(&store, &slots, "AUTH", true, false, false, 500).1, []);
}

#[test]
fn every_word_of_the_query_must_be_in_the_unit() {
    let (store, slots) = store_of(&[NOTE_A]);
    // "server issues" is found as text; each word is in the unit.
    assert_eq!(hits(&store, &slots, "server issues", false, false, false, 500).1, [(0, 1, 1)]);
    assert_eq!(hits(&store, &slots, "tokens;", false, false, false, 500).1, [(0, 1, 1)]);
}

#[test]
fn the_candidate_step_is_kept_where_case_folding_and_lower_casing_differ() {
    // `ſ` folds to `s` (the matcher finds it) but lower-cases to itself: no unit word holds "s".
    let (store, slots) = store_of(&[&[("p", None, "title", "ſ")], &[("p", None, "title", "s")]]);
    assert_eq!(hits(&store, &slots, "s", false, false, false, 500).1, [(1, 0, 1)]);
    // A regular expression has no candidate step.
    assert_eq!(hits(&store, &slots, "s", false, false, true, 500).1, [(0, 0, 1), (1, 0, 1)]);
}

#[test]
fn the_limit_keeps_the_first_hits_and_counts_every_match() {
    let (store, slots) = store_of(&[NOTE_A, NOTE_B]);
    let (count, found) = hits(&store, &slots, "auth", false, false, false, 2);
    assert_eq!(found, [(0, 0, 1), (0, 1, 2)]);
    assert_eq!(count, 5);
    let (count, found) = hits(&store, &slots, "auth", false, false, false, 0);
    assert!(found.is_empty());
    assert_eq!(count, 5);
}

#[test]
fn at_most_a_thousand_matches_a_unit() {
    let text = "a ".repeat(1500);
    let (store, slots) = store_of(&[&[("p", None, "title", &text)]]);
    assert_eq!(hits(&store, &slots, "a", false, false, false, 500).0, 1000);
}

#[test]
fn scopes_limit_a_note_to_pages() {
    let (store, slots) = store_of(&[NOTE_A, NOTE_B]);
    let scopes = [Some(vec!["p2".to_owned(), "p1".to_owned()]), Some(vec!["nope".to_owned()])];
    let (count, found) = store.find("auth", false, false, false, &slots, Some(&scopes), 500).unwrap();
    assert_eq!(found.len(), 2);
    assert_eq!(count, 3);
    let scopes = [Some(vec!["p2".to_owned()]), None];
    let (_, found) = store.find("auth", false, false, false, &slots, Some(&scopes), 500).unwrap();
    assert_eq!(found.iter().map(|hit| hit.0).collect::<Vec<_>>(), [1, 1]);
}

#[test]
fn unsupported_patterns_are_left_to_the_script() {
    let (store, slots) = store_of(&[NOTE_A]);
    assert!(store.find("(?<=a)uth", false, false, true, &slots, None, 500).is_none());
    assert!(store.find(r"(a)\1", false, false, true, &slots, None, 500).is_none());
    assert!(store.find("", false, false, false, &slots, None, 500).is_none());
}

#[test]
fn a_removed_note_is_never_found_and_slots_are_not_reused() {
    let (mut store, slots) = store_of(&[NOTE_A, NOTE_B]);
    store.remove(slots[0]);
    assert_eq!(hits(&store, &slots, "auth", false, false, false, 500).1, [(1, 0, 1), (1, 1, 1)]);
    let again = store.put_units(NOTE_A);
    assert!(!slots.contains(&again));
    assert_eq!(store.units_json(slots[0]), "[]");
    assert_eq!(store.stats()[0], 2.0);
}

#[test]
fn put_reads_utf16_lengths() {
    let mut store = SearchStore::new();
    // page "p", no block, kind "title", text "a😀b"; then page "p", block "é", kind "x", text ""
    let strings = "ptitlea😀bpéx".to_owned();
    let lens: Vec<u32> = vec![1, NO_BLOCK, 5, 4, 1, 1, 1, 0];
    let note = store.parse(&strings, &lens).expect("adds up");
    assert_eq!(note.units.len(), 2);
    let slot = store.add(note);
    assert_eq!(
        store.units_json(slot),
        r#"[{"pageId":"p","blockId":null,"kind":"title","text":"a😀b"},{"pageId":"p","blockId":"é","kind":"x","text":""}]"#
    );
    // Half a surrogate pair, or lengths past the end, do not add up.
    assert!(store.parse(&strings, &[1, NO_BLOCK, 5, 2, 1, 1, 1, 3]).is_none());
    assert!(store.parse(&strings, &[1, NO_BLOCK, 5, 99]).is_none());
    assert!(store.parse(&strings, &[1, NO_BLOCK, 5]).is_none());
}

#[test]
fn windows_hold_the_snippet_in_utf16_offsets() {
    let text = format!("{}needle{}", "😀".repeat(30), "x".repeat(200));
    // The match is at UTF-16 60..66; the window starts 48 units before, at a whole character.
    let (piece, base) = window(&text, 60, 66);
    assert_eq!(base, 12);
    assert!(piece.starts_with("😀"));
    assert_eq!(utf16_len(&piece), 66 + 97 - 12);
    // Odd: 47 before falls inside a pair, the whole pair is taken.
    let (_, base) = window(&text, 59, 66);
    assert_eq!(base, 10);
    let (piece, base) = window("short", 0, 5);
    assert_eq!((piece.as_str(), base), ("short", 0));
}

#[test]
fn shards_round_trip_and_reject_anything_else() {
    let (store, slots) = store_of(&[NOTE_A, NOTE_B, &[("p", None, "comment", "日本語 😀")]]);
    let bytes = store.encode(7, &slots);
    let mut other = SearchStore::new();
    other.put_units(&[("z", None, "zkind", "z")]);
    let notes = other.decode(&bytes, 7).expect("reads back");
    let back: Vec<u32> = notes.into_iter().map(|note| other.add(note)).collect();
    for (a, b) in slots.iter().zip(&back) {
        assert_eq!(store.units_json(*a), other.units_json(*b));
    }
    assert!(other.decode(&bytes, 8).is_none(), "another write's token");
    for cut in [0, 7, 12, bytes.len() / 2, bytes.len() - 1] {
        assert!(other.decode(&bytes[..cut], 7).is_none(), "cut at {cut}");
    }
    // Flipped bytes never panic.
    for at in (8..bytes.len()).step_by(3) {
        let mut broken = bytes.clone();
        broken[at] ^= 0xA5;
        let _ = other.decode(&broken, 7);
    }
}

#[test]
fn plain_ascii_text_is_found_as_the_matcher_finds_it() {
    let texts = [
        "Auth auth AUTH oauth auth_x auth-y x.auth",
        "aaaa aaa",
        "the term1 term10 Term1x term1",
        "a-b a--b -a- --",
        "",
        "ab",
    ];
    let queries = ["auth", "AUTH", "aa", "a", "-", "--", "term1", "Term1", "a-b", " ", "b"];
    let mut lower = Vec::new();
    for text in texts {
        for query in queries {
            for case in [false, true] {
                for whole in [false, true] {
                    let matcher = Matcher::new(query, case, whole, false).unwrap();
                    let plain = Plain::of(query, case, whole, false).unwrap();
                    let mut by_regex = Vec::new();
                    let n = matcher.find_each(text, 1000, |s, e| by_regex.push((s, e)));
                    let mut by_plain = Vec::new();
                    let m = plain.find_each(text, &mut lower, 1000, |s, e| by_plain.push((s, e)));
                    assert_eq!((n, &by_regex), (m, &by_plain), "{query:?} in {text:?}, case {case}, whole {whole}");
                }
            }
        }
    }
    assert!(Plain::of("é", false, false, false).is_none());
    assert!(Plain::of("a", false, false, true).is_none());
}

#[test]
fn characters_newer_than_the_regex_tables_are_left_to_the_script() {
    // U+A7CE (Unicode 17) is unknown to the tables; JavaScript knows it as a letter with a lower case.
    let new = "\u{A7CE}";
    assert!(has_unassigned(new));
    assert!(!has_unassigned("plain ASCII"));
    assert!(!has_unassigned("日本語 😀 é"));
    let mut store = SearchStore::new();
    let strings = format!("pt{new}");
    assert_eq!(store.put_units(&[("p", None, "t", "x")]), 0);
    assert!(store.parse(&strings, &[1, NO_BLOCK, 1, 1]).is_none());
    assert!(!store.supports(new.to_owned(), false, false, false));
    assert!(store.find(new, false, false, false, &[0], None, 10).is_none());
}

#[test]
fn negated_letter_classes_without_case_are_left_to_the_script() {
    use crate::replace::translate_js;
    assert!(translate_js(r"\P{L}", false).is_none());
    assert!(translate_js(r"\P{Lu}", false).is_none());
    assert!(translate_js(r"\P{L}", true).is_some());
    assert!(translate_js(r"\P{N}", false).is_some());
}

#[test]
fn fold_is_workspacequery_fold() {
    let mut out = String::new();
    for (text, folded) in [("Café", "cafe"), ("ÉCOLE", "ecole"), ("İstanbul", "istanbul"), ("i\u{307}", "i"), ("ΟΔΟΣ", "οδος"), ("ﬁne", "ﬁne"), ("Ⅻ", "ⅻ"), ("ASCII Only", "ascii only"), ("a\u{301}\u{302}b", "ab")] {
        fold(text, &mut out);
        assert_eq!(out, folded, "{text}");
    }
}

#[test]
fn text_search_counts_units_a_page_in_first_match_order() {
    let note: &[(&str, Option<&str>, &str, &str)] = &[
        ("p2", Some("b0"), "paragraph", "nothing"),
        ("p2", Some("b1"), "paragraph", "Le café est fermé"),
        ("p1", None, "title", "CAFÉ fermé"),
        ("p2", Some("b2"), "paragraph", "cafe ferme"),
        ("p3", Some("b3"), "paragraph", "ﬁ cafe ferme"),
    ];
    let (store, slots) = store_of(&[note]);
    let words = |list: &[&str]| list.iter().map(|word| word.to_string()).collect::<Vec<_>>();
    let found = store.find_pages(&words(&["cafe", "ferm"]), &slots, None).unwrap();
    let summary: Vec<(u32, &str, u32, u32, (u32, u32))> = found.iter().map(|(place, page)| (*place, store.note(slots[0]).unwrap().page_id(page.page), page.count, page.unit, page.span)).collect();
    // (NFD leaves ﬁ whole: p3's folded text is as long as its text, so its span is found.)
    assert_eq!(summary, [(0, "p2", 2, 1, (3, 7)), (0, "p1", 1, 2, (0, 4)), (0, "p3", 1, 4, (2, 6))]);
    assert!(store.find_pages(&[], &slots, None).is_none());
    assert!(store.find_pages(&words(&["\u{A7CF}"]), &slots, None).is_none());
    let scopes = [Some(vec!["p1".to_owned()])];
    assert_eq!(store.find_pages(&words(&["cafe"]), &slots, Some(&scopes)).unwrap().len(), 1);
}
