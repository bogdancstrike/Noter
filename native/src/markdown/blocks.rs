//! `parseBlocks` and what it calls (src/shared/markdown.ts): a Markdown
//! body as Noter blocks, shaped as `src/shared/document.ts` makes them.
//! Read as the workspace store reads a file: no attachments or canvases
//! resolved, so only `data:` and web pictures become pictures.

use super::inline::parse_inline;
use super::js::{is_ws, js_re, trim, utf16_len, Bail, R};
use super::json::V;
use super::new_id;
use super::rich::{plain_text, sanitize_html};

/* ----------------------------- the blocks ----------------------------- */

pub fn heading(html: String, level: i64) -> V {
    V::obj(vec![("kind", V::s("heading")), ("id", V::S(new_id("h"))), ("level", V::int(level)), ("html", V::S(html))])
}

pub fn paragraph(html: String) -> V {
    V::obj(vec![("kind", V::s("paragraph")), ("id", V::S(new_id("p"))), ("html", V::S(html))])
}

fn code(text: String, language: String) -> V {
    V::obj(vec![("kind", V::s("code")), ("id", V::S(new_id("c"))), ("text", V::S(text)), ("language", V::S(language))])
}

fn divider() -> V {
    V::obj(vec![("kind", V::s("divider")), ("id", V::S(new_id("hr")))])
}

fn quote(html: String, cite: String) -> V {
    V::obj(vec![("kind", V::s("quote")), ("id", V::S(new_id("q"))), ("html", V::S(html)), ("cite", V::S(cite))])
}

fn table_row(cells: Vec<String>) -> V {
    let id = new_id("tr");
    let cells = cells.into_iter().map(|html| V::obj(vec![("id", V::S(new_id("td"))), ("html", V::S(html))])).collect();
    V::obj(vec![("id", V::S(id)), ("cells", V::A(cells))])
}

/// `image(src, alt)`. The bytes of a `data:` picture are not kept: nothing
/// the store reads looks at `src` beyond whether there is one.
fn image(src: &str, alt: &str) -> V {
    let kept = if image_source(src).is_empty() { "" } else { "src" };
    V::obj(vec![
        ("kind", V::s("image")),
        ("id", V::S(new_id("im"))),
        ("src", V::s(kept)),
        ("alt", V::s(alt)),
        ("caption", V::s("")),
        ("width", V::int(100)),
        ("align", V::s("center")),
        ("radius", V::int(6)),
        ("border", V::B(false)),
    ])
}

/// `imageSource`: the picture's address when it is one a note may carry, else "".
pub fn image_source(value: &str) -> &str {
    let src = trim(value);
    if js_re!(r"^data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/=\s]*$", i).is_match(src) || js_re!(r"^(https?|file):\/\/", i).is_match(src) {
        src
    } else {
        ""
    }
}

fn set(block: &mut V, key: &str, value: V) {
    if let Some(slot) = block.get_mut(key) {
        *slot = value;
    }
}

/* ----------------------------- patterns ----------------------------- */

struct Fence<'a> {
    mark: &'a str,
    language: &'a str,
}

/// `/^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)[^`]*$/`
fn fence(line: &str) -> Option<Fence<'_>> {
    let caps = js_re!(r"^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)[^`]*$").captures(line)?;
    Some(Fence { mark: caps.get(1).unwrap().as_str(), language: caps.get(2).map_or("", |m| m.as_str()) })
}

/// `HEADING.exec(line)`: the number of `#` and the text (None: no text group).
fn heading_match(line: &str) -> Option<(usize, Option<&str>)> {
    let caps = js_re!(r"^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$").captures(line)?;
    Some((caps[1].len(), caps.get(2).map(|m| m.as_str())))
}

fn is_rule(line: &str) -> bool {
    // /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/
    let spaces = line.len() - line.trim_start_matches(' ').len();
    if spaces > 3 {
        return false;
    }
    let rest = &line[spaces..];
    let Some(mark) = rest.chars().next().filter(|c| matches!(c, '-' | '*' | '_')) else { return false };
    let mut count = 0;
    for c in rest.chars() {
        if c == mark {
            count += 1;
        } else if c != ' ' && c != '\t' {
            return false;
        }
    }
    count >= 3
}

