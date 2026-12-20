//! The note reader's own tests; the differential tests against
//! `fromHtml` are src/bun/notenative.test.ts.

use super::json::{parse, to_string, J};
use super::*;

fn read(source: &str) -> Option<String> {
    read_text(source).ok()
}

#[test]
fn finds_the_document_as_the_script_does() {
    let doc = r#"{"title":"T","pages":[]}"#;
    assert_eq!(doc_text(&format!("<html><script type=\"application/json\" id=\"noter-document\">\n{doc}\n</script>")), Some(&*format!("\n{doc}\n")));
    // Case, quotes and attribute order are the regex's business.
    assert_eq!(doc_text(&format!("<SCRIPT ID='NOTER-DOCUMENT' type=x>{doc}</Script>")), Some(doc));
    // An earlier script without the id is passed over; one without a closing tag ends the search.
    assert_eq!(doc_text(&format!("<script>x</script><script id=\"noter-document\">{doc}</script>")), Some(doc));
    assert_eq!(doc_text("<script id=\"noter-document\">{}"), None);
    // `[^>]*` stops at the tag's first `>`.
    assert_eq!(doc_text("<script data-x=\">\" id=\"noter-document\">{}</script>"), None);
    // A bare document, with white space around it.
    assert_eq!(doc_text(&format!(" \u{feff}{doc}\n")), Some(doc));
    assert_eq!(doc_text("<p>no script</p>"), None);
}

#[test]
fn parses_as_json_parse_does() {
    assert_eq!(parse(r#"{"b":1,"2":2,"a":3,"1":4,"b":5}"#).unwrap(), J::Obj(vec![("1".into(), J::Num(4.0)), ("2".into(), J::Num(2.0)), ("b".into(), J::Num(5.0)), ("a".into(), J::Num(3.0))]));
    assert_eq!(parse(r#""\ud83d\ude00 \u00e9\n""#).unwrap(), J::s("😀 é\n"));
    for bad in [r#""\ud800""#, "1e400", r#"{"__proto__":1}"#, "01", "1.", "[1,]", "{\"a\":1,}", "'x'", "\"\t\"", "nul", "-", ""] {
        assert!(parse(bad).is_err(), "{bad}");
    }
    assert_eq!(to_string(&parse(r#"[1.0,-0,1e21,1e-7,0.1,"\u0001\""]"#).unwrap()), r#"[1,0,1e+21,1e-7,0.1,"\u0001\""]"#);
    let deep = "[".repeat(1000) + &"]".repeat(1000);
    assert!(parse(&deep).is_err());
}

#[test]
fn normalises_a_small_note() {
    let out = read(r#"{"title":"","pages":[{"id":"pgA","title":"","level":5,"blocks":[{"kind":"heading","id":"h1","level":"3","html":"a & b"},{"kind":"nope"},{"kind":"graph","id":"g","pageIds":["pgA","pgB","pgA",""]}]}]}"#).unwrap();
    assert!(out.starts_with(r#"{"version":3,"title":"Untitled note","print":{"size":"A4","margin":{"top":22,"right":20,"bottom":28,"left":20}"#), "{out}");
    assert!(out.contains(r#""id":"pgA","title":"Page 1","showTitle":true,"role":"content","orientation":"portrait","level":0,"#), "{out}");
    assert!(out.contains(r#"{"kind":"heading","id":"h1","level":3,"html":"a &amp; b"}"#), "{out}");
    assert!(out.contains(r#"{"kind":"graph","id":"g","pageIds":["pgA"],"mode":"links","caption":""}"#), "{out}");
    assert_eq!(read(r#"{"title":"x"}"#).as_deref(), Some("null"));
    assert_eq!(read("[1]").as_deref(), None);
    assert_eq!(read("<script id=noter-document>[1]</script>").as_deref(), None);
    assert_eq!(read(r#"<script id="noter-document">[1]</script>"#).as_deref(), Some("null"));
    // A plan is the script's to read.
    assert!(read(r#"{"pages":[{"blocks":[{"kind":"project"}]}]}"#).is_none());
}

#[test]
fn reads_a_version_one_drawing() {
    let out = read(r#"{"title":"Old","page":{"width":50},"elements":[{"kind":"node","id":"n1","icon":"server"},{"kind":"link","from":{"nodeId":"n1","anchor":{"x":3}},"to":{"nodeId":"gone"}}]}"#).unwrap();
    assert!(out.contains(r#""canvas":{"width":120,"height":520"#), "{out}");
    assert!(out.contains(r#""icon":"lucide:server""#), "{out}");
    assert!(out.contains(r#""from":{"nodeId":"n1","port":"auto","anchor":{"x":1,"y":0.5},"field":null,"x":0,"y":0}"#), "{out}");
    assert!(out.contains(r#""to":{"nodeId":null,"#), "{out}");
}

#[test]
fn borrows_text_and_unescapes_where_it_must() {
    let raw = parse(r#"{"a":"plain","b":"tab\tand \u00e9","c":-0,"d":12,"e":1.5e3}"#).unwrap();
    assert!(matches!(raw.get("a"), Some(J::Str(std::borrow::Cow::Borrowed("plain")))));
    assert_eq!(raw.get("b").and_then(J::as_str), Some("tab\tand é"));
    assert_eq!(to_string(&raw), r#"{"a":"plain","b":"tab\tand é","c":0,"d":12,"e":1500}"#);
    // A control character inside a string is not JSON.
    assert!(parse("{\"a\":\"x\u{1}y\"}").is_err());
}

#[test]
fn sanitises_rich_text_as_the_script_does() {
    let doc = r#"{"version":5,"title":"T","pages":[{"id":"pg1","title":"P","blocks":[
        {"kind":"paragraph","id":"p1","html":"  <strong>a</strong> &amp; <em class=\"x\">b</em><script>x</script><br> "},
        {"kind":"paragraph","id":"p2","html":"  plain  "}]}]}"#;
    let out = read(doc).unwrap();
    // `.replace(/(<br>)+$/, "").trim()`: the space after the break keeps it (as sanitizeHtml does).
    assert!(out.contains(r#""html":"<b>a</b> &amp; <i>b</i><br>""#), "{out}");
    assert!(out.contains(r#""html":"plain""#), "{out}");
}

#[test]
fn declines_a_project_and_a_cut_surrogate_pair() {
    let project = r#"{"version":5,"title":"T","pages":[{"id":"pg1","title":"P","blocks":[{"kind":"project","id":"x"}]}]}"#;
    assert!(read_text(project).is_err());
    // folderKind is cut at 40 UTF-16 units: here inside an emoji.
    let kind = format!("{}😀", "k".repeat(39));
    let cut = format!(r#"{{"version":5,"title":"T","pages":[{{"id":"pg1","title":"P","folderKind":"{kind}","blocks":[]}}]}}"#);
    assert!(read_text(&cut).is_err());
}
