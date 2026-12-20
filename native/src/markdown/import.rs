//! Markdown files read for a folder import (`readVaultFolder`,
//! src/bun/vault.ts): each file as the page `markdownToPages(source,
//! title, options)[0]` (src/shared/markdown.ts) makes, as JSON, many
//! files at once on every core.
//!
//! The same parser as the workspace store's reader (blocks.rs, inline.rs,
//! frontmatter.rs), giving the whole page instead of its index entry. A
//! file with a picture or an embed in it (`![`, `<img`) is given back
//! empty: the script resolves those against the vault's files, in the
//! walk's order, with its picture budget. So is anything the store's
//! reader leaves to the script (a review exported with the page, text
//! that is not UTF-8, front matter the script would throw on). The
//! differential tests (src/bun/vaultimport.native.test.ts) hold the pages
//! to the script's, ids aside (random, compared by order of first use).

use super::blocks;
use super::frontmatter;
use super::js::{trim, Bail, R};
use super::json::{self, V};
use super::new_id;
use super::rich;
use napi_derive::napi;
use rayon::prelude::*;

/// Whether the script must read the file: it embeds or shows a picture.
fn needs_script(source: &str) -> bool {
    if source.contains("![") {
        return true;
    }
    // `<img`, any case.
    source.as_bytes().windows(4).any(|w| w[0] == b'<' && w[1..].eq_ignore_ascii_case(b"img"))
}

/// One file's text as its page's JSON (`markdownToPages(source, title)[0]`).
pub fn import_page(source: &str, title: &str) -> R<String> {
    if needs_script(source) {
        return Err(Bail);
    }
    let (data, text) = frontmatter::parse_front_matter(source)?;
    if text.contains("<!-- comments\n") {
        // A review exported with the page: its threads are read in script.
        return Err(Bail);
    }
    let lines: Vec<&str> = text.split('\n').collect();
    let mut blocks = blocks::parse_blocks(&lines)?;
    if let Some(first) = blocks.first() {
        if first.get("kind").and_then(V::as_str) == Some("heading")
            && first.get("level") == Some(&V::int(1))
            && rich::plain_text(first.get("html").and_then(V::as_str).unwrap_or("")).to_lowercase() == trim(title).to_lowercase()
        {
            blocks.remove(0);
        }
    }
    if blocks.is_empty() {
        blocks.push(blocks::paragraph(String::new()));
    }
    let properties: Vec<V> = frontmatter::properties_of(data)
        .into_iter()
        .map(|property| V::obj(vec![("key", V::S(property.key)), ("type", V::s(property.kind)), ("value", property.value)]))
        .collect();
    // `newPage(title || "Untitled page", blocks)`, its keys in that order, then `page.properties = …`.
    let page = V::obj(vec![
        ("id", V::S(new_id("pg"))),
        ("title", V::s(if title.is_empty() { "Untitled page" } else { title })),
        ("showTitle", V::B(true)),
        ("role", V::s("content")),
        ("orientation", V::s("portrait")),
        ("level", V::int(0)),
        ("folderKind", V::s("")),
        ("properties", V::A(properties)),
        ("blocks", V::A(blocks)),
    ]);
    let mut out = String::with_capacity(source.len() * 2 + 256);
    json::write(&mut out, &page);
    Ok(out)
}

fn import_path(path: &str, title: &str) -> R<String> {
    let bytes = std::fs::read(path).map_err(|_| Bail)?;
    let source = String::from_utf8(bytes).map_err(|_| Bail)?;
    import_page(&source, title)
}

/// The files at `paths`, each with its page title, read on every core:
/// each page's JSON, or "" where the script must read the file.
#[napi]
pub fn read_markdown_pages(paths: Vec<String>, titles: Vec<String>) -> Vec<String> {
    paths
        .par_iter()
        .enumerate()
        .map(|(i, path)| import_path(path, titles.get(i).map(String::as_str).unwrap_or("")).unwrap_or_default())
        .collect()
}

/// One text read as the page titled `title` (the differential tests).
#[napi]
pub fn read_markdown_page_text(source: String, title: String) -> String {
    import_page(&source, &title).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pictures_and_embeds_are_left_to_the_script() {
        assert!(import_page("![[x.png]]", "a").is_err());
        assert!(import_page("text ![alt](x.png)", "a").is_err());
        assert!(import_page("<IMG src=x>", "a").is_err());
        assert!(import_page("a <!-- comments\nx\n-->", "a").is_err());
    }

    #[test]
    fn a_page_in_the_script_s_shape() {
        let json = import_page("---\ntags: [a, b]\ncount: 3\n---\n# Title\n\nHello *world*", "Title").unwrap();
        assert!(json.starts_with("{\"id\":\"pg"));
        assert!(json.contains("\"title\":\"Title\",\"showTitle\":true,\"role\":\"content\",\"orientation\":\"portrait\",\"level\":0,\"folderKind\":\"\""));
        assert!(json.contains("{\"key\":\"tags\",\"type\":\"list\",\"value\":[\"a\",\"b\"]}"));
        assert!(json.contains("{\"key\":\"count\",\"type\":\"number\",\"value\":3}"));
        // The first heading only repeated the title: gone.
        assert!(!json.contains("\"heading\""));
        assert!(json.contains("Hello <i>world</i>"));
    }

    #[test]
    fn an_empty_file_is_one_empty_paragraph_and_no_title_is_untitled() {
        let json = import_page("", "").unwrap();
        assert!(json.contains("\"title\":\"Untitled page\""));
        assert!(json.contains("\"blocks\":[{\"kind\":\"paragraph\""));
        assert!(json.contains("\"html\":\"\"}]"));
    }
}
