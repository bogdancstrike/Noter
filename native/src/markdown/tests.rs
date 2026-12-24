//! Rust unit tests for the Markdown reader. The expected values were
//! produced by the TypeScript functions they port (src/shared/markdown.ts,
//! richtext.ts).

use super::blocks::inline_html;
use super::inline::parse_inline;
use super::json::V;
use super::frontmatter::{parse_front_matter, Raw};
use super::js::{decode_component, decode_uri, encode_component, is_alnum, is_alnum_unit, is_ws, number_json, number_to_string, translate, trim, utf16_len};
use crate::render::{plain::plain_text, sanitize::sanitize_html};
use super::{new_id, read_note, title_of};

const INLINE: &[(&str, &str)] = &[
    ("**bold** and _it_", "<b>bold</b> and <i>it</i>"),
    ("snake_case_word", "snake_case_word"),
    ("[[Page|Alias]] [[Note#H]]", "<a href=\"#wiki:Page\">Alias</a> <a href=\"#wiki:Note%23H\">Note#H</a>"),
    ("[web](https://e.com) [rel](dir/Other%20Note.md#s) [pdf](a.pdf)", "<a href=\"https://e.com\">web</a> <a href=\"#wiki:Other%20Note\">rel</a> pdf"),
    ("`a  b` ``x`y``", "<code>a  b</code> <code>x`y</code>"),
    ("#tag #123 mid#no", "<span class=\"tag\">#tag</span> #123 mid#no"),
    ("line  \nnext", "line<br>next"),
    ("&amp; & &bogus; &#65;", "&amp; &amp; &bogus; &#65;"),
    ("<https://a.b/c> <b>x</b> <script>y</script>", "<a href=\"https://a.b/c\">https://a.b/c</a> <b>x</b> &lt;script&gt;y&lt;/script&gt;"),
    ("~~s~~ ==m== ***b***", "<s>s</s> <mark>m</mark> <i><b>b</b></i>"),
    ("𝐀_x_ é_y_", "𝐀<i>x</i> é_y_"),
    ("%% hidden %% shown", "shown"),
];
const PLAIN: &[(&str, &str)] = &[
    ("<b>a</b><br>b", "a b"),
    ("a &amp; b &nbsp; &lt;i&gt;", "a & b <i>"),
    ("<a <br>x", "<a x"),
    ("  many   　 spaces ", "many spaces"),
    ("</div>end", "end"),
    ("no tags", "no tags"),
    ("&#39;&QUOT;", "'\""),
];
const SANITIZE: &[(&str, &str)] = &[
    ("<p>a</p><p>b</p>", "a<br>b"),
    ("<strong>x</strong><em>y</em>", "<b>x</b><i>y</i>"),
    ("<a href=\"javascript:x\">no</a><a href=\"#wiki:x\" class=\"mention\">yes</a>", "no<a href=\"#wiki:x\" class=\"mention\">yes</a>"),
    ("<span class=\"tag c-red bad\">t</span><span>bare</span>", "<span class=\"tag c-red\">t</span>bare"),
    ("<b><i>unclosed", "<b><i>unclosed</i></b>"),
    ("a & b &amp; c", "a &amp; b &amp; c"),
    ("<span class=\"cmt\" data-c=\"t1\">c</span>", "<span class=\"cmt\" data-c=\"t1\">c</span>"),
    ("<style>x</style>after<br><br>", "after"),
];
const NUMBERS: &[(f64, &str)] = &[
    (1.5e0, "1.5"),
    (1e21, "1e+21"),
    (1e-7, "1e-7"),
    (1.2345678901234568e20, "123456789012345680000"),
    (1e-1, "0.1"),
    (-2.5e-10, "-2.5e-10"),
    (1e2, "100"),
    (3.333333333333333e-1, "0.3333333333333333"),
];

#[test]
fn inline_markdown_becomes_the_same_html() {
    for (source, html) in INLINE {
        assert_eq!(inline_html(source), *html, "{source}");
    }
}

#[test]
fn plain_text_takes_the_markup_off() {
    for (html, text) in PLAIN {
        assert_eq!(plain_text(html), *text, "{html}");
    }
}

#[test]
fn sanitizing_keeps_only_the_document_vocabulary() {
    for (html, clean) in SANITIZE {
        assert_eq!(sanitize_html(html), *clean, "{html}");
    }
}

#[test]
fn numbers_print_as_javascript_prints_them() {
    for (value, text) in NUMBERS {
        assert_eq!(number_to_string(*value), *text);
    }
    assert_eq!(number_to_string(0.0), "0");
    assert_eq!(number_to_string(f64::INFINITY), "Infinity");
    assert_eq!(number_json(-0.0), "-0");
}

#[test]
fn whitespace_and_trim_are_javascript_s() {
    assert!(is_ws('\u{FEFF}') && is_ws('\u{3000}') && is_ws('\u{2028}'));
    assert!(!is_ws('\u{85}') && !is_ws('\u{200B}'));
    assert_eq!(trim("\u{FEFF} x \u{A0}"), "x");
    assert_eq!(trim("\u{85}x"), "\u{85}x");
    assert_eq!(utf16_len("a🎉é"), 4);
}

