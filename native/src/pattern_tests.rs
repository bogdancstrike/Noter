//! Unit tests of the patterns; the cases shared with the window are test/fixtures/pattern-cases.json.
use super::*;

fn matcher(query: &str, case_sensitive: bool, whole_word: bool, regex: bool) -> Matcher {
    Matcher::new(query, case_sensitive, whole_word, regex).unwrap_or_else(|error| panic!("{query}: {error}")).expect("not empty")
}

fn all(text: &str, m: &Matcher) -> Vec<(usize, usize)> {
    let mut found = Vec::new();
    m.find_each(text, 1000, Patience::for_note(), |start, end| found.push((start, end))).expect("searched to the end");
    found
}

fn found<'a>(text: &'a str, m: &Matcher) -> Vec<&'a str> {
    all(text, m).into_iter().map(|(start, end)| &text[start..end]).collect()
}

#[test]
fn plain_text_matches_whatever_its_characters() {
    let m = matcher("a.b*(c)", true, false, false);
    assert_eq!(found("xa.b*(c) a.b*(c)", &m), ["a.b*(c)", "a.b*(c)"]);
    assert_eq!(found("aXbbc", &m), Vec::<&str>::new());
    let m = matcher("[x]", true, false, false);
    assert_eq!(found("[x] x [x]", &m), ["[x]", "[x]"]);
}

#[test]
fn case_folds_as_javascript_does_with_the_u_flag() {
    let m = matcher("straße", false, false, false);
    assert_eq!(found("STRAẞE straße", &m), ["STRAẞE", "straße"]);
    let m = matcher("k", false, false, false);
    assert_eq!(found("k K \u{212A}", &m), ["k", "K", "\u{212A}"]);
    let m = matcher("Ω", false, false, false);
    assert_eq!(found("ω Ω \u{2126}", &m), ["ω", "Ω", "\u{2126}"]);
    let m = matcher("e", true, false, false);
    assert_eq!(found("e E é", &m), ["e"]);
}

#[test]
fn whole_words_need_no_letter_digit_or_underscore_either_side() {
    let m = matcher("test", false, true, false);
    assert_eq!(found("test testing attest _test test_ test! (Test) test", &m), ["test", "test", "Test", "test"]);
    let m = matcher("café", false, true, false);
    assert_eq!(found("café cafés écafé CAFÉ", &m), ["café", "CAFÉ"]);
    // A pattern with alternatives takes the one the boundary allows, as backtracking does.
    let m = matcher("ab|abc", true, true, true);
    assert_eq!(found("abc ab abcd", &m), ["abc", "ab"]);
    let m = matcher("a|", true, true, true);
    assert_eq!(found("a b a", &m), ["a", "a"]);
}

#[test]
fn empty_matches_are_skipped_a_whole_character_at_a_time() {
    let m = matcher("x*", true, false, true);
    assert_eq!(found("ab😀x😀xx", &m), ["x", "xx"]);
    let m = matcher("(?:)", true, false, true);
    assert!(found("😀é", &m).is_empty());
}

#[test]
fn matches_do_not_overlap_and_follow_on() {
    let m = matcher("aa", true, false, false);
    assert_eq!(all("aaaaa", &m), [(0, 2), (2, 4)]);
}

#[test]
fn javascript_patterns_translate_where_the_meaning_is_the_same() {
    let m = matcher(r"\d+", true, false, true);
    assert_eq!(found("a1 ٣٤ 22", &m), ["1", "22"], "\\d is ASCII digits");
    let m = matcher(r"\w+", true, false, true);
    assert_eq!(found("héllo wörld", &m), ["h", "llo", "w", "rld"]);
    let m = matcher(r"a.b", true, false, true);
    assert_eq!(found("a\nb a\rb a\u{2028}b axb a😀b", &m), ["axb", "a😀b"]);
    let m = matcher(r"\s", true, false, true);
    assert_eq!(all("a\u{FEFF}b\u{85}c", &m).len(), 1, "\\s holds the BOM, not NEL");
    let m = matcher(r"^ab|cd$", true, false, true);
    assert_eq!(found("ab\nab cd\ncd", &m), ["ab", "cd"]);
    let m = matcher(r"\bcat\b", true, false, true);
    assert_eq!(found("cat concat cat_ écat cat", &m), ["cat", "cat", "cat"]);
    let m = matcher(r"[^]", true, false, true);
    assert_eq!(found("a\n", &m), ["a", "\n"]);
    let m = matcher(r"\u{1F600}|\uD83D\uDE01|\x41|\u0042|\cJ", true, false, true);
    assert_eq!(found("😀😁AB\n", &m), ["😀", "😁", "A", "B", "\n"]);
    let m = matcher(r"[a-c\d\-_]+", true, false, true);
    assert_eq!(found("ab-1_z", &m), ["ab-1_"]);
    let m = matcher(r"(?<year>\d{4})-(\d{2})", true, false, true);
    assert_eq!(found("on 2024-05!", &m), ["2024-05"]);
    let m = matcher(r"\p{Lu}\p{Ll}+", true, false, true);
    assert_eq!(found("Élan vital", &m), ["Élan"]);
    let m = matcher(r"colou?r{1,2}?", true, false, true);
    assert_eq!(found("color colourr", &m), ["color", "colour"]);
}

