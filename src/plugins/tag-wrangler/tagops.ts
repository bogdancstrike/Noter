/**
 * Tag wrangling (Obsidian's Tag Wrangler): renaming or merging a tag
 * everywhere it is written in a note — `#hashtags` in prose, tag chips
 * (`<span class="tag">…</span>`, with or without the `#`), and the
 * `tags` property — nested tags following their parent (`#old/x` →
 * `#new/x`). Tags compare case-insensitively, as in shared/tags.ts.
 *
 * DOM-free, tested in tagops.test.ts. Everything here changes what it
 * is given in place and says how many places it changed.
 */
import { escapeHtml, escapeRegex } from "../../shared/encode";
import { mapHtmlText } from "../../shared/htmltext";
import { plainText } from "../../shared/richtext";
import { normalizeTag, tagKey } from "../../shared/tags";
import type { Block, DocPage, NoterDoc } from "../../shared/types";

/**
 * A regular expression (source only, for the `u` and `i` flags) that
 * finds `#tag` and `#tag/…`, but not `#tagged` or `x#tag`. Group 1 is
 * what follows a nested tag's parent (`/child`), or empty.
 */
export function hashtagSource(tag: string): string {
  return `(?<![\\p{L}\\p{N}_/#&-])#${escapeRegex(normalizeTag(tag))}((?:/[\\p{L}\\p{N}_/-]*)?)(?![\\p{L}\\p{N}_-])`;
}

/** If `tag` is `from` or nested under it, the same tag under `to`; otherwise null. */
export function renamedTag(tag: string, from: string, to: string): string | null {
  const clean = normalizeTag(tag);
  const key = tagKey(clean);
  const fromKey = tagKey(from);
  if (key === fromKey) return normalizeTag(to);
  if (key.startsWith(`${fromKey}/`)) return `${normalizeTag(to)}${clean.slice(normalizeTag(from).length)}`;
  return null;
}

/** Renames `#from` (and `#from/…`) in plain text. */
export function renameInText(text: string, from: string, to: string): { text: string; count: number } {
  let count = 0;
  const pattern = new RegExp(hashtagSource(from), "giu");
  const next = text.replace(pattern, (_whole, rest: string) => {
    count += 1;
    return `#${normalizeTag(to)}${rest}`;
  });
  return { text: next, count };
}

const CHIP = /(<span\b[^>]*\bclass="(?:[^"]*\s)?tag(?:\s[^"]*)?"[^>]*>)([\s\S]*?)(<\/span>)/gi;

/** Renames tag chips and `#hashtags` in stored rich text. Each place is renamed once, even when `to` is nested under `from`. */
export function renameInHtml(html: string, from: string, to: string): { html: string; count: number } {
  let count = 0;
  const prose = (segment: string) => {
    // mapHtmlText may try the whole text first and then each run of it: count the last pass only.
    const counts: number[] = [];
    const next = mapHtmlText(segment, (text) => {
      const done = renameInText(text, from, to);
      counts.push(done.count);
      return done.text;
    });
    count += counts.length > 1 ? counts.slice(1).reduce((a, b) => a + b, 0) : (counts[0] ?? 0);
    return next;
  };
  let out = "";
  let last = 0;
  for (const match of html.matchAll(CHIP)) {
    const [whole, open, inner, close] = match as unknown as [string, string, string, string];
    out += prose(html.slice(last, match.index));
    last = match.index! + whole.length;
    const words = plainText(inner);
    const renamed = renamedTag(words, from, to);
    if (!renamed) {
      out += whole;
      continue;
    }
    count += 1;
    out += `${open}${words.startsWith("#") ? "#" : ""}${escapeHtml(renamed)}${close}`;
  }
  out += prose(html.slice(last));
  return { html: count ? out : html, count };
}

/** The `tags` property of a page, renamed in place. */
export function renameInProperties(page: DocPage, from: string, to: string): number {
  let count = 0;
  for (const property of page.properties ?? []) {
    if (property.key.toLowerCase() !== "tags") continue;
    if (Array.isArray(property.value)) {
      const seen = new Set<string>();
      const out: string[] = [];
      for (const entry of property.value) {
        const renamed = renamedTag(entry, from, to);
        if (renamed) count += 1;
        const value = renamed ?? entry;
        if (seen.has(tagKey(value))) continue;
        seen.add(tagKey(value));
        out.push(value);
      }
      property.value = out;
    } else if (typeof property.value === "string") {
      property.value = property.value.replace(/[^,\s]+/g, (entry) => {
        const renamed = renamedTag(entry, from, to);
        if (!renamed) return entry;
        count += 1;
        return entry.startsWith("#") ? `#${renamed}` : renamed;
      });
    }
  }
  return count;
}

/** The fields that hold a person's words, and the blocks where `#` is not a tag (as in shared/tags.ts). */
const TEXT_FIELDS = new Set(["html", "label", "name", "title", "caption", "value", "cite"]);
const NOT_PROSE = new Set(["code", "diagram", "mermaid", "math", "embed", "base"]);

function renameInBlock(block: Block, from: string, to: string): number {
  if (NOT_PROSE.has(block.kind)) return 0;
  let count = 0;
  const walk = (holder: Record<string, unknown>) => {
    for (const [key, value] of Object.entries(holder)) {
      if (key === "id" || key === "src") continue;
      if (typeof value === "string") {
        if (!TEXT_FIELDS.has(key)) continue;
        // Only `html` and a cover's title are markup: in any other field an "&" is an "&".
        const markup = key === "html" || (block.kind === "cover" && holder === (block as unknown) && key === "title");
        const done = markup ? renameInHtml(value, from, to) : renameInText(value, from, to);
        if (done.count) {
          holder[key] = "html" in done ? done.html : done.text;
          count += done.count;
        }
      } else if (value && typeof value === "object") walk(value as Record<string, unknown>);
    }
  };
  walk(block as unknown as Record<string, unknown>);
  return count;
}

/** Renames a tag across a whole note, in place. Returns how many places changed. */
export function renameTagInDoc(doc: NoterDoc, from: string, to: string): number {
  let count = 0;
  for (const page of doc.pages) {
    count += renameInProperties(page, from, to);
    for (const block of page.blocks) count += renameInBlock(block, from, to);
  }
  return count;
}

/** Adds a tag to a page's `tags` property (made when missing). False when the page already lists it there. */
export function addTagToPage(page: DocPage, tag: string): boolean {
  const clean = normalizeTag(tag);
  page.properties ??= [];
  const property = page.properties.find((entry) => entry.key.toLowerCase() === "tags");
  if (!property) {
    page.properties.push({ key: "tags", type: "list", value: [clean] });
    return true;
  }
  const list = Array.isArray(property.value)
    ? property.value
    : typeof property.value === "string"
      ? property.value.split(/[,\s]+/).filter(Boolean)
      : [];
  if (list.some((entry) => tagKey(entry) === tagKey(clean))) return false;
  property.type = "list";
  property.value = [...list, clean];
  return true;
}

/** Takes a tag off a page's `tags` property. False when it was not listed there. */
export function removeTagFromPage(page: DocPage, tag: string): boolean {
  const property = (page.properties ?? []).find((entry) => entry.key.toLowerCase() === "tags");
  if (!property) return false;
  const list = Array.isArray(property.value)
    ? property.value
    : typeof property.value === "string"
      ? property.value.split(/[,\s]+/).filter(Boolean)
      : [];
  const kept = list.filter((entry) => tagKey(entry) !== tagKey(tag));
  if (kept.length === list.length) return false;
  property.type = "list";
  property.value = kept;
  return true;
}
