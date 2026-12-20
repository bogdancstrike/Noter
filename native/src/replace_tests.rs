//! Unit tests of the replace search (`cargo test`); `src/bun/replace.native.test.ts`
//! holds it to the planner in script as well.
use super::*;

fn matcher(query: &str, case_sensitive: bool, whole_word: bool, regex: bool) -> Matcher {
    Matcher::new(query, case_sensitive, whole_word, regex).unwrap_or_else(|| panic!("{query} is supported"))
}

fn found<'a>(text: &'a str, m: &Matcher) -> Vec<&'a str> {
    m.find_all(text).into_iter().map(|(start, end)| &text[start..end]).collect()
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
    assert_eq!(m.find_all("aaaaa"), [(0, 2), (2, 4)]);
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
    assert_eq!(m.find_all("a\u{FEFF}b\u{85}c").len(), 1, "\\s holds the BOM, not NEL");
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

#[test]
fn patterns_that_would_mean_something_else_are_left_to_javascript() {
    for pattern in [r"(?=a)", r"(?!a)", r"(?<=a)b", r"(?<!a)b", r"(a)\1", r"\k<x>", r"\uD800", r"[]", "a{,3}", "]", "}", r"(?i:a)", r"\p{Script=Latin}", r"[\W]", r"\q"] {
        assert!(translate_js(pattern, true).is_none(), "{pattern}");
    }
    assert!(translate_js(r"\bword", false).is_none(), "\\b with i: JavaScript's word characters gain ſ and K");
    assert!(translate_js(r"\p{Lu}", false).is_none());
    assert!(translate_js(r"\p{L}", false).is_some());
    assert!(Matcher::new("", true, false, false).is_none());
}

#[test]
fn rich_text_reads_as_the_screen_shows_it() {
    assert_eq!(visible_text("a <b>bold</b> &amp; <i>it</i>&nbsp;x &lt;y&gt;", false).unwrap(), "a bold & it\u{A0}x <y>");
    assert_eq!(visible_text("&#65;&#x42;&#X43;&unknown; &amp &#1114112; &#x000000041;", false).unwrap(), "ABC&unknown; &amp &#1114112; &#x000000041;");
    assert_eq!(visible_text("<a href=\"#wiki:Page\">Page</a><br><strong>x</strong><span class=\"badge\">y</span>", false).unwrap(), "Pagexy");
    assert_eq!(visible_text("q=\"a>b\" > tail", false).unwrap(), "q=\"a>b\" > tail");
    // What reading the note could change: left to the planner.
    for html in ["<!-- note -->x", "a < b", "<3 love", "<div>x</div>", "<script>x</script>", "<b title=\"a>b\">x</b>", "&#xD800;", "&#x00000041;", "<b title=\"open>x"] {
        assert!(visible_text(html, false).is_none(), "{html}");
    }
    assert!(visible_text("<a href=\"x\">y</a>", true).is_none(), "an href is replaced too");
    assert_eq!(visible_text("<b>y</b>", true).unwrap(), "y");
}

#[test]
fn link_targets_are_found_as_the_planner_finds_them() {
    let text = "[[Target|alias]] [[Other]] [label](dest/x.md \"t\") ![i](<a b.png>) <https://x.y/z> https://bare.example/p?q=1\n  [ref]: ref/dest.md\nmailto:me@x.y";
    let ranges: Vec<&str> = markdown_link_ranges(text).into_iter().map(|(start, end)| &text[start..end]).collect();
    assert_eq!(ranges, ["Target", "Other", "dest/x.md", "<a b.png>", "<https://x.y/z>", "ref/dest.md", "https://x.y/z", "https://bare.example/p?q=1", "mailto:me@x.y"]);
    assert_eq!(wiki_targets("[[a]] [[b|c]] [[no\nlink]]").len(), 2);
}