struct ListMatch<'a> {
    indent: &'a str,
    marker: &'a str,
    text: Option<&'a str>,
}

/// `/^([ \t]*)([-*+]|\d{1,9}[.)])(?:[ \t]+(.*)|[ \t]*$)/`
fn list_match(line: &str) -> Option<ListMatch<'_>> {
    let caps = js_re!(r"^([ \t]*)([-*+]|\d{1,9}[.)])(?:[ \t]+(.*)|[ \t]*$)").captures(line)?;
    Some(ListMatch { indent: caps.get(1).unwrap().as_str(), marker: caps.get(2).unwrap().as_str(), text: caps.get(3).map(|m| m.as_str()) })
}

fn is_quote(line: &str) -> bool {
    let spaces = line.len() - line.trim_start_matches(' ').len();
    spaces <= 3 && line[spaces..].starts_with('>')
}

/// `/^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/`
fn is_table_rule(line: &str) -> bool {
    let chars: Vec<char> = line.chars().collect();
    let n = chars.len();
    let mut k = 0;
    let skip_ws = |k: &mut usize| {
        while *k < n && is_ws(chars[*k]) {
            *k += 1;
        }
    };
    let cell = |k: &mut usize| -> bool {
        let mut j = *k;
        if j < n && chars[j] == ':' {
            j += 1;
        }
        let dashes = j;
        while j < n && chars[j] == '-' {
            j += 1;
        }
        if j == dashes {
            return false;
        }
        if j < n && chars[j] == ':' {
            j += 1;
        }
        while j < n && is_ws(chars[j]) {
            j += 1;
        }
        *k = j;
        true
    };
    skip_ws(&mut k);
    if k < n && chars[k] == '|' {
        k += 1;
    }
    skip_ws(&mut k);
    if !cell(&mut k) {
        return false;
    }
    loop {
        if k < n && chars[k] == '|' {
            let mut j = k + 1;
            skip_ws(&mut j);
            if cell(&mut j) {
                k = j;
                continue;
            }
            k += 1;
        }
        skip_ws(&mut k);
        return k == n;
    }
}

fn is_embed(line: &str) -> bool {
    js_re!(r"^\s*!\[\[([^\]]+)\]\]\s*$").is_match(line)
}

fn is_math_fence(line: &str) -> bool {
    trim(line) == "$$"
}

fn table_starts(line: &str, next: Option<&str>) -> bool {
    line.contains('|') && next.is_some_and(|next| is_table_rule(next) && next.contains('-'))
}

fn starts_block(line: &str, next: Option<&str>) -> bool {
    fence(line).is_some()
        || heading_match(line).is_some()
        || is_rule(line)
        || is_quote(line)
        || list_match(line).is_some_and(|m| m.text.is_some_and(|t| !t.is_empty()))
        || is_math_fence(line)
        || table_starts(line, next)
}

/// `looksHardWrapped`: paragraphs wrapped by an editor at a fixed width.
fn looks_hard_wrapped(lines: &[&str]) -> bool {
    let mut paragraphs = 0;
    let mut wrapped = 0;
    let mut run: Vec<&str> = Vec::new();
    let mut fenced = false;
    let close = |run: &mut Vec<&str>, paragraphs: &mut i32, wrapped: &mut i32| {
        if run.len() > 1 {
            *paragraphs += 1;
            let body = &run[..run.len() - 1];
            if body.iter().all(|line| utf16_len(trim(line)) >= 40 && utf16_len(line) <= 110 && !(line.ends_with("  ") || line.ends_with('\\'))) {
                *wrapped += 1;
            }
        }
        run.clear();
    };
    for &line in lines {
        if fence(line).is_some() {
            fenced = !fenced;
            close(&mut run, &mut paragraphs, &mut wrapped);
            continue;
        }
        if fenced {
            continue;
        }
        let plain = !trim(line).is_empty() && heading_match(line).is_none() && list_match(line).is_none() && !is_quote(line) && !line.contains('|') && !line.trim_start_matches(is_ws).starts_with('<');
        if plain {
            run.push(line);
        } else {
            close(&mut run, &mut paragraphs, &mut wrapped);
        }
    }
    close(&mut run, &mut paragraphs, &mut wrapped);
    paragraphs >= 3 && wrapped as f64 / paragraphs as f64 >= 0.6
}

