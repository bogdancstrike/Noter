//! The renderer's own tests: the expected strings are what the
//! TypeScript (src/shared/richtext.ts, blocks.ts) gives for the same
//! input; src/bun/sitebuild.test.ts compares the two on far more.

use super::blocks::{block_summary, page_markup};
use super::js::{decode_uri, decode_uri_component, hash_text, js_trim, num, push_json_string, round, utf16_len, utf16_prefix};
use super::model::{Block, Doc};
use super::sanitize::{plain_text, sanitize_html};

#[test]
fn sanitize_keeps_the_short_list() {
    let cases = [
        ("<b>x</b>", "<b>x</b>"),
        ("<strong>a</strong><em>b</em>", "<b>a</b><i>b</i>"),
        ("a & b &amp; c &#39; &toolongentity;", "a &amp; b &amp; c &#39; &amp;toolongentity;"),
        ("<script>x</script>y", "y"),
        ("<div>a</div><div>b</div>", "a<br>b"),
        ("<a href=\"javascript:x\">j</a><a href=\" #p \" class=\"x mention\">m</a>", "j<a href=\"#p\" class=\"mention\">m</a>"),
        ("<span class=\"c-red junk\">r</span><span>bare</span>", "<span class=\"c-red\">r</span>bare"),
        ("<span class=\"cmt\" data-c=\"t1\">c</span>", "<span class=\"cmt\" data-c=\"t1\">c</span>"),
        ("<b><i>x</b>y</i>", "<b><i>x</i></b>y</i>"),
        ("<b>open", "<b>open</b>"),
        ("x<br><br>", "x"),
        ("  pad  ", "pad"),
        ("", ""),
    ];
    for (input, expected) in cases {
        assert_eq!(sanitize_html(input), expected, "sanitize_html({:?})", input);
    }
}

#[test]
fn sanitize_ignores_unicode_case_folding() {
    // JavaScript's /i does not let ſ match s, or the Kelvin sign match k.
    assert_eq!(sanitize_html("<a hreſ=\"#x\">a</a>"), "a");
    assert_eq!(sanitize_html("<span claſs=\"c-red\">a</span>"), "a");
}

#[test]
fn plain_text_reads_entities_and_collapses_space() {
    assert_eq!(plain_text("a<br>b</p>c"), "a b c");
    assert_eq!(plain_text("&lt;x&gt; &amp;amp; &nbsp;&#39;&apos;&quot;&unknown;"), "<x> &amp; ''\"&unknown;");
    assert_eq!(plain_text("  a \n\t b  "), "a b");
    assert_eq!(plain_text("\u{feff}x\u{85}"), "x\u{85}");
}

#[test]
fn javascript_numbers_and_strings() {
    assert_eq!(num(3.0), "3");
    assert_eq!(num(-0.0), "0");
    assert_eq!(num(150.5), "150.5");
    assert_eq!(num(f64::NAN), "NaN");
    assert_eq!(round(2.5), 3.0);
    assert_eq!(round(-2.5), -2.0);
    assert_eq!(round(0.49999999999999994), 0.0);
    assert_eq!(utf16_len("é😀"), 3);
    assert_eq!(utf16_prefix("a😀b", 2), ("a", Some(0xd83d)));
    assert_eq!(js_trim("\u{feff} x \u{a0}"), "x");
    assert_eq!(hash_text("hello"), "4f9f2cab");
    assert_eq!(hash_text("é😀"), "44cc4da1");
    let mut out = String::new();
    push_json_string(&mut out, "a\"b\\c\n\u{1}\u{2028}");
    assert_eq!(out, "\"a\\\"b\\\\c\\n\\u0001\u{2028}\"");
}

#[test]
fn uri_decoding_refuses_what_javascript_refuses() {
    assert_eq!(decode_uri_component("%3Csvg%3E%C3%A9").as_deref(), Some("<svg>é"));
    assert_eq!(decode_uri_component("%E0%A4%A"), None);
    assert_eq!(decode_uri_component("%ED%A0%80"), None); // a surrogate
    assert_eq!(decode_uri_component("%C0%80"), None); // overlong
    assert_eq!(decode_uri("a%2Fb%20c").as_deref(), Some("a%2Fb c"));
}

fn doc(json: &str) -> Doc {
    serde_json::from_str(json).expect("a doc")
}

#[test]
fn a_page_of_blocks() {
    let doc = doc(r##"{"title":"T","pages":[{"id":"pg1","title":"P","role":"content","orientation":"portrait","level":0,"blocks":[
        {"kind":"heading","id":"h1","level":1,"html":"Hi <b>there</b>"},
        {"kind":"paragraph","id":"p1","html":""},
        {"kind":"list","id":"l1","style":"todo","items":[{"id":"a","html":"x","indent":0,"done":true},{"id":"b","html":"y","indent":1,"done":false}]},
        {"kind":"code","id":"c1","text":"a < b","language":""},
        {"kind":"divider","id":"d1"},
        {"kind":"pre","id":"x1","of":"diagram","html":"<figure>drawn</figure>","sum":"s"},
        {"kind":"embed","id":"e1","pageId":"pg1","blockId":"h1"},
        {"kind":"embed","id":"e2","pageId":"pg1","blockId":null}
    ]}]}"##);
    let html = page_markup(&doc.pages[0], &doc);
    assert_eq!(
        html,
        "<section class=\"noter-sheet noter-sheet--content\" id=\"pg1\"><div class=\"noter-sheet__body\">\
<h2 id=\"h1\">Hi <b>there</b></h2>\n\n\
<ul class=\"noter-todo\" id=\"l1\"><li class=\"done\"><span class=\"noter-tick\" aria-hidden=\"true\">✓</span><span>x</span></li><ul class=\"noter-todo\"><li class=\"\"><span class=\"noter-tick\" aria-hidden=\"true\"></span><span>y</span></li></ul></ul>\n\
<pre id=\"c1\"><code>a &lt; b</code></pre>\n<hr />\n<figure>drawn</figure>\n\
<div class=\"noter-embed\" id=\"e1\"><p class=\"noter-embed__head\"><a href=\"#h1\">↪ P › Hi there</a></p><div class=\"noter-embed__body\"><h2 data-embed-of=\"h1\">Hi <b>there</b></h2></div></div>\n\
<div class=\"noter-embed noter-embed--broken\" id=\"e2\"><p class=\"noter-embed__head\">↪ P</p><p class=\"noter-embed__why\">This embed would show itself, so it is not shown.</p></div>\
</div></section>"
    );
}

#[test]
fn summaries_of_blocks() {
    let block: Block = serde_json::from_str(r#"{"kind":"table","id":"t","header":true,"style":"grid","rows":[{"cells":[{"html":"<b>a</b>"},{"html":""},{"html":"c"}]}]}"#).unwrap();
    assert_eq!(block_summary(&block), "a · c");
    let unknown: Block = serde_json::from_str(r#"{"kind":"something-new","id":"z"}"#).unwrap();
    assert_eq!(block_summary(&unknown), "");
}

#[test]
fn numbers_may_be_null() {
    // JSON.stringify writes NaN as null.
    let block: Block = serde_json::from_str(r#"{"kind":"image","id":"i","src":"x.png","alt":"","caption":"","width":null,"align":"center","radius":4,"border":false}"#).unwrap();
    let doc = Doc::default();
    let mut out = String::new();
    super::blocks::block_markup(&mut out, &block, "portrait", &super::blocks::Context { doc: &doc, trail: vec![] });
    assert!(out.contains("--pic-width:NaN%"), "{}", out);
}
