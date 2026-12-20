//! Tests of the JavaScript string semantics and the sanitiser: the
//! expected strings are what the TypeScript (src/shared/richtext.ts)
//! gives for the same input; src/bun/notenative.test.ts compares the
//! note reader, which uses them, on far more.

use super::js::{js_trim, utf16_prefix};
use super::sanitize::sanitize_html;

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
fn javascript_strings() {
    assert_eq!(utf16_prefix("a😀b", 2), ("a", Some(0xd83d)));
    assert_eq!(js_trim("\u{feff} x \u{a0}"), "x");
}