/* ------------------------------ HTML ------------------------------ */

/// `decodeEntities` (markdown.ts); Bail where `String.fromCodePoint` throws or makes a lone surrogate.
fn decode_entities(text: &str) -> R<String> {
    if !text.contains('&') {
        return Ok(text.to_owned());
    }
    let mut failed = false;
    let out = js_re!(r"&(#x[0-9a-f]+|#\d+|[a-z]+\d*);", i).replace_all(text, |caps: &regex::Captures| {
        let lower = caps[1].to_ascii_lowercase();
        let code = if let Some(hex) = lower.strip_prefix("#x") {
            u32::from_str_radix(hex.trim_start_matches('0'), 16).ok().or(if hex.trim_start_matches('0').is_empty() { Some(0) } else { None })
        } else if lower.starts_with('#') && lower != "#39" {
            let digits = lower[1..].trim_start_matches('0');
            if digits.is_empty() { Some(0) } else { digits.parse::<u32>().ok() }
        } else {
            return match lower.as_str() {
                "amp" => "&".into(),
                "lt" => "<".into(),
                "gt" => ">".into(),
                "quot" => "\"".into(),
                "apos" | "#39" => "'".into(),
                "nbsp" => "\u{A0}".into(),
                _ => caps[0].to_owned(),
            };
        };
        match code.and_then(char::from_u32) {
            Some(c) => c.to_string(),
            None => {
                failed = true;
                String::new()
            }
        }
    });
    if failed {
        return Err(Bail);
    }
    Ok(out.into_owned())
}

