/**
 * Link helpers for the link-tools plugin: is it a web address, a title
 * made from one, Markdown links in and out of text, and the links in
 * stored rich text. Pure and DOM-free, tested in links.test.ts.
 */
import { decodeEntities } from "../../shared/encode";
import { escapeHtml, plainText } from "../../shared/richtext";
import type { Block, NoterDoc } from "../../shared/types";

/** A web or mail address on its own: `https://…`, `http://…`, `mailto:…`. */
export function isUrl(text: string): boolean {
  return /^(https?:\/\/[^\s<>"]+\.[^\s<>"]*|https?:\/\/localhost[^\s<>"]*|mailto:[^\s<>"]+@[^\s<>"]+)$/i.test(text.trim());
}

const DULL = /^(index|default|home)(\.\w+)?$/i;

/**
 * Words for a link made from its address: the last meaningful part of
 * the path, de-slugified, and the site: "Getting started — bun.sh".
 * A mail address is itself; the site alone when the path says nothing.
 */
export function titleFromUrl(url: string): string {
  const trimmed = url.trim();
  if (/^mailto:/i.test(trimmed)) return trimmed.slice(7).split("?")[0]!;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return trimmed;
  }
  const host = parsed.hostname.replace(/^www\./, "");
  const segment = parsed.pathname
    .split("/")
    .filter((part) => part && !DULL.test(part))
    .pop();
  if (!segment) return host;
  let words: string;
  try {
    words = decodeURIComponent(segment);
  } catch {
    words = segment;
  }
  words = words
    .replace(/\.(html?|php|aspx?|md)$/i, "")
    .replace(/[-_+]+/g, " ")
    .trim();
  if (!words || /^\d+$/.test(words)) return host;
  return `${words.charAt(0).toUpperCase()}${words.slice(1)} — ${host}`;
}

/** `[text](url)`, with brackets in the text and spaces or parentheses in the address escaped. */
export function markdownLink(text: string, url: string): string {
  const label = text.replace(/([[\]\\])/g, "\\$1").replace(/\s*\n\s*/g, " ");
  const target = url.trim().replace(/ /g, "%20").replace(/\(/g, "%28").replace(/\)/g, "%29");
  return `[${label}](${target})`;
}

/** A link as rich text. */
export function anchorHtml(text: string, url: string): string {
  return `<a href="${escapeHtml(url.trim())}">${escapeHtml(text)}</a>`;
}

/** Markdown links and `<autolinks>` (kept as they are), or a bare address (group 1). */
const LINKISH = /!?\[[^\]]*\]\([^)]*\)|<[^>\s]+>|(https?:\/\/[^\s<>()[\]]*[^\s<>()[\].,;:!?'"])/gi;

/** Bare web addresses in text become `[title](url)`; ones already in a link are left alone. */
export function bareUrlsToMarkdown(text: string): string {
  return text.replace(LINKISH, (whole, bare: string | undefined) => (bare ? markdownLink(titleFromUrl(bare), bare) : whole));
}

/** `[text](url)` and `<url>` become the bare address. Pictures (`![…](…)`) are left alone. */
export function markdownLinksToUrls(text: string): string {
  return text.replace(/(!?)\[[^\]]*\]\(([^)\s]*)[^)]*\)|<(https?:[^>\s]+|mailto:[^>\s]+)>/gi, (whole, bang: string | undefined, url: string | undefined, auto: string | undefined) =>
    auto ?? (bang ? whole : url!),
  );
}

/** `[text](url)` becomes its text. */
export function unlinkMarkdown(text: string): string {
  return text.replace(/(?<!!)\[([^\]]*)\]\([^)]*\)/g, "$1");
}

export interface FoundLink {
  href: string;
  text: string;
}

/** Every `<a href>` in rich text, in order. */
export function linksInHtml(html: string): FoundLink[] {
  return [...html.matchAll(/<a\b[^>]*?\bhref="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi)].map((match) => ({
    href: decodeEntities(match[1]!),
    text: plainText(match[2]!),
  }));
}

/** Every link in the rich text of some blocks (paragraphs, headings, quotes, list items, table cells). */
export function linksInBlocks(blocks: readonly Block[]): FoundLink[] {
  const out: FoundLink[] = [];
  for (const block of blocks) {
    if (block.kind === "paragraph" || block.kind === "heading" || block.kind === "quote") out.push(...linksInHtml(block.html));
    else if (block.kind === "list") for (const item of block.items) out.push(...linksInHtml(item.html));
    else if (block.kind === "table") for (const row of block.rows) for (const cell of row.cells) out.push(...linksInHtml(cell.html));
  }
  return out;
}

/** Links as a Markdown list, without repeats. */
export function linksMarkdownList(links: readonly FoundLink[]): string {
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const link of links) {
    const key = `${link.href}\n${link.text}`;
    if (seen.has(key)) continue;
    seen.add(key);
    lines.push(`- ${markdownLink(link.text || link.href, link.href)}`);
  }
  return lines.join("\n");
}

/* ------------------------------------------------------------------ *
 * Links inside the note
 * ------------------------------------------------------------------ */

export interface BrokenLink {
  pageId: string;
  blockId: string;
  /** What the link points at ("#pg…", "#h…", or "" for an empty link). */
  target: string;
  text: string;
}

const ANCHOR = /<a\b[^>]*?href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g;

/** Every id in the note: pages, blocks and whatever they hold (list items, cells). */
function idsOf(doc: NoterDoc): Set<string> {
  const ids = new Set<string>();
  const walk = (value: unknown) => {
    if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === "object") {
      const id = (value as { id?: unknown }).id;
      if (typeof id === "string") ids.add(id);
      Object.values(value).forEach(walk);
    }
  };
  walk(doc.pages);
  return ids;
}

/** Each stored string of a block that holds a link. */
function linkStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") {
    if (value.includes("href=")) out.push(value);
  } else if (Array.isArray(value)) value.forEach((entry) => linkStrings(entry, out));
  else if (value && typeof value === "object") Object.values(value).forEach((entry) => linkStrings(entry, out));
  return out;
}

/** The id an address inside the note names; one that is not written as an address should be (`#100%`) is taken as it is. */
function idOf(href: string): string {
  try {
    return decodeURIComponent(href.slice(1));
  } catch {
    return href.slice(1);
  }
}

/** Links to a page or block that is not in the note (deleted, or pasted from another note), and empty links. */
export function brokenLinks(doc: NoterDoc): BrokenLink[] {
  const ids = idsOf(doc);
  const found: BrokenLink[] = [];
  for (const page of doc.pages) {
    for (const block of page.blocks) {
      for (const text of linkStrings(block)) {
        for (const match of text.matchAll(ANCHOR)) {
          const href = match[1]!.trim();
          const words = match[2]!.replace(/<[^>]*>/g, "").trim();
          const broken = href === "" || href === "#" || (href.startsWith("#") && !ids.has(idOf(href)));
          if (broken) found.push({ pageId: page.id, blockId: block.id, target: href, text: words });
        }
      }
    }
  }
  return found;
}

/** A Markdown link to a page or a block of the note: `[words](#id)`. */
export function internalMarkdownLink(id: string, words: string): string {
  const label = words.replace(/\s+/g, " ").trim().slice(0, 80) || "link";
  return `[${label.replace(/([[\]])/g, "\\$1")}](#${id})`;
}