#[test]
fn a_note_counts_its_replaceable_fields_only() {
    let query_matcher = matcher("kernel", false, false, false);
    let query = Query { matcher: &query_matcher, include_links: false };
    let doc = r#"{"title":"kernel note","pages":[
        {"id":"p1","title":"Kernel","blocks":[
            {"kind":"paragraph","html":"the <b>kernel</b> [[kernel]]"},
            {"kind":"list","items":[{"html":"kernel"},{"html":""}]},
            {"kind":"table","rows":[{"cells":[{"html":"kernel"},{"html":"x"}]}]},
            {"kind":"quote","html":"q","cite":"kernel"},
            {"kind":"code","text":"[[kernel]]"},
            {"kind":"diagram","caption":"kernel"}],
         "threads":[{"id":"t","comments":[{"text":"kernel"}]}],"comments":[{"text":"kernel"}]},
        {"id":"p2","blocks":[]}, 7]}"#;
    assert_eq!(count_in_source(doc, false, None, &query), 8);
    let html = format!("<html><script type=\"application/json\" id=\"noter-document\">{doc}</script></html>");
    assert_eq!(count_in_source(&html, false, None, &query), 8);
    let only: HashSet<String> = ["p2".to_owned()].into();
    assert_eq!(count_in_source(doc, false, Some(&only), &query), 0);
    // Not a note, broken JSON, an old canvas note, a lone surrogate.
    assert_eq!(count_in_source("<html>kernel</html>", false, None, &query), 0);
    assert_eq!(count_in_source("{\"pages\": [", false, None, &query), UNDECIDED);
    assert_eq!(count_in_source("{\"title\":\"kernel\",\"elements\":[]}", false, None, &query), UNDECIDED);
    assert_eq!(count_in_source("{\"pages\":[{\"title\":\"\\ud800 kernel\"}]}", false, None, &query), UNDECIDED);
    assert_eq!(count_in_source("{\"pages\":[{\"blocks\":[{\"kind\":\"paragraph\",\"html\":\"<div>kernel</div>\"}]}]}", false, None, &query), UNDECIDED);
    // A page without a title is "Page 2"; no pages at all is one "Page 1".
    let page = matcher("page", false, false, false);
    let page_query = Query { matcher: &page, include_links: false };
    assert_eq!(count_in_source(r#"{"pages":[{"title":"x"},{"title":""}]}"#, false, None, &page_query), 1);
    assert_eq!(count_in_source(r#"{"pages":[]}"#, false, None, &page_query), 1);
}

#[test]
fn markdown_counts_its_text_but_not_its_link_targets() {
    let m = matcher("kernel", false, false, false);
    let query = Query { matcher: &m, include_links: false };
    let text = "# Kernel\n\n[kernel](kernel.md) [[kernel]] [[x|kernel]] https://kernel.org";
    assert_eq!(count_in_source(text, true, None, &query), 3);
    let with_links = Query { matcher: &m, include_links: true };
    assert_eq!(count_in_source(text, true, None, &with_links), 6);
}

#[test]
fn offsets_turn_into_javascript_units() {
    let text = "é😀a";
    assert_eq!(pairs_utf16(text, &[(0, 2), (2, 6), (6, 7)]), [0, 1, 1, 3, 3, 4]);
}

#[test]
fn files_past_the_planners_cap_are_left_to_it() {
    let dir = std::env::temp_dir().join(format!("noter-replace-cap-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let mut files = Vec::new();
    for i in 0..600 {
        let path = dir.join(format!("n{i}.md"));
        std::fs::write(&path, if i == 3 { "none here" } else { "word word" }).unwrap();
        files.push(ReplaceFile { path: path.to_string_lossy().into_owned(), markdown: true, page_ids: None });
    }
    files.push(ReplaceFile { path: dir.join("missing.md").to_string_lossy().into_owned(), markdown: true, page_ids: None });
    let m = matcher("word", false, false, false);
    let query = Query { matcher: &m, include_links: false };
    let all = count_files(&query, &files, None);
    assert_eq!(all.len(), 601);
    assert_eq!((all[0], all[3], all[600]), (2, 0, UNDECIDED));
    // 2 matches a file: the first batch holds more than 100, so the rest is not read.
    let capped = count_files(&query, &files, Some(100));
    assert_eq!(capped[..FIRST_BATCH], all[..FIRST_BATCH]);
    assert!(capped[FIRST_BATCH..].iter().all(|&count| count == UNDECIDED));
    // A cap the files never reach reads them all.
    assert_eq!(count_files(&query, &files, Some(1_000_000)), all);
    std::fs::remove_dir_all(&dir).unwrap();
}