#[test]
fn letters_and_numbers_by_unicode_category() {
    assert!(is_alnum('é') && is_alnum('日') && is_alnum('٣') && is_alnum('Ⅻ'));
    assert!(!is_alnum('_') && !is_alnum('\u{301}') && !is_alnum('🎉'));
    // Outside the BMP JavaScript sees surrogate halves, never a letter.
    assert!(is_alnum('𝐀') && !is_alnum_unit(Some('𝐀')) && is_alnum_unit(Some('a')) && !is_alnum_unit(None));
}

#[test]
fn uri_functions_match_javascript() {
    assert_eq!(encode_component("a b/c#d?é!~*'()"), "a%20b%2Fc%23d%3F%C3%A9!~*'()");
    assert_eq!(decode_component("a%20b%2F%C3%A9"), "a b/é");
    // Malformed: JavaScript throws, the callers keep the text.
    assert_eq!(decode_component("100%"), "100%");
    assert_eq!(decode_component("%C3"), "%C3");
    assert_eq!(decode_component("%ED%A0%80"), "%ED%A0%80");
    // decodeURI keeps reserved characters encoded.
    assert_eq!(decode_uri("a%2Fb%20c%23"), "a%2Fb c%23");
}

#[test]
fn javascript_patterns_translate() {
    assert_eq!(translate(r"^\s*$", false), format!("^[{}]*$", super::js::WSC));
    assert_eq!(translate(r"a.b", false), r"a[^\n\r\x{2028}\x{2029}]b");
    assert_eq!(translate(r"[a-z]x", true), "[a-zA-Z][xX]");
    assert_eq!(translate(r"\d{1,9}\w", false), "[0-9]{1,9}[0-9A-Za-z_]");
    assert_eq!(translate(r"<a\b", false), r"<a(?-u:\b)");
}

#[test]
fn front_matter_is_read_as_obsidian_writes_it() {
    let (data, body) = parse_front_matter("\u{FEFF}---\r\ntitle: \"Hi\"\r\nn: 1.50\r\ntags: [a, 'b c']\r\nlist:\r\n  - x\r\n  - 2\r\nok: TRUE\r\n---\r\nBody");
    assert_eq!(body, "Body");
    let keys: Vec<&str> = data.iter().map(|entry| entry.key.as_str()).collect();
    assert_eq!(keys, ["title", "n", "tags", "list", "ok"]);
    assert_eq!(data[0].value, Raw::Str("Hi".into()));
    assert!(data[0].quoted);
    assert_eq!(data[1].value, Raw::Num(1.5));
    assert_eq!(data[2].value, Raw::List(vec!["a".into(), "b c".into()]));
    assert_eq!(data[3].value, Raw::List(vec!["x".into(), "2".into()]));
    assert_eq!(data[4].value, Raw::Bool(true));
    // No closing fence: no front matter.
    assert_eq!(parse_front_matter("---\na: 1\n").0.len(), 0);
}

#[test]
fn no_note_is_left_out_for_what_is_in_it() {
    // Keys that look like something else are text; an entity that is no character stays as written.
    let note = read_note("---\n1: one\ntrue: \"\\ud800\"\n---\n<p>&#99999999; [x](file://server/a.md)</p>", "/v/x.md");
    assert!(note.json.contains("\"properties\":{\"1\":\"one\",\"true\":\"\u{FFFD}\"}"), "{}", note.json);
    assert_eq!(note.texts, ["x", "&#99999999; x"]);
}

