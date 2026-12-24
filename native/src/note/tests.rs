//! The note reader's own tests (it reads notes as the view's `fromHtml`
//! does, src/shared/serialize.ts).

use super::json::{parse, to_string, J};
use super::*;

/// `fromHtml(source)` as JSON: `Some("null")` where the script gives null.
fn read_text(source: &str) -> Result<String, Bail> {
    let text = doc_text(source).ok_or(Bail)?;
    let raw = json::parse(text)?;
    Ok(match norm::normalize_doc(&raw)? {
        Some(doc) => {
            let mut out = String::with_capacity(text.len() + 256);
            json::write(&mut out, &doc);
            out
        }
        None => "null".into(),
    })
}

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
    assert!(out.starts_with(r#"{"version":4,"title":"Untitled note","print":{"size":"A4","margin":{"top":22,"right":20,"bottom":28,"left":20}"#), "{out}");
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
fn keeps_a_plugins_block_whole() {
    // Data of every JSON type, kept as it was, in its order; text and type as strings; an unknown kind as it was read.
    let out = read(r#"{"title":"P","pages":[{"id":"pg","blocks":[{"kind":"plugin","id":"pb1","type":"callout.callout","data":{"tone":"warning","n":1.50,"list":[true,null,{"html":"<b>x</b>"}],"2":"two"},"text":"Mind the gap"},{"kind":"plugin","id":"pb2","type":7},{"kind":"from-the-future","id":"f"}]}]}"#).unwrap();
    assert!(out.contains(r#"{"kind":"plugin","id":"pb1","type":"callout.callout","data":{"2":"two","tone":"warning","n":1.5,"list":[true,null,{"html":"<b>x</b>"}]},"text":"Mind the gap"}"#), "{out}");
    assert!(out.contains(r#"{"kind":"plugin","id":"pb2","type":"","data":null,"text":""}"#), "{out}");
    assert!(out.contains(r#"{"kind":"from-the-future","id":"f"}"#), "{out}");
    // Read again, it comes back the same: the block survives any number of round trips.
    assert_eq!(read(&out).as_deref(), Some(&*out));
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
    assert!(out.contains(r#""html":"<b>a</b> &amp; <i>b</i>""#), "{out}");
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


/// The record `index::index_doc` makes of a document given as JSON, or None where it declines.
fn indexed(text: &str, path: &str) -> Option<String> {
    let raw = parse(text).ok()?;
    let doc = norm::normalize_doc(&raw).ok()??;
    index::index_doc(&doc, path, true).ok().map(|(json, _)| json)
}

#[test]
fn indexes_links_tags_and_headings() {
    let text = r##"{"title":" T ","pages":[{"id":"pgA","title":"A","properties":[{"key":"Tags","value":["one","One"," two "]},{"key":"1","value":"x"},{"key":"b","value":2},{"key":"B","value":3}],"blocks":[{"kind":"paragraph","id":"p1","html":"hello <a href=\"#pgB\">B</a> <a href=\"#p2\">self</a> [[X|y]] #tag <span class=\"tag\">Chip x</span>"},{"kind":"heading","id":"h","level":2,"html":" <b>Head</b> "}]},{"id":"pgB","title":"","level":1,"blocks":[{"kind":"paragraph","id":"p2","html":"<a class=\"mention\" href=\"../o.md#pg9\">@O</a>"}]}]}"##;
    let json = indexed(text, "/v/d/n.noter.html").unwrap();
    // (The reader names an untitled page "Page 2", trims list values and keeps the first of two keys alike.)
    assert!(json.starts_with(r#"{"outline":{"title":" T ","pages":[{"id":"pgA","title":"A","level":0},{"id":"pgB","title":"Page 2","level":1}]},"units":[{"pageId":"pgA","blockId":null,"kind":"title","text":"A"},{"pageId":"pgA","blockId":"p1","kind":"paragraph","text":"hello B self [[X|y]] #tag Chip x"}"#), "{json}");
    // Tags: the property's first, then chips and #words in the text; properties lower-cased, index keys first.
    assert!(json.contains(r#""title":"T","pages":[{"note":null,"pageId":"pgA","title":"A","trail":[],"parentId":null,"level":0,"folder":false,"tags":["one","two","Chip-x","tag"],"properties":{"1":"x","tags":["one","One","two"],"b":2}"#), "{json}");
    assert!(json.contains(r#""headings":[{"blockId":"h","text":"Head","level":2}]"#), "{json}");
    // A link to a block of another page goes to that page; a mention is filed apart.
    assert!(json.contains(r#""links":[{"to":{"kind":"page","pageId":"pgB"},"blockId":"p1","text":"B"},{"to":{"kind":"page","pageId":"pgB"},"blockId":"p1","text":"self"},{"to":{"kind":"wiki","page":"X"},"blockId":"p1","text":"[[X|y]]"}]"#), "{json}");
    assert!(json.contains(r#""features":[]},{"note":null,"pageId":"pgB","title":"Page 2","trail":["A"],"parentId":"pgA","level":1"#), "{json}");
    assert!(json.contains(r#""mentions":[{"to":{"kind":"file","path":"/v/o.md","pageId":"pg9"},"blockId":"p2","text":"@O"}]"#), "{json}");
}

#[test]
fn files_the_links_of_cards_shapes_and_drawings_under_their_items() {
    let text = r##"{"title":"I","pages":[{"id":"pgA","title":"A","blocks":[
        {"kind":"board","id":"bd","title":"","columns":[{"id":"c","title":"Col [[Colink]]"}],"cards":[{"id":"k1","title":"Ask @Ann Lee about [[Plan]]","column":"c","description":"<a class=\"mention\" href=\"#pgB\">@Ann</a>"}]},
        {"kind":"diagram","id":"dg","caption":"Cap","diagram":{"elements":[{"kind":"node","id":"n1","label":"N [[Shape link]]"},{"kind":"link","id":"l1","label":" ","from":{"nodeId":"n1"},"to":{"nodeId":"n1"}}]}},
        {"kind":"canvas","id":"cv","caption":"","scene":{"elements":[{"id":"e1","type":"text","text":"@Who"},{"id":"e2","type":"rectangle"},{"id":"e3","type":"text","text":"gone","isDeleted":true}]},"svg":""}
    ]},{"id":"pgB","title":"B","blocks":[]}]}"##;
    let json = indexed(text, "/v/n.noter.html").unwrap();
    assert!(json.contains(r#"{"to":{"kind":"wiki","page":"Plan"},"blockId":"bd","text":"[[Plan]]","item":"k1"}"#), "{json}");
    assert!(json.contains(r#"{"to":{"kind":"wiki","page":"Colink"},"blockId":"bd","text":"[[Colink]]"}"#), "{json}");
    assert!(json.contains(r#"{"to":{"kind":"page","pageId":"pgB"},"blockId":"bd","text":"@Ann","item":"k1"}"#), "{json}");
    // "@Ann Lee…" starts with the picker's "@Ann": not a second mention.
    assert!(!json.contains(r#""text":"@Ann Lee about [[Plan]]""#), "{json}");
    assert!(json.contains(r#"{"to":{"kind":"wiki","page":"Shape link"},"blockId":"dg","text":"[[Shape link]]","item":"n1"}"#), "{json}");
    assert!(json.contains(r#"{"to":{"kind":"mention","text":"Who"},"blockId":"cv","text":"@Who","item":"e1"}"#), "{json}");
    assert!(json.contains(r#""features":[{"blockId":"bd","kind":"board","title":"Board","items":1},{"blockId":"dg","kind":"diagram","title":"Cap","items":1},{"blockId":"cv","kind":"canvas","title":"Drawing","items":1}]"#), "{json}");
}

#[test]
fn declines_what_the_script_reads_otherwise() {
    let note = |extra: &str| format!(r#"{{"title":"T","pages":[{{"id":"pgA","title":"A"{extra}}}]}}"#);
    assert!(indexed(&note(""), "/v/n.noter.html").is_some());
    // `plainText` finds `&constructor;` on Object.prototype.
    assert!(indexed(&note(r#","blocks":[{"kind":"board","id":"b","title":"","columns":[],"cards":[{"id":"k","title":"a &constructor; b","column":"x"}]}]"#), "/v/n.noter.html").is_none());
    // A key JavaScript would make the record's prototype.
    assert!(indexed(&note(r#","properties":[{"key":"__Proto__","value":"x"}]"#), "/v/n.noter.html").is_none());
    // Characters newer than Rust's Unicode tables.
    assert!(indexed(r#"{"title":"T","pages":[{"id":"pgA","title":"A ͸"}]}"#, "/v/n.noter.html").is_none());
    // A `file:` address the URL parser would rewrite; a plain one is read.
    let link = |href: &str| note(&format!(r#","blocks":[{{"kind":"paragraph","id":"p","html":"<a href=\"{href}\">x</a>"}}]"#));
    for href in ["file:///a/../b.md", "file://host/b.md", "file:///b.md?x", "file:///a%2E/b.md", "file:///a|b.md", "file:/b.md"] {
        assert!(indexed(&link(href), "/v/n.noter.html").is_none(), "{href}");
    }
    let json = indexed(&link("file:///home/m%20e/x.noter.html#pg3"), "/v/n.noter.html").unwrap();
    assert!(json.contains(r#"{"to":{"kind":"file","path":"/home/m e/x.noter.html","pageId":"pg3"},"blockId":"p","text":"x"}"#), "{json}");
    let json = indexed(&link("file:///home/Ünï x.md"), "/v/n.noter.html").unwrap();
    assert!(json.contains(r#"{"to":{"kind":"file","path":"/home/Ünï x.md"},"blockId":"p","text":"x"}"#), "{json}");
    // With a `%` as well, only what the parser keeps as it is.
    assert!(indexed(&link("file:///home/%20Ünï.md"), "/v/n.noter.html").is_none());
}

/// The TypeScript list a constant of the reader stands for: the quoted strings of
/// `const NAME… = [ … ]`, or the keys of `const NAME… = { … }`, in its file under src/shared.
fn script_list(name: &str) -> Vec<String> {
    let file = match name {
        "BASE_OPS" | "BASE_SCOPES" | "BASE_VIEWS" => "bases.ts",
        "CANVAS_APPSTATE_KEYS" => "canvas.ts",
        "DEFAULT_COLUMNS" => "kanban.ts",
        "DIAGRAM_LANGUAGES" => "mdinput.ts",
        _ => "types.ts",
    };
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../src/shared").join(file);
    let source = std::fs::read_to_string(&path).expect("the view's source");
    let start = regex::Regex::new(&format!(r"(?m)^(?:export )?const {name}\b[^=]*=\s*")).unwrap().find(&source).unwrap_or_else(|| panic!("{name} in {file}")).end();
    let open = source.as_bytes()[start];
    let close = if open == b'[' { ']' } else { '}' };
    let body = &source[start + 1..start + source[start..].find(close).expect("the list's end")];
    let pattern = if open == b'[' { r#""([^"]*)""# } else { r"(?m)^\s*([A-Za-z0-9_]+):" };
    regex::Regex::new(pattern).unwrap().captures_iter(body).map(|found| found[1].to_owned()).collect()
}

#[test]
fn holds_the_same_lists_of_allowed_values_as_the_view() {
    let mut all = Vec::new();
    all.extend(norm::constants());
    all.extend(diagram::constants());
    all.extend(parts::constants());
    assert!(all.len() > 20);
    for (name, list) in all {
        let rust: Vec<String> = list.iter().map(|value| value.to_string()).collect();
        assert_eq!((name, rust), (name, script_list(name)));
    }
}

#[test]
fn a_note_to_edit_is_handed_over_as_found() {
    let page = |json: &str| format!(r#"<html><script type="application/json" id="noter-document">{json}</script></html>"#);
    // A field nothing here knows, and a lone surrogate a Rust string cannot hold, are the window's to keep.
    let json = r#"{"title":"\ud800","future":{"a":[1]},"pages":[{"new":true}]}"#;
    assert_eq!(editable(&page(json)), Some(json));
    assert_eq!(editable(json), Some(json));
    let drawing = r#"{"elements":[]}"#;
    assert_eq!(editable(drawing), Some(drawing));
    for none in ["{}", r#"{"pages":{}}"#, r#"{"pages":[}"#, r#"{"elements":"x","pages":3}"#, "null", "[]"] {
        assert_eq!(editable(&page(none)), None, "{none}");
    }
    assert_eq!(editable("<html></html>"), None);
}

/// The documents shared with the window (`test/reader-cases.test.ts`).
#[test]
fn the_shared_documents_are_read_as_the_file_says() {
    let cases: serde_json::Value = serde_json::from_str(include_str!("../../../test/fixtures/reader-cases.json")).expect("the cases are JSON");
    for case in cases.as_array().expect("a list of cases") {
        let read: serde_json::Value = serde_json::from_str(&read_text(&case["raw"].to_string()).unwrap()).unwrap();
        assert_eq!(read, case["doc"], "{}", case["name"]);
    }
}
