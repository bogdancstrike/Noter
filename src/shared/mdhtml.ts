/**
 * Block-level HTML in a Markdown file (a README's `<p align="center">`,
 * its badges, its `<h1>`), as blocks. In Rust: `html_to_blocks` in
 * native/src/markdown/html.rs.
 *
 * HTML left open costs what closed HTML does: every closing tag is found
 * once (`pairsOf`), instead of looked for from each opening one.
 */
import { divider, heading, image, imageSource, paragraph } from "./document";
import { decodeEntities } from "./htmltext";
import { wrapped } from "./mdemphasis";
import { safeDecode } from "./mdlinks";
import type { Block } from "./types";

/** A line that starts a block of HTML. */
export const HTML_BLOCK = /^ {0,3}<(p|div|h[1-6]|img|picture|a|center|details|summary|br|hr|table|figure)(\s|>|\/>|$)/i;

const IMG = /<img\b[^>]*>/gi;

/** An attribute of one HTML tag. */
function tagAttr(tag: string, name: string): string {
  const match = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag);
  return decodeEntities(match?.[1] ?? match?.[2] ?? match?.[3] ?? "");
}

/**
 * Headings stay headings, a picture on its own becomes a picture, a row
 * of small pictures (the badges under a README's title) becomes their
 * names, links stay links and the rest is text. `inline` reads Markdown
 * text; `resolve` finds a picture of the vault.
 */
export function htmlToBlocks(html: string, resolve: (url: string) => string | null | undefined, inline: (text: string) => string): Block[] {
  const blocks: Block[] = [];
  const addText = (piece: string) => {
    if (piece.trim()) blocks.push(...textBlocks(piece, resolve, inline));
  };
  const source = withoutComments(html);
  let from = 0;
  const rules = /<hr\s*\/?>/gi;
  const addPlain = (piece: string) => {
    piece.split(rules).forEach((part, index) => {
      if (index) blocks.push(divider());
      addText(part);
    });
  };
  for (const pair of pairsOf(source, /<h([1-6])[^>]*>/gi, /<\/h([1-6])>/gi, () => "")) {
    addPlain(source.slice(from, pair.start));
    // A heading closed as another level is only text.
    if (pair.open[1] === pair.close[1]) blocks.push(heading(inline(htmlInline(pair.inner)), Math.min(3, Number(pair.open[1])) as 1 | 2 | 3));
    else addText(source.slice(pair.start, pair.end));
    from = pair.end;
  }
  addPlain(source.slice(from));
  return blocks;
}