#[test]
fn a_review_exported_with_the_page_is_its_comments() {
    let source = "Intro\n\nThe zebra runs\n\n<!-- comments\n1. \"zebra\" (resolved by Ana)\n   - Ana, 2026-12-16 14:05: is it a horse? see [[Horse]]\n   - Bo, 2026-12-16 15:10: no\n2. \"gone words\"\n   - Bo, 2026-12-16 15:11: old\n-->\n";
    let note = read_note(source, "/v/x.md");
    assert_eq!(note.texts, ["x", "Intro", "The zebra runs", "is it a horse? see [[Horse]]", "no", "old"]);
    assert_eq!(note.json.matches(r#""kind":"comment""#).count(), 3);
    assert_eq!(note.json.matches(r#""blockId":null,"kind":"comment""#).count(), 1);
    assert!(note.json.contains(r#""page":"Horse""#), "{}", note.json);
    // One that is never closed is only text.
    assert!(read_note("a\n\n<!-- comments\nzebra", "/v/x.md").texts.iter().any(|text| text.contains("zebra")));
}

#[test]
fn a_note_reads_into_outline_units_and_entry() {
    let note = read_note("---\ntags: [Alpha]\n---\n# My note\n\nSee [[Other|the other]] #beta.\n\n## Part\n\n- [ ] task", "/vault/My note.md");
    let json = note.json;
    // The first heading repeats the title, so it is dropped.
    assert!(!json.contains(r#""kind":"heading","text":"My note""#), "{json}");
    assert!(json.contains(r#""title":"My note","pages":[{"#), "{json}");
    assert!(json.contains(r#""tags":["Alpha","beta"]"#), "{json}");
    assert!(json.contains(r#""to":{"kind":"wiki","page":"Other"},"#), "{json}");
    assert!(json.contains(r#""text":"Part","level":2"#), "{json}");
    assert!(json.contains(r#""kind":"list","text":"task""#), "{json}");
    assert_eq!(note.texts, ["My note", "See the other #beta.", "Part", "task"]);
}

#[test]
fn titles_and_ids() {
    assert_eq!(title_of("/v/a.b.MD"), "a.b");
    assert_eq!(title_of("/v/x.markdown"), "x");
    let a = new_id("pg");
    let b = new_id("pg");
    assert!(a.starts_with("pg") && a != b && a.bytes().all(|c| c.is_ascii_alphanumeric()));
}

/* ------------------------- the cases both readers share ------------------------- */

const CASES: &str = include_str!("../../tests/markdown/cases.json");

fn without_ids(value: &mut serde_json::Value) {
    match value {
        serde_json::Value::Array(items) => items.iter_mut().for_each(without_ids),
        serde_json::Value::Object(fields) => {
            fields.remove("id");
            fields.values_mut().for_each(without_ids);
        }
        _ => {}
    }
}

/// A page as `src/shared/mdreader.test.ts` compares it: its properties and blocks, without ids.
fn page_value(source: &str) -> serde_json::Value {
    let page = super::page::read_page(source, "T");
    let properties = page.properties.into_iter().map(|p| V::obj(vec![("key", V::S(p.key)), ("type", V::s(p.kind)), ("value", p.value)])).collect();
    let mut text = String::new();
    super::json::write(&mut text, &V::obj(vec![("properties", V::A(properties)), ("blocks", V::A(page.blocks))]));
    let mut value = serde_json::from_str(&text).unwrap();
    without_ids(&mut value);
    value
}

#[test]
fn both_readers_give_the_same() {
    let cases: serde_json::Value = serde_json::from_str(CASES).unwrap();
    for case in cases["inline"].as_array().unwrap() {
        assert_eq!(parse_inline(case[0].as_str().unwrap()), case[1].as_str().unwrap(), "{}", case[0]);
    }
    for case in cases["pages"].as_array().unwrap() {
        assert_eq!(page_value(case[0].as_str().unwrap()), case[1], "{}", case[0]);
    }
}

#[test]
fn the_time_follows_the_length() {
    let units = [
        "*.ts ", "_name of x\n", "==x ", "~~x ", "**a ", "***a ", "*a **b ", "_a* ", "__m128i ", ".__b ", "self.__name = x\n", "a*b**c", "`a ``b ", "[", "[[", "[a](", "[a](<", "[[|",
        "![a](", "%%a", "<a ", "<http://a", "<span class=\"a", "#a_ ", "\\", " ", "(",
    ];
    let best = |unit: &str, length: usize| {
        let text = unit.repeat(length / unit.len() + 1);
        let read = || {
            let started = std::time::Instant::now();
            parse_inline(&text);
            started.elapsed().as_secs_f64() * 1000.0
        };
        read().min(read()).min(read())
    };
    for unit in units {
        let (small, middle, large) = (best(unit, 50_000), best(unit, 100_000), best(unit, 200_000));
        assert!(middle < 200.0, "{unit:?}: {middle} ms");
        // Four times as much may not take a square's sixteen times; below a few milliseconds the clock says nothing.
        assert!(large < (small * 10.0).max(50.0), "{unit:?}: {small} ms, then {large} ms");
    }
    let line = "    __m128i __a = _mm_add_epi32(_mm_loadu_si128((__m128i*)p + 1), _mm_set1_epi32(*q));\n";
    let started = std::time::Instant::now();
    super::page::read_page(&line.repeat(200), "c");
    assert!(started.elapsed().as_millis() < 200);
    for unit in ["<b>", "<h1>", "<h1><hr>", "<a href=x>", "<!--", "| `a ", "| [[a ", "- [ ] *a\n"] {
        let text = format!("{}{}", if unit.starts_with('<') { "<div>" } else { "" }, unit.repeat(100_000 / unit.len()));
        let started = std::time::Instant::now();
        super::page::read_page(&text, "t");
        assert!(started.elapsed().as_millis() < 1000, "{unit:?}: {:?}", started.elapsed());
    }
}

#[test]
fn nesting_is_bounded() {
    // On a thread's 2 MB stack: 10,000 links in links once overflowed it and ended the app.
    let links = format!("{}x{}", "[".repeat(10_000), "](a.md)".repeat(10_000));
    let html = std::thread::spawn(move || parse_inline(&links)).join().unwrap();
    assert_eq!(html.matches("<a ").count(), 101);
    assert!(html.contains("[x](a.md)"));
    let html = parse_inline(&format!("{}x{}", "*a ".repeat(5_000), " b*".repeat(5_000)));
    assert_eq!((html.matches("<i>").count(), html.matches("</i>").count(), html.matches('*').count()), (100, 100, 9_800));
}
