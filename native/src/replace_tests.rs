//! Unit tests of the replace search (`cargo test`).
use super::*;

fn matcher(query: &str, case_sensitive: bool, whole_word: bool, regex: bool) -> Matcher {
    Matcher::new(query, case_sensitive, whole_word, regex).ok().flatten().unwrap_or_else(|| panic!("{query} is supported"))
}

fn asking(matcher: &Matcher, include_links: bool) -> Query<'_> {
    Query { matcher, include_links, patience: Patience::for_note(), until: Instant::now() + std::time::Duration::from_secs(60) }
}

#[test]
fn rich_text_reads_as_the_screen_shows_it() {
    assert_eq!(visible_text("a <b>bold</b> &amp; <i>it</i>&nbsp;x &lt;y&gt;", false).unwrap(), "a bold & it\u{A0}x <y>");
    assert_eq!(visible_text("&#65;&#x42;&#X43;&unknown; &amp &#1114112; &#x000000041;", false).unwrap(), "ABC&unknown; &amp &#1114112; &#x000000041;");
    assert_eq!(visible_text("half &#xD800; &#0;", false).unwrap(), "half &#xD800; &#0;");
    assert_eq!(visible_text("<a href=\"#wiki:Page\">Page</a><br><strong>x</strong><span class=\"badge\">y</span>", false).unwrap(), "Pagexy");
    assert_eq!(visible_text("q=\"a>b\" > tail", false).unwrap(), "q=\"a>b\" > tail");
    // What reading the note could change: left to the planner.
    for html in ["<!-- note -->x", "a < b", "<3 love", "<div>x</div>", "<script>x</script>", "<b title=\"a>b\">x</b>", "&#x00000041;", "<b title=\"open>x"] {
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
    let query = asking(&query_matcher, false);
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
    let page_query = asking(&page, false);
    assert_eq!(count_in_source(r#"{"pages":[{"title":"x"},{"title":""}]}"#, false, None, &page_query), 1);
    assert_eq!(count_in_source(r#"{"pages":[]}"#, false, None, &page_query), 1);
}

#[test]
fn markdown_counts_its_text_but_not_its_link_targets() {
    let m = matcher("kernel", false, false, false);
    let query = asking(&m, false);
    let text = "# Kernel\n\n[kernel](kernel.md) [[kernel]] [[x|kernel]] https://kernel.org";
    assert_eq!(count_in_source(text, true, None, &query), 3);
    let with_links = asking(&m, true);
    assert_eq!(count_in_source(text, true, None, &with_links), 6);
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
    let query = asking(&m, false);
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