/// Every pattern of the shared cases finds what the window's JavaScript finds (test/pattern-cases.test.ts runs the same file).
#[test]
fn the_shared_cases_match_as_in_the_window() {
    let cases: serde_json::Value = serde_json::from_str(include_str!("../../test/fixtures/pattern-cases.json")).expect("the cases");
    let mut wrong = Vec::new();
    for case in cases.as_array().expect("a list") {
        let text = case["text"].as_str().expect("a text");
        for (pattern, expected) in case["found"].as_object().expect("patterns") {
            for (flags, expected) in expected.as_object().expect("by flags") {
                let expected: Vec<&str> = expected.as_array().expect("matches").iter().filter_map(|m| m.as_str()).collect();
                match Matcher::new(pattern, flags.contains('c'), flags.contains('w'), true) {
                    Ok(Some(m)) if found(text, &m) == expected => {}
                    Ok(Some(m)) => wrong.push(format!("/{pattern}/{flags} on {text:?}: {:?}, not {expected:?}", found(text, &m))),
                    other => wrong.push(format!("/{pattern}/{flags}: {:?}", other.err())),
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{} wrong:\n{}", wrong.len(), wrong.join("\n"));
}

#[test]
fn what_cannot_be_read_is_an_error_with_a_reason() {
    for pattern in ["a{,3}", "]", "}", r"\q", r"\uD800", "(", "(?<n>a)\\k<m>", r"(a)\2", "[z-a]"] {
        let error = Matcher::new(pattern, true, false, true).err().unwrap_or_else(|| panic!("{pattern} is not read"));
        assert!(error.starts_with("This pattern cannot be searched for across notes: "), "{error}");
    }
    assert!(Matcher::new("", true, false, false).expect("no error").is_none());
}

/// Backtracking without an end is given up on, soon; the same pattern on a short text is not.
#[test]
fn a_pattern_that_would_never_end_is_given_up_on() {
    let hard = matcher(r"(?:(?=a)a+)+$", true, false, true);
    assert!(hard.may_give_up());
    let started = std::time::Instant::now();
    assert_eq!(hard.find_each(&format!("{}!", "a".repeat(4000)), 1000, Patience::for_note(), |_, _| ()), Err(GaveUp));
    assert!(started.elapsed() < std::time::Duration::from_secs(5), "{:?}", started.elapsed());
    assert_eq!(found("aaaa", &hard), ["aaaa"]);
}

#[test]
fn ordinary_patterns_never_backtrack() {
    let text = format!("{}!", "word ".repeat(20_000));
    for pattern in [r"(a+)+$", r"\b(\w+\s*)+:", r"(\w+\s*)+$"] {
        let m = matcher(pattern, false, false, true);
        assert!(!m.may_give_up(), "{pattern}");
        let started = std::time::Instant::now();
        assert!(found(&text, &m).is_empty());
        assert!(started.elapsed() < std::time::Duration::from_secs(5), "{pattern}: {:?}", started.elapsed());
    }
}

/// Looking for a start costs a step for each character: a long text without a match is still searched to its end.
#[test]
fn a_long_text_is_searched_to_its_end() {
    let text = format!("{} needle", "x é ".repeat(700_000));
    assert_eq!(found(&text, &matcher(r"(?<=\s)needle", false, false, true)), ["needle"]);
    assert_eq!(found(&text, &matcher(r"\bneedle(?!s)", false, true, true)), ["needle"]);
}