function textBlocks(piece: string, resolve: (url: string) => string | null | undefined, inline: (text: string) => string): Block[] {
  const images = [...tagged(piece).matchAll(IMG)].map((match) => match[0]);
  const words = htmlInline(replaceTags(piece, IMG, () => "")).replace(/[·|•]/g, " ").trim();
  if (images.length === 1 && !words) {
    const tag = images[0]!;
    const url = tagAttr(tag, "src");
    const src = imageSource(url) || resolve(safeDecode(url)) || "";
    if (src) {
      const picture = image(src, tagAttr(tag, "alt"));
      const width = Number.parseInt(tagAttr(tag, "width"), 10);
      // A small picture (a logo) stays small, centred as the HTML had it.
      // As a share of a ~900 px text column, so a 112 px logo shows at about 112 px.
      if (width > 0 && width < 400) picture.width = Math.max(10, Math.round((width / 900) * 100));
      if (/align\s*=\s*"?center/i.test(piece)) picture.align = "center";
      return [picture];
    }
  }
  if (images.length > 1 && !words) {
    // Badges: their names, in a line.
    const names = images.map((tag) => tagAttr(tag, "alt") || tagAttr(tag, "title")).filter(Boolean);
    return names.length ? [paragraph(inline(names.join(" · ")))] : [];
  }
  const text = htmlInline(replaceTags(piece, IMG, (tag) => tagAttr(tag, "alt"))).trim();
  return text ? [paragraph(inline(text))] : [];
}

/** Inline HTML as Markdown the inline reader takes: links, emphasis, breaks; other tags dropped. */
function htmlInline(html: string): string {
  // Line ends in HTML are spaces; only <br> breaks a line.
  let text = html.split("\n").map((line) => line.trim()).filter(Boolean).join(" ");
  text = replacePairs(text, /<a\b[^>]*>/gi, /<\/a>/gi, (tag, label) => {
    const href = tagAttr(tag, "href");
    return href ? `[${replaceTags(label, /<[^>]+>/g, () => "").trim()}](${href})` : label;
  });
  text = replacePairs(text, /<(b|strong)>/gi, /<\/(b|strong)>/gi, (_tag, inner) => wrapped(inner, "**"));
  text = replacePairs(text, /<(i|em)>/gi, /<\/(i|em)>/gi, (_tag, inner) => wrapped(inner, "*"));
  text = replacePairs(text, /<code>/gi, /<\/code>/gi, (_tag, inner) => `\`${inner}\``);
  text = replaceTags(text.replace(/<br\s*\/?>/gi, "\n"), /<\/?[a-z][^>]*>/gi, () => "");
  const lines = text.split("\n").map((line) => line.trim());
  return decodeEntities(lines.filter(Boolean).join("\n")).replace(/^\n+|(?<!\n)\n+$/g, "");
}

/** The part of the text a whole tag can be in: past the last `>` a `<` opens nothing. */
const tagged = (html: string) => html.slice(0, html.lastIndexOf(">") + 1);

function replaceTags(html: string, tag: RegExp, replace: (tag: string) => string): string {
  const head = tagged(html);
  return head.replace(tag, replace) + html.slice(head.length);
}

interface Pair {
  open: RegExpExecArray;
  close: RegExpExecArray;
  inner: string;
  start: number;
  end: number;
}

/** Opening tags with the first closing tag of the same `name` after each; what is inside a pair is not looked at. */
function pairsOf(html: string, open: RegExp, close: RegExp, name: (tag: RegExpExecArray) => string): Pair[] {
  const closers = new Map<string, { tags: RegExpExecArray[]; passed: number }>();
  for (const tag of html.matchAll(close)) {
    const found = closers.get(name(tag));
    if (found) found.tags.push(tag);
    else closers.set(name(tag), { tags: [tag], passed: 0 });
  }
  const pairs: Pair[] = [];
  let from = 0;
  for (const tag of closers.size ? tagged(html).matchAll(open) : []) {
    const inside = tag.index + tag[0].length;
    const mine = closers.get(name(tag));
    if (tag.index < from || !mine) continue;
    while (mine.passed < mine.tags.length && mine.tags[mine.passed]!.index < inside) mine.passed += 1;
    const end = mine.tags[mine.passed];
    if (!end) continue;
    from = end.index + end[0].length;
    pairs.push({ open: tag, close: end, inner: html.slice(inside, end.index), start: tag.index, end: from });
  }
  return pairs;
}

/** Each pair of tags of one name replaced, as `<(b|strong)>([\s\S]*?)<\/\1>` would. */
function replacePairs(html: string, open: RegExp, close: RegExp, replace: (tag: string, inner: string) => string): string {
  let out = "";
  let from = 0;
  for (const pair of pairsOf(html, open, close, (tag) => (tag[1] ?? "").toLowerCase())) {
    out += html.slice(from, pair.start) + replace(pair.open[0], pair.inner);
    from = pair.end;
  }
  return out + html.slice(from);
}

function withoutComments(html: string): string {
  let out = "";
  let from = 0;
  for (let at = html.indexOf("<!--"); at !== -1; at = html.indexOf("<!--", from)) {
    const end = html.indexOf("-->", at + 4);
    if (end === -1) break;
    out += html.slice(from, at);
    from = end + 3;
  }
  return out + html.slice(from);
}