/// `tagAttr`: an attribute of one HTML tag, entities decoded.
fn tag_attr(tag: &str, name: &str) -> R<String> {
    let re = match name {
        "src" => js_re!(r#"\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))"#, i),
        "alt" => js_re!(r#"\salt\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))"#, i),
        "width" => js_re!(r#"\swidth\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))"#, i),
        "title" => js_re!(r#"\stitle\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))"#, i),
        "href" => js_re!(r#"\shref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))"#, i),
        _ => unreachable!(),
    };
    let value = re.captures(tag).and_then(|caps| caps.get(1).or(caps.get(2)).or(caps.get(3)).map(|m| m.as_str().to_owned())).unwrap_or_default();
    decode_entities(&value)
}

/// `Number.parseInt(text, 10)` as a double (NaN when no digits).
fn parse_int(text: &str) -> f64 {
    let t = text.trim_start_matches(is_ws);
    let (sign, digits) = match t.as_bytes().first() {
        Some(b'-') => (-1.0, &t[1..]),
        Some(b'+') => (1.0, &t[1..]),
        _ => (1.0, t),
    };
    let run: String = digits.chars().take_while(|c| c.is_ascii_digit()).collect();
    if run.is_empty() {
        return f64::NAN;
    }
    sign * run.parse::<f64>().unwrap_or(f64::NAN)
}

/// `s.replace(/<(a|b)>([\s\S]*?)<\/\1>/gi, wrap)`: a pair of tags of one name (either of `names`, tried in order).
fn replace_pairs(s: &str, names: &[&str], wrap: &str) -> String {
    let b = s.as_bytes();
    let mut out = String::with_capacity(s.len());
    let mut start = 0;
    let mut i = 0;
    'scan: while i < b.len() {
        if b[i] == b'<' {
            for name in names {
                let open_end = i + 1 + name.len();
                if open_end < b.len() && b[i + 1..open_end].eq_ignore_ascii_case(name.as_bytes()) && b[open_end] == b'>' {
                    let content = open_end + 1;
                    let mut k = content;
                    while k + 3 + name.len() <= b.len() {
                        if b[k] == b'<' && b[k + 1] == b'/' && b[k + 2..k + 2 + name.len()].eq_ignore_ascii_case(name.as_bytes()) && b[k + 2 + name.len()] == b'>' {
                            out.push_str(&s[start..i]);
                            out.push_str(wrap);
                            out.push_str(&s[content..k]);
                            out.push_str(wrap);
                            i = k + 3 + name.len();
                            start = i;
                            continue 'scan;
                        }
                        k += 1;
                    }
                }
            }
        }
        i += 1;
    }
    out.push_str(&s[start..]);
    out
}

/// `htmlInline`: inline HTML as Markdown the inline reader takes.
fn html_inline(html: &str) -> R<String> {
    let s = js_re!(r"\s*\n\s*").replace_all(html, " ");
    let mut failed = false;
    let s = js_re!(r"<a\b[^>]*>([\s\S]*?)<\/a>", i).replace_all(&s, |caps: &regex::Captures| {
        let href = match tag_attr(&caps[0], "href") {
            Ok(href) => href,
            Err(_) => {
                failed = true;
                String::new()
            }
        };
        if href.is_empty() {
            caps[1].to_owned()
        } else {
            let label = js_re!(r"<[^>]+>").replace_all(&caps[1], "");
            format!("[{}]({href})", trim(&label))
        }
    });
    if failed {
        return Err(Bail);
    }
    let s = replace_pairs(&s, &["b", "strong"], "**");
    let s = replace_pairs(&s, &["i", "em"], "*");
    let s = replace_pairs(&s, &["code"], "`");
    let s = js_re!(r"<br\s*\/?>", i).replace_all(&s, "\n");
    let s = js_re!(r"<\/?[a-z][^>]*>", i).replace_all(&s, "");
    let s = s.split('\n').map(trim).collect::<Vec<_>>().join("\n");
    let s = js_re!(r"\n{2,}").replace_all(&s, "\n");
    let s = decode_entities(&s)?;
    Ok(s.trim_matches('\n').to_owned())
}

/// `htmlToBlocks`: a block of HTML in a Markdown file, as blocks.
fn html_to_blocks(html: &str, inline: &dyn Fn(&str) -> String) -> R<Vec<V>> {
    let mut blocks = Vec::new();
    let source = js_re!(r"<!--[\s\S]*?-->").replace_all(html, "");
    let splitter = js_re!(r"(<h[1-6][^>]*>[\s\S]*?<\/h[1-6]>|<hr\s*\/?>)", i);
    let mut pieces: Vec<&str> = Vec::new();
    let mut last = 0;
    for m in splitter.find_iter(&source) {
        pieces.push(&source[last..m.start()]);
        pieces.push(m.as_str());
        last = m.end();
    }
    pieces.push(&source[last..]);
    let img = js_re!(r"<img\b[^>]*>", i);
    for piece in pieces {
        if trim(piece).is_empty() {
            continue;
        }
        let t = trim(piece);
        if let Some((level, inner)) = heading_tag(t) {
            blocks.push(heading(inline(&html_inline(inner)?), level.min(3)));
            continue;
        }
        if t.len() >= 3 && t.as_bytes()[..3].eq_ignore_ascii_case(b"<hr") {
            blocks.push(divider());
            continue;
        }
        let images: Vec<&str> = img.find_iter(piece).map(|m| m.as_str()).collect();
        let without = img.replace_all(piece, "");
        let words = html_inline(&without)?;
        let words = js_re!(r"[·|•]").replace_all(&words, " ");
        let words = trim(&words);
        if images.len() == 1 && words.is_empty() {
            let tag = images[0];
            let url = tag_attr(tag, "src")?;
            let src = image_source(&url).to_owned();
            if !src.is_empty() {
                let mut picture = image(&src, &tag_attr(tag, "alt")?);
                let width = parse_int(&tag_attr(tag, "width")?);
                if width > 0.0 && width < 400.0 {
                    set(&mut picture, "width", V::int(10f64.max((width / 900.0 * 100.0).round()) as i64));
                }
                if js_re!(r#"align\s*=\s*"?center"#, i).is_match(piece) {
                    set(&mut picture, "align", V::s("center"));
                }
                blocks.push(picture);
                continue;
            }
        }
        if images.len() > 1 && words.is_empty() {
            let mut names = Vec::new();
            for tag in &images {
                let alt = tag_attr(tag, "alt")?;
                let name = if alt.is_empty() { tag_attr(tag, "title")? } else { alt };
                if !name.is_empty() {
                    names.push(name);
                }
            }
            if !names.is_empty() {
                blocks.push(paragraph(inline(&names.join(" · "))));
            }
            continue;
        }
        let mut failed = false;
        let alts = img.replace_all(piece, |caps: &regex::Captures| match tag_attr(&caps[0], "alt") {
            Ok(alt) => alt,
            Err(_) => {
                failed = true;
                String::new()
            }
        });
        if failed {
            return Err(Bail);
        }
        let text = html_inline(&alts)?;
        let text = trim(&text);
        if !text.is_empty() {
            blocks.push(paragraph(inline(text)));
        }
    }
    Ok(blocks)
}

/// `/^<h([1-6])[^>]*>([\s\S]*?)<\/h\1>$/i`: the level and the inside.
fn heading_tag(t: &str) -> Option<(i64, &str)> {
    let b = t.as_bytes();
    if b.len() < 3 || b[0] != b'<' || !(b[1] == b'h' || b[1] == b'H') || !(b'1'..=b'6').contains(&b[2]) {
        return None;
    }
    let digit = b[2];
    let open = t[3..].find('>')? + 3;
    let content = open + 1;
    if content + 5 > b.len() {
        return None;
    }
    let tail = &b[b.len() - 5..];
    if !(tail[0] == b'<' && tail[1] == b'/' && (tail[2] == b'h' || tail[2] == b'H') && tail[3] == digit && tail[4] == b'>') {
        return None;
    }
    Some(((digit - b'0') as i64, &t[content..t.len() - 5]))
}

/* ---------------------------- tables ---------------------------- */

fn split_row(line: &str) -> Vec<String> {
    let mut text = trim(line);
    if let Some(rest) = text.strip_prefix('|') {
        text = rest;
    }
    if text.ends_with('|') && !text.ends_with("\\|") {
        text = &text[..text.len() - 1];
    }
    let b = text.as_bytes();
    let mut cells = Vec::new();
    let mut current = String::new();
    let mut in_code = false;
    let mut in_wiki = 0;
    let mut i = 0;
    let mut piece_start = 0;
    while i < b.len() {
        let c = b[i];
        if c == b'\\' && b.get(i + 1) == Some(&b'|') {
            current.push_str(&text[piece_start..i]);
            current.push_str(if in_wiki > 0 { "|" } else { "\\|" });
            i += 2;
            piece_start = i;
            continue;
        }
        if c == b'`' {
            in_code = !in_code;
        }
        if b[i..].starts_with(b"[[") {
            in_wiki += 1;
        }
        if b[i..].starts_with(b"]]") && in_wiki > 0 {
            in_wiki -= 1;
        }
        if c == b'|' && !in_code && in_wiki == 0 {
            current.push_str(&text[piece_start..i]);
            cells.push(trim(&current).to_owned());
            current.clear();
            i += 1;
            piece_start = i;
            continue;
        }
        i += 1;
    }
    current.push_str(&text[piece_start..]);
    cells.push(trim(&current).to_owned());
    cells
}

/// `CELL_IMAGE.exec(cell)`: alt and address of a cell that is only a picture.
fn cell_image(cell: &str) -> Option<(String, String)> {
    let caps = js_re!(r#"^\s*(?:\[\s*)?!\[([^\]]*)\]\(\s*<?([^)>\s]+)>?(?:\s+"[^"]*")?\s*\)(?:\s*\]\([^)]*\))?\s*$"#).captures(cell)?;
    Some((caps[1].to_owned(), caps[2].to_owned()))
}

fn gallery_of(rows: &[Vec<String>], inline: &dyn Fn(&str) -> String) -> Option<Vec<V>> {
    let cells: Vec<&String> = rows.iter().flatten().filter(|cell| !trim(cell).is_empty()).collect();
    let pictures = cells.iter().filter(|cell| cell_image(cell).is_some()).count();
    if pictures < 2 || pictures * 3 < cells.len() {
        return None;
    }
    let mut blocks = Vec::new();
    let mut labels: Vec<String> = Vec::new();
    for row in rows {
        if !row.iter().any(|cell| cell_image(cell).is_some()) {
            labels = row.iter().map(|cell| trim(&plain_text(&inline(cell))).to_owned()).collect();
            continue;
        }
        for (column, cell) in row.iter().enumerate() {
            let Some((alt, url)) = cell_image(cell) else { continue };
            let src = image_source(&url).to_owned();
            let caption = labels.get(column).filter(|l| !l.is_empty()).cloned().unwrap_or_else(|| alt.clone());
            if src.is_empty() {
                blocks.push(paragraph(inline(&caption)));
                continue;
            }
            let mut picture = image(&src, &alt);
            set(&mut picture, "caption", V::S(caption));
            set(&mut picture, "border", V::B(true));
            blocks.push(picture);
        }
        labels.clear();
    }
    Some(blocks)
}

/* ----------------------------- lists ----------------------------- */

struct RawItem {
    depth: usize,
    text: String,
    done: bool,
    task: bool,
    ordered: bool,
}

/// Columns of leading whitespace, a tab counting to the next multiple of four.
fn columns(space: &str) -> usize {
    let mut col = 0;
    for c in space.chars() {
        col = if c == '\t' { col + 4 - (col % 4) } else { col + 1 };
    }
    col
}

fn leading_ws(s: &str) -> &str {
    &s[..s.len() - s.trim_start_matches(is_ws).len()]
}

/// `/^\s+\S/`
fn is_indented(s: &str) -> bool {
    let lead = leading_ws(s);
    !lead.is_empty() && lead.len() < s.len()
}

fn parse_list(lines: &[&str], start: usize) -> R<(Vec<Vec<RawItem>>, usize)> {
    let mut groups: Vec<Vec<RawItem>> = vec![Vec::new()];
    let mut stack: Vec<usize> = Vec::new();
    let mut i = start;
    let mut last_blank = false;
    while i < lines.len() {
        let line = lines[i];
        if let Some(m) = list_match(line).filter(|m| m.text.is_some()) {
            let col = columns(m.indent);
            while stack.last().is_some_and(|&top| top > col) {
                stack.pop();
            }
            if stack.last().map_or(true, |&top| top < col) {
                stack.push(col);
            }
            let depth = stack.len() - 1;
            let ordered = m.marker.bytes().any(|b| b.is_ascii_digit());
            let mut text = m.text.unwrap_or("");
            let mut done = false;
            let mut task = false;
            if let Some(found) = js_re!(r"^\[([ xX])\](?:\s+|$)").captures(text) {
                task = true;
                done = &found[1] != " ";
                text = &text[found[0].len()..];
            }
            let item = RawItem { depth, text: text.to_owned(), done, task, ordered };
            let group = groups.last_mut().unwrap();
            if depth == 0 && !group.is_empty() {
                let first = group.iter().find(|entry| entry.depth == 0).ok_or(Bail)?;
                if first.ordered != ordered {
                    groups.push(vec![item]);
                } else {
                    group.push(item);
                }
            } else {
                group.push(item);
            }
            last_blank = false;
            i += 1;
            continue;
        }
        if trim(line).is_empty() {
            let mut next = i + 1;
            while next < lines.len() && trim(lines[next]).is_empty() {
                next += 1;
            }
            let following = lines.get(next).copied();
            if let Some(following) = following {
                if list_match(following).is_some_and(|m| m.text.is_some()) || (is_indented(following) && columns(leading_ws(following)) >= 2) {
                    i = next;
                    last_blank = true;
                    continue;
                }
            }
            break;
        }
        let indented = is_indented(line);
        if (indented || !last_blank) && !starts_block(line, lines.get(i + 1).copied()) {
            let group = groups.last_mut().unwrap();
            let Some(last) = group.last_mut() else { break };
            last.text.push('\n');
            last.text.push_str(trim(line));
            i += 1;
            continue;
        }
        break;
    }
    Ok((groups.into_iter().filter(|g| !g.is_empty()).collect(), i))
}

fn list_block(items: Vec<RawItem>, inline: &dyn Fn(&str) -> String) -> V {
    let style = if items.iter().any(|item| item.task) {
        "todo"
    } else if items.first().is_some_and(|item| item.ordered) {
        "ordered"
    } else {
        "bullet"
    };
    let id = new_id("ul");
    let entries = items
        .into_iter()
        .map(|item| {
            V::obj(vec![("id", V::S(new_id("li"))), ("html", V::S(inline(&item.text))), ("indent", V::int(item.depth.min(3) as i64)), ("done", V::B(item.done))])
        })
        .collect();
    V::obj(vec![("kind", V::s("list")), ("id", V::S(id)), ("style", V::s(style)), ("items", V::A(entries))])
}

/* ---------------------------- the reader ---------------------------- */

/// `IMAGE.exec(line)`: alt and address of a line that is only a picture.
fn image_line(line: &str) -> Option<(String, String)> {
    let caps = js_re!(r#"^\s*!\[([^\]]*)\]\(\s*<?([^)>]*?)>?(?:\s+"[^"]*")?\s*\)\s*$"#).captures(line)?;
    Some((caps[1].to_owned(), caps[2].to_owned()))
}

fn is_html_block(line: &str) -> bool {
    js_re!(r"^ {0,3}<(p|div|h[1-6]|img|picture|a|center|details|summary|br|hr|table|figure)(\s|>|\/>|$)", i).is_match(line)
}

pub fn inline_html(text: &str) -> String {
    sanitize_html(&parse_inline(text))
}

/// `/^ {0,3}`{n,}\s*$/` (or `~`): the fence that closes one of `mark`.
fn closes(line: &str, mark: &str) -> bool {
    let c = mark.as_bytes()[0];
    let spaces = line.len() - line.trim_start_matches(' ').len();
    if spaces > 3 {
        return false;
    }
    let rest = &line[spaces..];
    let run = rest.bytes().take_while(|&b| b == c).count();
    run >= mark.len() && rest[run..].chars().all(is_ws)
}

pub fn parse_blocks(lines: &[&str]) -> R<Vec<V>> {
    let mut blocks: Vec<V> = Vec::new();
    let inline = |text: &str| inline_html(text);
    let soft_wraps = looks_hard_wrapped(lines);
    let mut i = 0;
    while i < lines.len() {
        let line = lines[i];
        if trim(line).is_empty() {
            i += 1;
            continue;
        }

        if let Some(rest) = trim(line).strip_prefix("%%") {
            i += 1;
            if rest.contains("%%") {
                continue;
            }
            while i < lines.len() && !lines[i].contains("%%") {
                i += 1;
            }
            i += 1;
            continue;
        }

        if let Some(f) = fence(line) {
            let mut body: Vec<&str> = Vec::new();
            i += 1;
            while i < lines.len() && !closes(lines[i], f.mark) {
                body.push(lines[i]);
                i += 1;
            }
            i += 1;
            blocks.push(code(body.join("\n"), f.language.to_owned()));
            continue;
        }

        if is_math_fence(line) {
            let mut body: Vec<&str> = Vec::new();
            i += 1;
            while i < lines.len() && !is_math_fence(lines[i]) {
                body.push(lines[i]);
                i += 1;
            }
            i += 1;
            blocks.push(code(body.join("\n"), "math".into()));
            continue;
        }

        if is_html_block(line) {
            let mut body: Vec<&str> = Vec::new();
            while i < lines.len() && !trim(lines[i]).is_empty() {
                body.push(lines[i]);
                i += 1;
            }
            blocks.extend(html_to_blocks(&body.join("\n"), &inline)?);
            continue;
        }

        if let Some((hashes, text)) = heading_match(line) {
            if !js_re!(r"^ {0,3}#{1,6}[^\s#]").is_match(line) {
                blocks.push(heading(inline(text.unwrap_or("")), hashes.min(3) as i64));
                i += 1;
                continue;
            }
        }

        if is_rule(line) {
            blocks.push(divider());
            i += 1;
            continue;
        }

        if line.contains('|') && i + 1 < lines.len() && is_table_rule(lines[i + 1]) && lines[i + 1].contains('-') {
            let mut rows: Vec<Vec<String>> = vec![split_row(line)];
            i += 2;
            while i < lines.len() && !trim(lines[i]).is_empty() && lines[i].contains('|') {
                rows.push(split_row(lines[i]));
                i += 1;
            }
            let width = rows[0].len();
            if let Some(gallery) = gallery_of(&rows, &inline) {
                blocks.extend(gallery);
                continue;
            }
            let header_blank = rows[0].iter().all(|cell| trim(cell).is_empty());
            if header_blank {
                rows.remove(0);
            }
            let id = new_id("tb");
            let mut table_rows: Vec<V> = rows.iter().map(|cells| table_row((0..width).map(|c| inline(cells.get(c).map_or("", |s| s))).collect())).collect();
            if table_rows.is_empty() {
                table_rows.push(table_row(vec![String::new(); width]));
            }
            blocks.push(V::obj(vec![("kind", V::s("table")), ("id", V::S(id)), ("header", V::B(!header_blank)), ("style", V::s("grid")), ("rows", V::A(table_rows))]));
            continue;
        }

        if is_quote(line) {
            let mut body: Vec<String> = Vec::new();
            while i < lines.len() && is_quote(lines[i]) {
                let l = lines[i];
                let spaces = l.len() - l.trim_start_matches(' ').len();
                let rest = &l[spaces + 1..];
                body.push(rest.strip_prefix(' ').unwrap_or(rest).to_owned());
                i += 1;
            }
            let mut cite = String::new();
            let callout = body.first().and_then(|first| {
                js_re!(r"^\[!([\w-]+)\][+-]?\s*(.*)$").captures(first).map(|caps| (caps[1].to_owned(), caps[2].to_owned()))
            });
            if let Some((kind, title)) = callout {
                body.remove(0);
                cite = trim(&title).to_owned();
                if cite.is_empty() {
                    let mut chars = kind.chars();
                    let first = chars.next().map(|c| c.to_ascii_uppercase()).into_iter().collect::<String>();
                    cite = format!("{first}{}", chars.as_str());
                }
            } else {
                let last = if body.len() > 1 { body.last().unwrap().clone() } else { String::new() };
                if let Some(caps) = js_re!(r"^(?:—|--)\s+(.+)$").captures(&last) {
                    body.pop();
                    cite = trim(&caps[1]).to_owned();
                    if body.last().is_some_and(|l| trim(l).is_empty()) {
                        body.pop();
                    }
                }
            }
            let bullet = js_re!(r"^\s*(?:[-*+]\s+)");
            let text = body.iter().map(|entry| bullet.replace(entry, "• ").into_owned()).collect::<Vec<_>>().join("\n");
            let cite_text = plain_text(&sanitize_html(&parse_inline(&cite)));
            blocks.push(quote(inline(trim(&text)), cite_text));
            continue;
        }

        if list_match(line).is_some_and(|m| m.text.is_some()) {
            let (groups, end) = parse_list(lines, i)?;
            for group in groups {
                blocks.push(list_block(group, &inline));
            }
            i = end;
            continue;
        }

        if let Some((alt, url)) = image_line(line) {
            let url = trim(&url);
            let src = image_source(url).to_owned();
            if !src.is_empty() {
                blocks.push(image(&src, &alt));
                i += 1;
                continue;
            }
        }

        // A paragraph: every line up to a blank one or the start of a block.
        let mut body: Vec<&str> = vec![trim(line)];
        i += 1;
        let mut setext = 0;
        while i < lines.len() && !trim(lines[i]).is_empty() {
            let next = lines[i];
            if js_re!(r"^ {0,3}=+\s*$").is_match(next) {
                setext = 1;
            } else if js_re!(r"^ {0,3}-+\s*$").is_match(next) {
                setext = 2;
            }
            if setext != 0 {
                i += 1;
                break;
            }
            if starts_block(next, lines.get(i + 1).copied()) || is_embed(next) {
                break;
            }
            body.push(trim(next));
            i += 1;
        }
        let text = if soft_wraps {
            let mut all = String::new();
            for (index, line) in body.iter().enumerate() {
                if index == 0 {
                    all.push_str(line);
                } else if all.ends_with('\\') {
                    all.pop();
                    all.push('\n');
                    all.push_str(line);
                } else {
                    all.push(' ');
                    all.push_str(line);
                }
            }
            all
        } else {
            body.join("\n")
        };
        if setext != 0 {
            blocks.push(heading(inline(&text.replace('\n', " ")), setext));
        } else {
            blocks.push(paragraph(inline(&text)));
        }
    }
    Ok(blocks)
}

