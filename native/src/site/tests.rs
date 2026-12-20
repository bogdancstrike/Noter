//! The site builder's own tests; src/bun/sitebuild.test.ts holds whole
//! sites to the TypeScript builder byte for byte.

use super::*;

fn note(title: &str, pages: &str) -> Note {
    serde_json::from_str(&format!(r#"{{"title":{:?},"doc":{{"title":{:?},"pages":{}}}}}"#, title, title, pages)).expect("a note")
}

fn meta(knowledge_base: bool) -> Meta {
    Meta { options: Options { title: "Site".into(), knowledge_base, ..Default::default() }, built_at: "2026-01-01T00:00:00.000Z".into(), assets: Assets::default() }
}

fn file<'a>(built: &'a Built, path: &str) -> &'a str {
    &built.files.iter().find(|f| f.path == path).unwrap_or_else(|| panic!("no {}", path)).content
}

#[test]
fn slugs_and_urls() {
    assert_eq!(slugify("Café déjà vu"), "cafe-deja-vu");
    assert_eq!(slugify("!!!"), "page");
    assert_eq!(slugify("ﬁnal İstanbul"), "final-istanbul");
    assert_eq!(slugify(&"A".repeat(70)), "a".repeat(60));
    assert_eq!(slugify(&format!("{} b", "a".repeat(59))), "a".repeat(59));
    assert_eq!(relative_url("a/b/index.html", "c/index.html"), "../../c/index.html");
    assert_eq!(relative_url("index.html", "c/index.html"), "c/index.html");
}

#[test]
fn search_text_drops_markup_and_pictures() {
    assert_eq!(search_text("<svg>x</svg>a<script>b</script>c<style>d</style>e"), "a c e");
    assert_eq!(search_text("<p>a &amp; b</p>"), "a & b");
    assert_eq!(search_text("<svgx>k</svgx>"), "k");
    assert_eq!(search_text("a <> b"), "a <> b");
}

const LINKED: &str = r##"[
 {"id":"pgHome","title":"Home","role":"content","orientation":"portrait","level":0,"blocks":[{"kind":"paragraph","id":"b1","html":"Read the <a href=\"#pgGuide\">guide</a> and <a href=\"#pgGone\">gone</a>."}]},
 {"id":"pgGuide","title":"Guide","role":"content","orientation":"portrait","level":0,"blocks":[{"kind":"paragraph","id":"b2","html":"<a href=\"#pgInstall\">install</a>"}]},
 {"id":"pgInstall","title":"Install","role":"content","orientation":"portrait","level":1,"blocks":[{"kind":"paragraph","id":"b3","html":"<a href=\"#pgGuide\">a</a> <a href=\"#pgGuide\">b</a> <a href=\"#b1\">block</a>"}]}
]"##;

#[test]
fn a_site_tree_links_and_manifest() {
    let built = build(&[note("Wiki", LINKED)], &meta(false));
    let paths: Vec<&str> = built.files.iter().map(|f| f.path.as_str()).collect();
    assert_eq!(paths, ["index.html", "home/index.html", "guide/index.html", "guide/install/index.html", "assets/site.css", "assets/site.js", "assets/search-index.js", "site.json"]);
    let home = file(&built, "home/index.html");
    assert!(home.contains(r#"<a href="../guide/index.html">guide</a>"#));
    assert!(home.contains(r#"<a data-unpublished="true" title="Not published">gone</a>"#));
    let install = file(&built, "guide/install/index.html");
    assert!(install.contains(r#"<a href="../../home/index.html#b1">block</a>"#));
    assert!(install.contains(r#"<details open><summary><a href="../../guide/index.html">Guide</a></summary>"#));
    assert!(file(&built, "site.json").starts_with("{\n  \"generator\": \"Noter\",\n  \"format\": 1,\n  \"title\": \"Site\""));
    assert!(file(&built, "assets/search-index.js").starts_with(r#"window.NOTER_SEARCH=[{"t":"Home","u":"home/index.html","h":[],"x":"Read the guide and gone ."}"#));
}

#[test]
fn a_knowledge_base_has_backlinks_and_a_graph_page() {
    let built = build(&[note("Wiki", LINKED)], &meta(true));
    let guide = file(&built, "guide/index.html");
    assert!(guide.contains(r#"<h2>Linked from</h2><ul><li><a href="../home/index.html">Home</a></li><li><a href="../guide/install/index.html">Install</a></li></ul>"#), "{}", guide);
    // Guide → Install, Home → Guide, Install → Guide (once), Install → Home.
    assert_eq!(built.edges, vec![0, 1, 1, 2, 2, 1, 2, 0]);
    assert_eq!(built.tops, vec![0, 1, 1]);
    let graph = file(&built, "graph.html");
    assert!(graph.contains(GRAPH_MARK));
    assert!(graph.contains("3 pages and 4 links between them."));
}

#[test]
fn pictures_become_files_once() {
    let pages = r##"[{"id":"p","title":"P","role":"content","orientation":"portrait","level":0,"blocks":[
      {"kind":"image","id":"i1","src":"data:image/png;base64,AAAA","alt":"","caption":"","width":100,"align":"center","radius":0,"border":false},
      {"kind":"image","id":"i2","src":"data:image/png;base64,AAAA","alt":"","caption":"","width":100,"align":"center","radius":0,"border":false},
      {"kind":"image","id":"i3","src":"data:image/svg+xml,%3Csvg%3E","alt":"","caption":"","width":100,"align":"center","radius":0,"border":false},
      {"kind":"image","id":"i4","src":"data:image/svg+xml,%E0%A4%A","alt":"","caption":"","width":100,"align":"center","radius":0,"border":false}]}]"##;
    let built = build(&[note("N", pages)], &meta(false));
    let media: Vec<(&str, &str, bool)> = built.files.iter().filter(|f| f.path.starts_with("assets/media/")).map(|f| (f.path.as_str(), f.content.as_str(), f.base64)).collect();
    assert_eq!(media.len(), 2);
    assert_eq!(media[0].1, "AAAA");
    assert!(media[0].2);
    assert_eq!(media[1].1, "<svg>");
    let page = file(&built, "p/index.html");
    assert!(page.contains(r#"src="data:image/svg+xml,%E0%A4%A""#), "a picture that does not decode stays");
}

#[test]
fn big_sites_put_the_navigation_in_a_script() {
    let pages: Vec<String> = (0..NAV_INLINE_MAX + 1).map(|i| format!(r#"{{"id":"p{i}","title":"Page {i}","role":"content","orientation":"portrait","level":0,"blocks":[]}}"#)).collect();
    let built = build(&[note("Big", &format!("[{}]", pages.join(",")))], &meta(false));
    let page = file(&built, "page-0/index.html");
    assert!(page.contains(r#"<nav id="site-nav" class="site-nav" aria-label="Pages" data-page="page-0/index.html"></nav>"#));
    assert!(page.contains(r#"<script src="../assets/nav.js"></script>"#));
    assert!(file(&built, "assets/nav.js").starts_with(r#"window.NOTER_NAV=[["Page 0","page-0/index.html"],"#));
}

#[test]
fn bad_json_is_an_error_not_a_crash() {
    assert!(build_from_json(&["{".into()], "{}").is_err());
    assert!(build_from_json(&[r#"{"title":"x\ud800","doc":{"pages":[]}}"#.into()], "{}").is_err());
    assert!(build_from_json(&[], "{}").is_ok());
}
