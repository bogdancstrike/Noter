/**
 * The workspace index: the vault-wide model of notes, pages and the links
 * between them (docs/PLATFORM.md, service 5). Shapes and pure functions
 * only; the Bun side (`bun/workspace.ts`) keeps one `NoteEntry` per file
 * on disk (and one per open note, from the view's live copy) and calls
 * these to answer the `workspace*` RPCs.
 *
 * What is indexed, per page (`indexNote`)
 * ---------------------------------------
 * - title, level, the titles of the directories above it (`trail`) and
 *   its parent page in the note's page tree;
 * - tags (`shared/tags.ts` `pageTags`: the `tags` property, then inline
 *   `#tags`), properties as plain values, headings (block id, text, level);
 * - outgoing links, @-mentions and embeds, each with the block they sit
 *   in and the text a reader sees (what Reveal highlights);
 * - links written inside a board card or a plan task carry the item's
 *   id (`PageLink.item`, see `shared/blockitems.ts`), so a card's
 *   `[[link]]` is a link of its page like any other, and knows its card;
 * - `[[links]]` in review comments count, on the block the thread is
 *   anchored to; `threads` counts the page's open and resolved threads;
 * - its word count (the words search indexes: `shared/search.ts`;
 *   comments are not the page's words);
 * - created and updated days (see "Dates" below).
 *
 * Link targets (`PageTarget`)
 * ---------------------------
 * A link is recorded as written, and resolved only when the whole
 * workspace is known (`buildWorkspace`), so one note's entry never goes
 * stale because another note changed:
 *
 *   `{ kind: "page", pageId }`   a page of the same note: `<a href="#pg…">`
 *                                (links, @-mentions), a link to a block
 *                                (`#blockId`, resolved to its page here),
 *                                an embed block.
 *   `{ kind: "file", path, pageId? }`  another note named by its file:
 *                                `file:///…` or a relative `x.noter.html`,
 *                                `x.md`, `x.markdown` (resolved against the
 *                                note's folder), with `#pg…` naming a page.
 *   `{ kind: "wiki", note?, page }`  a wikilink still waiting for its page:
 *                                `<a href="#wiki:…">` (Markdown import and
 *                                paste leave these) or `[[…]]` typed as text.
 *                                `[[Note#Page]]` names a note and a page in
 *                                it; `[[Title]]` is a page of this note,
 *                                else a note of that name, else a page of
 *                                that title anywhere in the workspace.
 *   `{ kind: "mention", text }`  an @mention typed as plain words in a card
 *                                title, a task name or a shape's label
 *                                (those fields hold no markup): `text` is
 *                                what follows the `@`, to the end of the
 *                                line. It is the page whose title the text
 *                                starts with (the longest such title; this
 *                                note first), and is dropped, not counted
 *                                as unresolved, when no title matches.
 *
 * Dates
 * -----
 * The document model has no timestamps of its own, so a page's
 * `created` day is its `created` / `date` / `created at` property, and
 * its `updated` day its `updated` / `modified` / `updated at` /
 * `last modified` property, when the page has one that reads as a date.
 * Otherwise both fall back to the file's modification time (for an
 * unsaved note: the time the view pushed it). `createdFrom` and
 * `updatedFrom` say which was used. Days are local `YYYY-MM-DD`.
 *
 * Identity
 * --------
 * Notes are `NoteKey`s (`shared/itemref.ts`); a graph node's id is the
 * `refKey` of its page ref (or `tag:<key>` for a tag, as in
 * `shared/graphmodel.ts`), and every node carries its `ItemRef`, so a
 * click goes straight to Reveal.
 *
 * DOM-free and pure: imported by Bun, the view and the tests.
 */
import type { GroupSubject } from "./graphgroups";
import { tagNodeId } from "./graphmodel";
import { refKey, sameNote, type ItemRef, type NoteKey } from "./itemref";
import type { GraphNode } from "./links";
import { levelOf } from "./pagetree";
import { plainText } from "./richtext";
import { blockItems, featureName, featureNoun, withoutItems } from "./blockitems";
import { similarity, type ContentRelations } from "./kbcontent";
import { docUnits, isCommentUnit, valueTexts, words as wordsOf, type SearchUnit } from "./search";
import { pageTags, tagAncestors, tagParent } from "./tags";
import type { Block, DocPage, GraphMode, NoterDoc, PageProperty } from "./types";

/* ------------------------------------------------------------------ *
 * Shapes
 * ------------------------------------------------------------------ */

/** Where a link goes, as written (see the header). */
export type PageTarget =
  | { kind: "page"; pageId: string }
  | { kind: "file"; path: string; pageId?: string }
  | { kind: "wiki"; note?: string; page: string }
  | { kind: "mention"; text: string };

/** One outgoing link, @-mention or embed. */
export interface PageLink {
  to: PageTarget;
  /** The block the link sits in. */
  blockId: string;
  /** What a reader sees: the anchor's text (`@Title` for a mention), the `[[…]]` target, an embed's target title. */
  text: string;
  /** The card or task inside the block that holds it (shared/blockitems.ts); absent for the block's own text. */
  item?: string;
}

/** A board, plan, diagram or drawing on a page. */
export interface FeatureEntry {
  blockId: string;
  kind: "board" | "project" | "diagram" | "canvas";
  /** Its own name, else "Board", "Plan", "Diagram", "Drawing". */
  title: string;
  /** How many cards, tasks, shapes or elements it holds. */
  items: number;
}

export interface PageHeading {
  blockId: string;
  text: string;
  level: number;
}

export type PropertyValue = PageProperty["value"];

/** Where a page's date came from. */
export type DateSource = "property" | "file";

export interface PageEntry {
  note: NoteKey;
  pageId: string;
  title: string;
  /** The titles of the directories (pages) above it, outermost first. */
  trail: string[];
  /** Its parent page in the note's page tree, or null at the top. */
  parentId: string | null;
  level: number;
  /** A directory in the page tree (a page with a named kind). */
  folder: boolean;
  /** As written (no `#`), no repeats. */
  tags: string[];
  properties: Record<string, PropertyValue>;
  headings: PageHeading[];
  /** Its blocks' ids in reading order (for ordering occurrences). */
  blockIds: string[];
  links: PageLink[];
  mentions: PageLink[];
  embeds: PageLink[];
  /** Review comment threads on the page (only those with a remark): still open, and resolved. */
  threads: { open: number; resolved: number };
  /** Its boards, plans, diagrams and drawings (blocks with items: shared/blockitems.ts), for the graph's block nodes. */
  features: FeatureEntry[];
  words: number;
  /** Local day, `YYYY-MM-DD`. */
  created?: string;
  updated?: string;
  createdFrom?: DateSource;
  updatedFrom?: DateSource;
}

export interface NoteEntry {
  note: NoteKey;
  /** The note's title, else its file name. */
  title: string;
  path: string | null;
  /** The file's modification time (ms) and size; for an open note, when it was pushed and 0. */
  mtime: number;
  size: number;
  pages: PageEntry[];
}

/** The file facts `indexNote` takes from disk. */
export interface FileFacts {
  path?: string | null;
  mtime: number;
  size: number;
}

/* ------------------------------------------------------------------ *
 * Small helpers
 * ------------------------------------------------------------------ */

/** Paths compare with forward slashes (as itemref.ts does). */
function normPath(path: string): string {
  return path.replace(/\\/g, "/");
}

/** A file's name without Noter's extensions; "" for no path. */
function stemOf(path: string | null): string {
  if (!path) return "";
  const base = normPath(path).split("/").filter(Boolean).pop() ?? "";
  return base.replace(/\.noter\.(html|json)$/i, "").replace(/\.(md|markdown|canvas)$/i, "");
}

const pad = (value: number) => String(value).padStart(2, "0");

/** A time as a local day, `YYYY-MM-DD`. */
export function dayOf(time: number): string {
  const date = new Date(time);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** The day after (or before, with -1) a `YYYY-MM-DD` day. */
function shiftDay(day: string, by: number): string {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return dayOf(new Date(y, m - 1, d + by, 12).getTime());
}

/** A property value as a day, or null when it does not read as a date. */
function dayOfValue(value: PropertyValue): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(value.trim());
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const time = Date.parse(value);
  return Number.isFinite(time) ? dayOf(time) : null;
}

const CREATED_KEYS = ["created", "date", "created at"];
const UPDATED_KEYS = ["updated", "modified", "updated at", "last modified"];

function dateProperty(properties: Record<string, PropertyValue>, keys: string[]): string | null {
  for (const key of keys) {
    const day = dayOfValue(properties[key] ?? null);
    if (day) return day;
  }
  return null;
}

/* ------------------------------------------------------------------ *
 * Reading links out of a page
 * ------------------------------------------------------------------ */

/** An anchor in stored markup: group 1 its attributes, group 2 its contents. */
const ANCHOR = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
/** `[[target]]` or `[[target|alias]]` typed as text. */
const WIKI_TEXT = /\[\[([^\[\]|\n]+)(?:\|([^\[\]\n]*))?\]\]/g;
/** `@Title…` typed as plain words (a card title, a task name): after a space or at the start; group 2 is the rest of the line, 60 characters at most. */
const PLAIN_MENTION = /(^|[\s(\["'])@([^\s@][^@\n]{0,59})/gu;
/** Where a title may end inside a plain mention: before a space or a closing mark. */
const TITLE_END = /[\s.,;:!?)\]}"'\u2026]/u;

/**
 * The titles a plain-text mention may name, longest first: `@Design doc
 * by Friday` → "Design doc by Friday", "Design doc by", "Design doc",
 * "Design". Resolution takes the first one some page has as its title.
 */
export function mentionPrefixes(text: string): string[] {
  const clean = text.replace(/\s+/g, " ").slice(0, 60);
  const out: string[] = [];
  for (let end = clean.length; end > 0; end -= 1) {
    if (end < clean.length && !TITLE_END.test(clean[end]!)) continue;
    const prefix = clean.slice(0, end).trim();
    if (prefix && !out.includes(prefix)) out.push(prefix);
  }
  return out;
}

/** The plain-text @mentions in an item's words, as links waiting for their page. */
function plainMentions(texts: readonly string[], skip: readonly string[]): string[] {
  const out: string[] = [];
  for (const text of texts) {
    if (!text.includes("@")) continue;
    for (const match of text.matchAll(PLAIN_MENTION)) {
      const rest = match[2]!.trim();
      // An @mention made with the picker (a rich-text description) is a link already.
      if (rest && !skip.some((label) => rest.toLowerCase().startsWith(label))) out.push(rest);
    }
  }
  return out;
}
const NOTE_FILE = /\.(noter\.html|noter\.json|md|markdown)$/i;

function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function unescapeAttr(value: string): string {
  return value.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
}

/** Joins a relative path onto a folder, resolving `.` and `..` by hand (no path module here). */
function joinPath(folder: string, relative: string): string {
  const parts = `${normPath(folder)}/${normPath(relative)}`.split("/");
  const out: string[] = [];
  for (const part of parts) {
    if (part === "..") out.pop();
    else if (part !== "." && (part !== "" || out.length === 0)) out.push(part);
  }
  return out.join("/");
}

/** `[[Note#Page]]`, `[[Title]]`, `[[folder/Note.md#Heading]]` as a target. */
export function wikiTarget(raw: string): PageTarget | null {
  const text = raw.trim();
  if (!text) return null;
  const hash = text.indexOf("#");
  if (hash < 0) return { kind: "wiki", page: text.replace(/\.(md|markdown)$/i, "") };
  const note = text.slice(0, hash).trim().replace(/^.*\//, "").replace(/\.(md|markdown|noter\.html)$/i, "");
  const page = text.slice(hash + 1).replace(/^\^.*$/, "").trim();
  if (!note) return page ? { kind: "wiki", page } : null;
  return page ? { kind: "wiki", note, page } : { kind: "wiki", page: note };
}

/**
 * What an href points at, seen from a note at `notePath`; null for a web
 * address or anything that is not a page. `blockPage` maps a block id of
 * this note to its page.
 */
export function targetOfHref(href: string, notePath: string | null, blockPage: (blockId: string) => string | null): PageTarget | null {
  if (!href) return null;
  if (href.startsWith("#")) {
    if (href.startsWith("#wiki:")) return wikiTarget(decode(href.slice(6)));
    const id = href.slice(1);
    if (/^pg[\w-]*$/.test(id)) return { kind: "page", pageId: id };
    const page = /^[\w-]+$/.test(id) ? blockPage(id) : null;
    return page ? { kind: "page", pageId: page } : null;
  }
  let path: string | null = null;
  let fragment = "";
  if (/^file:/i.test(href)) {
    try {
      const url = new URL(href);
      path = decode(url.pathname);
      fragment = url.hash.slice(1);
    } catch {
      return null;
    }
  } else if (!/^[a-z][\w+.-]*:/i.test(href)) {
    const [bare, hash = ""] = href.split("#") as [string, string?];
    const clean = decode(bare.split("?")[0]!);
    if (!NOTE_FILE.test(clean)) return null;
    fragment = hash;
    if (clean.startsWith("/")) path = clean;
    else {
      if (!notePath) return null;
      path = joinPath(normPath(notePath).replace(/\/[^/]*$/, ""), clean);
    }
  }
  if (!path || !NOTE_FILE.test(path)) return null;
  const pageId = /^pg[\w-]*$/.test(fragment) ? fragment : undefined;
  return pageId ? { kind: "file", path: normPath(path), pageId } : { kind: "file", path: normPath(path) };
}

/** Every string in a block that may hold markup. */
function markupStrings(value: unknown, out: string[]): void {
  if (typeof value === "string") {
    if (value.includes("href")) out.push(value);
  } else if (Array.isArray(value)) for (const item of value) markupStrings(item, out);
  else if (value && typeof value === "object") {
    for (const [key, inner] of Object.entries(value)) if (key !== "src") markupStrings(inner, out);
  }
}

function headingOf(block: Block): PageHeading | null {
  if (block.kind !== "heading") return null;
  const text = plainText(block.html).trim();
  return text ? { blockId: block.id, text, level: block.level } : null;
}

/* ------------------------------------------------------------------ *
 * Indexing a note
 * ------------------------------------------------------------------ */

/**
 * One note as the workspace sees it. `units` are the note's search units
 * (`docUnits`), when the caller already has them for the search index.
 */
export function indexNote(doc: NoterDoc, note: NoteKey, file?: FileFacts, units?: SearchUnit[]): NoteEntry {
  const path = file?.path ?? note.path ?? null;
  const mtime = file?.mtime ?? Date.now();
  const fileDay = dayOf(mtime);

  // Words per page, from the same units search indexes.
  const wordCount = new Map<string, number>();
  const plainByBlock = new Map<string, string[]>();
  for (const unit of units ?? docUnits(doc)) {
    if (!isCommentUnit(unit)) wordCount.set(unit.pageId, (wordCount.get(unit.pageId) ?? 0) + wordsOf(unit.text).length);
    if (unit.blockId && unit.text.includes("[[")) {
      const list = plainByBlock.get(unit.blockId) ?? [];
      list.push(unit.text);
      plainByBlock.set(unit.blockId, list);
    }
  }

  const blockPage = new Map<string, string>();
  for (const page of doc.pages) for (const block of page.blocks) blockPage.set(block.id, page.id);
  const pageOfBlock = (id: string) => blockPage.get(id) ?? null;

  const pages: PageEntry[] = [];
  const trail: { id: string; title: string }[] = [];
  for (const page of doc.pages) {
    const level = levelOf(page);
    trail.length = Math.min(trail.length, level);
    const above = trail.slice(0, level);
    const properties: Record<string, PropertyValue> = {};
    for (const property of page.properties ?? []) properties[property.key.toLowerCase()] = property.value;

    const entry: PageEntry = {
      note,
      pageId: page.id,
      title: page.title || "Untitled page",
      trail: above.map((item) => item.title),
      parentId: above.length ? above[above.length - 1]!.id : null,
      level,
      folder: !!page.folderKind,
      tags: pageTags(page),
      properties,
      headings: [],
      blockIds: page.blocks.map((block) => block.id),
      links: [],
      mentions: [],
      embeds: [],
      threads: threadCounts(page),
      features: [],
      words: wordCount.get(page.id) ?? 0,
    };
    readBlocks(page, entry, path, pageOfBlock, plainByBlock, doc);
    datePage(entry, fileDay);
    pages.push(entry);
    trail[level] = { id: page.id, title: entry.title };
  }
  return { note, title: doc.title?.trim() || stemOf(path) || "Untitled note", path, mtime, size: file?.size ?? 0, pages };
}

/**
 * A page entry's dates: its `created`/`updated` (or `date`, `modified`…)
 * property, else `fileDay` (the file's local day). Also used for the
 * entries the native Markdown reader makes (bun/workspace.ts).
 */
export function datePage(entry: PageEntry, fileDay: string): void {
  const created = dateProperty(entry.properties, CREATED_KEYS);
  const updated = dateProperty(entry.properties, UPDATED_KEYS);
  entry.created = created ?? fileDay;
  entry.createdFrom = created ? "property" : "file";
  entry.updated = updated ?? fileDay;
  entry.updatedFrom = updated ? "property" : "file";
}

function threadCounts(page: DocPage): { open: number; resolved: number } {
  const out = { open: 0, resolved: 0 };
  for (const thread of page.threads ?? []) if (thread.comments.length) out[thread.resolved ? "resolved" : "open"] += 1;
  return out;
}

/** The links and mentions in `value`'s markup (`<a href>`) and `[[…]]` typed in its text, for one block (and item). */
function linksIn(
  value: unknown,
  texts: readonly string[],
  ctx: { blockId: string; pageId: string; notePath: string | null; blockPage: (blockId: string) => string | null; item?: string },
): { links: PageLink[]; mentions: PageLink[] } {
  const out = { links: [] as PageLink[], mentions: [] as PageLink[] };
  const extra = ctx.item ? { item: ctx.item } : {};
  const strings: string[] = [];
  markupStrings(value, strings);
  for (const text of strings) {
    for (const match of text.matchAll(ANCHOR)) {
      const attrs = match[1] ?? "";
      const href = /\bhref="([^"]*)"/i.exec(attrs)?.[1];
      if (!href) continue;
      const to = targetOfHref(unescapeAttr(href), ctx.notePath, ctx.blockPage);
      if (!to || (to.kind === "page" && to.pageId === ctx.pageId)) continue;
      const label = plainText(match[2] ?? "").trim();
      const mention = /\bclass="(?:[^"]*\s)?mention(?:\s[^"]*)?"/.test(attrs) || label.startsWith("@");
      (mention ? out.mentions : out.links).push({ to, blockId: ctx.blockId, text: label, ...extra });
    }
  }
  // `[[…]]` typed as words (or left as text by an import that could not resolve it).
  for (const text of texts) {
    if (!text.includes("[[")) continue;
    for (const match of text.matchAll(WIKI_TEXT)) {
      const to = wikiTarget(match[1]!);
      if (to) out.links.push({ to, blockId: ctx.blockId, text: match[0], ...extra });
    }
  }
  // `@Title` typed in an item's plain words (a card title, a task name, a shape's label).
  if (ctx.item) {
    const made = out.mentions.map((link) => link.text.replace(/^@/, "").trim().toLowerCase()).filter(Boolean);
    for (const rest of plainMentions(texts, made)) out.mentions.push({ to: { kind: "mention", text: rest }, blockId: ctx.blockId, text: `@${rest}`, ...extra });
  }
  return out;
}

/**
 * The links inside one item of a block (a card, a task): what "Open
 * linked page" offers. `blockPage` finds the page a block is on, for
 * links to a block (`#blockId`).
 */
export function itemLinks(
  block: Block,
  itemId: string,
  pageId: string,
  notePath: string | null,
  blockPage: (blockId: string) => string | null = () => null,
): PageLink[] {
  const item = blockItems(block).find((entry) => entry.id === itemId);
  if (!item) return [];
  const found = linksIn(item.value, item.texts, { blockId: block.id, pageId, notePath, blockPage, item: item.id });
  return [...found.links, ...found.mentions];
}

/** Fills a page entry's headings, links, mentions and embeds from its blocks. */
function readBlocks(
  page: DocPage,
  entry: PageEntry,
  notePath: string | null,
  blockPage: (blockId: string) => string | null,
  plainByBlock: Map<string, string[]>,
  doc: NoterDoc,
): void {
  for (const block of page.blocks) {
    const heading = headingOf(block);
    if (heading) entry.headings.push(heading);

    if (block.kind === "embed") {
      const to = (block.blockId ? blockPage(block.blockId) : null) ?? block.pageId;
      if (to && to !== page.id) {
        const title = doc.pages.find((other) => other.id === to)?.title ?? "";
        entry.embeds.push({ to: { kind: "page", pageId: to }, blockId: block.id, text: title });
      }
      continue;
    }

    const ctx = { blockId: block.id, pageId: page.id, notePath, blockPage };
    const items = blockItems(block);
    if (block.kind === "board" || block.kind === "project" || block.kind === "diagram" || block.kind === "canvas") {
      entry.features.push({ blockId: block.id, kind: block.kind, title: featureName(block) || featureNoun(block)!, items: items.length });
    }
    const found = items.length
      ? // A board's cards, a plan's tasks, a diagram's shapes: each link is filed under the item that holds it.
        [
          ...items.map((item) => linksIn(item.value, item.texts, { ...ctx, item: item.id })),
          linksIn(withoutItems(block), valueTexts(withoutItems(block)), ctx),
        ]
      : [linksIn(block, plainByBlock.get(block.id) ?? [], ctx)];
    for (const part of found) {
      entry.links.push(...part.links);
      entry.mentions.push(...part.mentions);
    }
  }
}

/* ------------------------------------------------------------------ *
 * The workspace: every entry, with its links resolved
 * ------------------------------------------------------------------ */

/** A page of the workspace, addressed by its graph node id. */
export interface PageSite {
  id: string;
  entry: NoteEntry;
  page: PageEntry;
  /** Its position in reading order across the workspace (notes by path, pages in note order). */
  order: number;
}

/** A resolved page → page edge. */
export interface ResolvedEdge {
  from: string;
  to: string;
  /** "link" wins over "mention" when a page reaches another both ways; embeds count as links. */
  kind: "link" | "mention";
}

export interface Workspace {
  entries: NoteEntry[];
  /** Every page, by node id. */
  pages: Map<string, PageSite>;
  /** Page → page edges across the workspace, deduplicated. */
  edges: ResolvedEdge[];
  /** Node id → node ids it links to and is linked from. */
  neighbours: Map<string, Set<string>>;
  /** Node id → how many distinct pages link to it. */
  inbound: Map<string, number>;
  /** Links whose target was not found (a wikilink to a page not yet written, a moved file). */
  unresolved: number;
  /** Finds where a link from a note goes. */
  resolve(from: NoteEntry, to: PageTarget): PageSite | null;
  /** The same graph on typed arrays (`buildWorkspace` makes it; see `compactOf`). */
  compact?: CompactGraph;
}

/** A page's node id: the `refKey` of its page ref. */
export function pageNodeId(note: NoteKey, pageId: string): string {
  return refKey({ kind: "page", note, pageId });
}

/** The group id of a note in a graph (its colour): the `refKey` of its note ref. */
export function noteGroupId(note: NoteKey): string {
  return refKey({ kind: "note", note });
}

const lower = (text: string) => text.trim().toLowerCase();

/**
 * The workspace's page → page edges in compact form: sites (pages by
 * node id) numbered in `pages` order, edges as typed arrays, and the
 * neighbour lists as one CSR array. The graph, stats and backlink
 * queries run on these; `edges`, `neighbours` and `inbound` (objects)
 * are made from them only when something asks.
 */
export interface CompactGraph {
  /** Site number → node id, and its site. */
  ids: string[];
  sites: PageSite[];
  /** Node id → site number. */
  index: Map<string, number>;
  from: Uint32Array;
  to: Uint32Array;
  /** 0 a link, 1 a mention. */
  kind: Uint8Array;
  /** Per site: the distinct pages linking to it. */
  inbound: Uint32Array;
  /** Site `s`'s neighbours (either direction, maybe repeated) are `adj[start[s]..start[s + 1]]`. */
  start: Uint32Array;
  adj: Uint32Array;
  /** Per site: its links whose target was not found (not counting @mentions). */
  unresolved: Uint32Array;
}

/** What a link engine gives back for a build (see `setLinkEngine`). */
export interface EngineEdges {
  from: Uint32Array;
  to: Uint32Array;
  kind: Uint8Array;
  unresolved: Uint32Array;
  /** Where a link goes, by this build: a page's number in reading order, null for nowhere, undefined when it cannot say. */
  resolve?: (from: NoteEntry, to: PageTarget) => number | null | undefined;
}

/**
 * Resolves every link of a workspace somewhere faster (the Bun side's
 * Rust mirror, `bun/kbnative.ts`): given the notes in reading order and
 * each page's site number, the edges exactly as the script build makes
 * them, or null to let the script do it.
 */
export interface LinkEngine {
  name: string;
  build(sorted: readonly NoteEntry[], siteOf: Uint32Array, sites: number): EngineEdges | null;
}

let linkEngine: LinkEngine | null = null;

/** Puts an engine in front of the script resolution (null: the script alone). */
export function setLinkEngine(engine: LinkEngine | null): void {
  linkEngine = engine;
}

export function currentLinkEngine(): LinkEngine | null {
  return linkEngine;
}

/**
 * A link target as a link engine reads it (native/src/kb.rs): a code
 * into `nums` (0 page, 1 file, 2 file#page, 3 wiki, 4 note#wiki,
 * 5 mention, then its prefix count) and its keys into `strs`, made with
 * the very functions the script's lookups use (trimmed, lower-cased,
 * paths normalized, a mention cut into its title prefixes).
 */
export function encodeTarget(to: PageTarget, nums: number[], strs: string[]): void {
  switch (to.kind) {
    case "page":
      nums.push(0);
      strs.push(to.pageId);
      return;
    case "file":
      if (to.pageId) {
        nums.push(2);
        strs.push(normPath(to.path), to.pageId);
      } else {
        nums.push(1);
        strs.push(normPath(to.path));
      }
      return;
    case "wiki":
      if (to.note) {
        nums.push(4);
        strs.push(lower(to.note), lower(to.page));
      } else {
        nums.push(3);
        strs.push(lower(to.page));
      }
      return;
    case "mention": {
      const prefixes = mentionPrefixes(to.text).map(lower);
      nums.push(5, prefixes.length);
      for (const prefix of prefixes) strs.push(prefix);
    }
  }
}

/** A note as a link engine reads it (see `encodeTarget` and native/src/kb.rs). */
export function encodeNote(entry: NoteEntry, nums: number[], strs: string[]): void {
  const names = [...new Set([lower(entry.title), lower(stemOf(entry.path))])].filter(Boolean);
  nums.push(names.length, entry.path ? 1 : 0, entry.pages.length);
  if (entry.path) strs.push(normPath(entry.path));
  for (const name of names) strs.push(name);
  for (const page of entry.pages) {
    nums.push(page.headings.length);
    strs.push(page.pageId, lower(page.title));
    for (const heading of page.headings) strs.push(lower(heading.text));
    for (const links of [page.links, page.embeds, page.mentions]) {
      nums.push(links.length);
      for (const link of links) encodeTarget(link.to, nums, strs);
    }
  }
}

/** The node ids of a note's pages, kept per entry (entries are replaced, never changed, when a note changes). */
const pageIdsCache = new WeakMap<NoteEntry, string[]>();
function pageIdsOf(entry: NoteEntry): string[] {
  let ids = pageIdsCache.get(entry);
  if (!ids || ids.length !== entry.pages.length) {
    ids = entry.pages.map((page) => pageNodeId(entry.note, page.pageId));
    pageIdsCache.set(entry, ids);
  }
  return ids;
}

/** The order notes are read in: by path (no path last), then title. */
export function sortEntries(entries: readonly NoteEntry[]): NoteEntry[] {
  return [...entries].sort((a, b) => (a.path ?? "￿").localeCompare(b.path ?? "￿") || a.title.localeCompare(b.title));
}

/** The script's lookups and its `resolve` (what `buildWorkspace` always did). */
function scriptResolver(sorted: readonly NoteEntry[], all: readonly PageSite[]): (from: NoteEntry, to: PageTarget) => PageSite | null {
  const byPath = new Map<string, NoteEntry>();
  const byName = new Map<string, NoteEntry[]>();
  const byTitle = new Map<string, PageSite[]>();
  const local = new Map<NoteEntry, { byId: Map<string, PageSite>; byTitle: Map<string, PageSite>; byHeading: Map<string, PageSite> }>();
  let g = 0;
  for (const entry of sorted) {
    if (entry.path) byPath.set(normPath(entry.path), entry);
    for (const name of new Set([lower(entry.title), lower(stemOf(entry.path))])) {
      if (!name) continue;
      const list = byName.get(name) ?? [];
      list.push(entry);
      byName.set(name, list);
    }
    const own = { byId: new Map<string, PageSite>(), byTitle: new Map<string, PageSite>(), byHeading: new Map<string, PageSite>() };
    for (const page of entry.pages) {
      const site = all[g++]!;
      own.byId.set(page.pageId, site);
      const key = lower(page.title);
      if (!own.byTitle.has(key)) own.byTitle.set(key, site);
      const list = byTitle.get(key) ?? [];
      list.push(site);
      byTitle.set(key, list);
      for (const heading of page.headings) {
        const text = lower(heading.text);
        if (!own.byHeading.has(text)) own.byHeading.set(text, site);
      }
    }
    local.set(entry, own);
  }

  const inNote = (entry: NoteEntry, page: string): PageSite | null => {
    const own = local.get(entry)!;
    const key = lower(page);
    return own.byTitle.get(key) ?? own.byHeading.get(key) ?? null;
  };
  const firstPage = (entry: NoteEntry): PageSite | null => (entry.pages[0] ? local.get(entry)!.byId.get(entry.pages[0].pageId)! : null);

  return (from: NoteEntry, to: PageTarget): PageSite | null => {
    switch (to.kind) {
      case "page":
        return local.get(from)?.byId.get(to.pageId) ?? null;
      case "file": {
        const entry = byPath.get(normPath(to.path));
        if (!entry) return null;
        return (to.pageId ? local.get(entry)!.byId.get(to.pageId) : null) ?? firstPage(entry);
      }
      case "wiki": {
        if (to.note) {
          const notes = byName.get(lower(to.note)) ?? [];
          for (const entry of notes) {
            const found = inNote(entry, to.page);
            if (found) return found;
          }
          return notes[0] ? firstPage(notes[0]) : null;
        }
        const here = local.has(from) ? inNote(from, to.page) : null;
        if (here) return here;
        const note = byName.get(lower(to.page))?.find((entry) => entry !== from);
        if (note) return firstPage(note);
        return byTitle.get(lower(to.page))?.find((site) => site.entry !== from) ?? null;
      }
      case "mention": {
        // The longest title the words start with: this note's page first, then any note's.
        for (const prefix of mentionPrefixes(to.text)) {
          const key = lower(prefix);
          const found = local.get(from)?.byTitle.get(key) ?? byTitle.get(key)?.[0];
          if (found) return found;
        }
        return null;
      }
    }
  };
}

/** The script's edges: every link resolved, deduplicated, a link outranking a mention. */
function scriptEdges(sites: readonly PageSite[], index: Map<string, number>, resolve: (from: NoteEntry, to: PageTarget) => PageSite | null): EngineEdges {
  const n = sites.length;
  const from: number[] = [];
  const to: number[] = [];
  const kinds: number[] = [];
  const unresolved = new Uint32Array(n);
  const edgeAt = new Map<number, number>();
  for (let k = 0; k < n; k += 1) {
    const site = sites[k]!;
    const groups: [PageLink[], number][] = [
      [site.page.links, 0],
      [site.page.embeds, 0],
      [site.page.mentions, 1],
    ];
    for (const [links, kind] of groups) {
      for (const link of links) {
        const target = resolve(site.entry, link.to);
        if (!target) {
          // "@5pm" in a task name is not a link that went missing.
          if (link.to.kind !== "mention") unresolved[k]! += 1;
          continue;
        }
        const t = index.get(target.id)!;
        if (t === k) continue;
        const key = k * n + t;
        const at = edgeAt.get(key);
        if (at !== undefined) {
          if (kind === 0) kinds[at] = 0;
          continue;
        }
        edgeAt.set(key, from.length);
        from.push(k);
        to.push(t);
        kinds.push(kind);
      }
    }
  }
  return { from: Uint32Array.from(from), to: Uint32Array.from(to), kind: Uint8Array.from(kinds), unresolved };
}

/** Inbound counts and the neighbour lists, from the edges. */
function compactGraph(ids: string[], sites: PageSite[], index: Map<string, number>, e: EngineEdges): CompactGraph {
  const n = ids.length;
  const inbound = new Uint32Array(n);
  const start = new Uint32Array(n + 1);
  const m = e.from.length;
  for (let i = 0; i < m; i += 1) {
    inbound[e.to[i]!]! += 1;
    start[e.from[i]! + 1]! += 1;
    start[e.to[i]! + 1]! += 1;
  }
  for (let s = 0; s < n; s += 1) start[s + 1]! += start[s]!;
  const fill = start.slice(0, n);
  const adj = new Uint32Array(2 * m);
  for (let i = 0; i < m; i += 1) {
    const a = e.from[i]!;
    const b = e.to[i]!;
    adj[fill[a]!++] = b;
    adj[fill[b]!++] = a;
  }
  return { ids, sites, index, from: e.from, to: e.to, kind: e.kind, inbound, start, adj, unresolved: e.unresolved };
}

/**
 * Builds the lookups and resolves every link once; the Bun side caches
 * it until an entry changes. With a link engine set (the Rust mirror)
 * the resolving is done there, with the same result; the script's own
 * lookups are then made only if something resolves a link the engine
 * cannot answer.
 */
export function buildWorkspace(entries: readonly NoteEntry[]): Workspace {
  const sorted = sortEntries(entries);
  const pages = new Map<string, PageSite>();
  const all: PageSite[] = [];
  const index = new Map<string, number>();
  const ids: string[] = [];
  let total = 0;
  for (const entry of sorted) total += entry.pages.length;
  const siteOf = new Uint32Array(total);
  let order = 0;
  for (const entry of sorted) {
    const pageIds = pageIdsOf(entry);
    for (let p = 0; p < entry.pages.length; p += 1) {
      const id = pageIds[p]!;
      const site: PageSite = { id, entry, page: entry.pages[p]!, order };
      all.push(site);
      pages.set(id, site);
      let k = index.get(id);
      if (k === undefined) {
        k = ids.length;
        index.set(id, k);
        ids.push(id);
      }
      siteOf[order] = k;
      order += 1;
    }
  }
  const sites = ids.map((id) => pages.get(id)!);

  let script: ((from: NoteEntry, to: PageTarget) => PageSite | null) | null = null;
  const scriptResolve = (from: NoteEntry, to: PageTarget) => (script ??= scriptResolver(sorted, all))(from, to);
  const fast = linkEngine?.build(sorted, siteOf, ids.length) ?? null;
  const built = fast ?? scriptEdges(sites, index, scriptResolve);
  const resolve = fast?.resolve
    ? (from: NoteEntry, to: PageTarget): PageSite | null => {
        const g = fast.resolve!(from, to);
        if (g === undefined) return scriptResolve(from, to);
        return g === null ? null : all[g]!;
      }
    : scriptResolve;
  const compact = compactGraph(ids, sites, index, built);
  let unresolved = 0;
  for (const count of compact.unresolved) unresolved += count;

  let edges: ResolvedEdge[] | null = null;
  let neighbours: Map<string, Set<string>> | null = null;
  let inbound: Map<string, number> | null = null;
  return {
    entries: sorted,
    pages,
    unresolved,
    resolve,
    compact,
    get edges() {
      edges ??= Array.from(compact.from, (f, i) => ({ from: ids[f]!, to: ids[compact.to[i]!]!, kind: compact.kind[i] ? ("mention" as const) : ("link" as const) }));
      return edges;
    },
    get neighbours() {
      if (!neighbours) {
        neighbours = new Map();
        const touch = (a: string, b: string) => {
          const set = neighbours!.get(a) ?? new Set<string>();
          set.add(b);
          neighbours!.set(a, set);
        };
        for (let i = 0; i < compact.from.length; i += 1) {
          touch(ids[compact.from[i]!]!, ids[compact.to[i]!]!);
          touch(ids[compact.to[i]!]!, ids[compact.from[i]!]!);
        }
      }
      return neighbours;
    },
    get inbound() {
      if (!inbound) {
        inbound = new Map();
        for (let i = 0; i < compact.to.length; i += 1) {
          const id = ids[compact.to[i]!]!;
          inbound.set(id, (inbound.get(id) ?? 0) + 1);
        }
      }
      return inbound;
    },
  };
}

/** The compact form of a workspace (made from its edges if it came without one). */
export function compactOf(ws: Workspace): CompactGraph {
  if (ws.compact) return ws.compact;
  const ids = [...ws.pages.keys()];
  const sites = ids.map((id) => ws.pages.get(id)!);
  const index = new Map(ids.map((id, k) => [id, k]));
  const from = new Uint32Array(ws.edges.length);
  const to = new Uint32Array(ws.edges.length);
  const kind = new Uint8Array(ws.edges.length);
  ws.edges.forEach((edge, i) => {
    from[i] = index.get(edge.from)!;
    to[i] = index.get(edge.to)!;
    kind[i] = edge.kind === "mention" ? 1 : 0;
  });
  const unresolved = new Uint32Array(ids.length);
  sites.forEach((site, k) => {
    for (const link of [...site.page.links, ...site.page.mentions, ...site.page.embeds]) if (link.to.kind !== "mention" && !ws.resolve(site.entry, link.to)) unresolved[k]! += 1;
  });
  const compact = compactGraph(ids, sites, index, { from, to, kind, unresolved });
  (ws as { compact?: CompactGraph }).compact = compact;
  return compact;
}

function asWorkspace(source: readonly NoteEntry[] | Workspace): Workspace {
  return Array.isArray(source) ? buildWorkspace(source) : (source as Workspace);
}

/* ------------------------------------------------------------------ *
 * Scope: which pages a set of refs means
 * ------------------------------------------------------------------ */

function underFolder(path: string | null, folder: string): boolean {
  if (!path) return false;
  const base = normPath(folder).replace(/\/+$/, "");
  return normPath(path).startsWith(`${base}/`);
}

/** A page and every page under it in its note's tree. */
function subtreeIds(entry: NoteEntry, pageId: string): string[] {
  const at = entry.pages.findIndex((page) => page.pageId === pageId);
  if (at < 0) return [];
  const out = [entry.pages[at]!.pageId];
  const level = entry.pages[at]!.level;
  for (let i = at + 1; i < entry.pages.length && entry.pages[i]!.level > level; i += 1) out.push(entry.pages[i]!.pageId);
  return out;
}

function hasTag(page: PageEntry, key: string): boolean {
  return page.tags.some((tag) => {
    const own = tag.toLowerCase();
    return own === key || own.startsWith(`${key}/`);
  });
}

/**
 * The node ids of the pages a set of refs covers: a folder → every note
 * under it; a note → all its pages; a page → it and the pages under it; a
 * block or heading → its page; a tag → every page carrying it (or a tag
 * nested under it). No refs: every page in the workspace.
 */
export function scopePages(source: readonly NoteEntry[] | Workspace, refs: readonly ItemRef[]): Set<string> {
  const ws = asWorkspace(source);
  const out = new Set<string>();
  if (!refs.length) {
    for (const id of ws.pages.keys()) out.add(id);
    return out;
  }
  for (const ref of refs) {
    switch (ref.kind) {
      case "folder":
        for (const entry of ws.entries) if (underFolder(entry.path, ref.path)) for (const page of entry.pages) out.add(pageNodeId(entry.note, page.pageId));
        break;
      case "tag": {
        const key = ref.name.replace(/^#/, "").toLowerCase();
        for (const site of ws.pages.values()) if (hasTag(site.page, key)) out.add(site.id);
        break;
      }
      case "note":
        for (const entry of ws.entries) if (sameNote(entry.note, ref.note)) for (const page of entry.pages) out.add(pageNodeId(entry.note, page.pageId));
        break;
      case "page":
      case "block":
      case "heading":
        for (const entry of ws.entries) {
          if (!sameNote(entry.note, ref.note)) continue;
          let pageId = ref.pageId;
          if (!pageId && ref.kind !== "page") {
            pageId = entry.pages.find((page) => page.headings.some((h) => h.blockId === ref.blockId) || page.links.some((l) => l.blockId === ref.blockId))?.pageId ?? "";
          }
          const ids = ref.kind === "page" ? subtreeIds(entry, pageId) : pageId ? [pageId] : [];
          for (const id of ids) out.add(pageNodeId(entry.note, id));
        }
        break;
    }
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * The graph
 * ------------------------------------------------------------------ */

/**
 * The same edge kinds the graph view draws (graphview.ts `EdgeKind`, less
 * its tree-only "also"). "related" and "unlinked" are what pages say
 * (`shared/kbcontent.ts`): pages related by content, and a page whose
 * text names another's title without a link.
 */
export type WorkspaceEdgeKind = "link" | "mention" | "tree" | "tag" | "tagtree" | "item" | "related" | "unlinked";

/**
 * A node, shaped like the graph view's `SimNode` before layout (no x, y,
 * radius or colour, which the view owns): `GraphNode` (id, title, level,
 * degree) plus the fields `gather` fills in.
 */
export interface WorkspaceNode extends GraphNode {
  /** A page, a tag, or (with `blocks`) a board, plan, diagram or drawing on a page. */
  kind: "page" | "tag" | "block";
  /** What a click reveals: a page ref, a tag ref, or a block ref. */
  ref: ItemRef;
  /** For a block node: which kind of block, and how many cards, tasks or shapes it holds. */
  feature?: { kind: FeatureEntry["kind"]; items: number };
  /** The colour group: the note's group id (see `projects`); "" for a tag. */
  project: string;
  /** For a page: what colour-group queries look at. */
  subject: GroupSubject | null;
  /** A page no link or mention touches anywhere in the workspace (in the tag modes: that has no tag). */
  orphan: boolean;
  /** Sort key for Animate: the created day's time, else reading order after every dated page. */
  order: number;
  /** For a tag: the node ids of the pages that carry it or a tag nested under it. */
  pages: string[];
  /** For a tag: `#area/work`. */
  tagName: string;
  /** For a page: its parent page's node id in the page tree (for "Tree by directories"), or null. For a block: its page's. */
  parent: string | null;
  /** For a page: its tag keys (lower case), for "Tree by tags" and the colour groups. */
  tags: string[];
  /** In the refs' scope (true) or brought in by `depth` (false). Tags are false. */
  seed: boolean;
  /** For a page: its note's title, for labels and tooltips. */
  noteTitle: string;
}

export interface WorkspaceEdge {
  from: string;
  to: string;
  kind: WorkspaceEdgeKind;
  /** A "related" edge's similarity (0–1), an "unlinked" one's count of mentions. */
  weight?: number;
}

export interface WorkspaceGraphOptions {
  /** What to graph (see `scopePages`); empty: the whole workspace. */
  refs: ItemRef[];
  /** The graph view's mode; decides what "orphan" means. Default "links". */
  mode?: GraphMode;
  /** Steps of links and mentions to follow out of the scope, across notes. Default 0. */
  depth?: number;
  /** Include tag nodes and their edges. Default true. */
  tags?: boolean;
  /** Include parent → child edges of each note's page tree. Default true. */
  tree?: boolean;
  /** At most this many page nodes (seeds first). Default 5000. */
  maxNodes?: number;
  /**
   * Include a node for every board, plan, diagram and drawing on the
   * kept pages, tied to its page ("item" edges) and linked to the pages
   * its cards, tasks or shapes link to. Default false.
   */
  blocks?: boolean;
  /** Pages related by content, among the kept pages ("related" edges, each pair once; needs `content`). Default false. */
  related?: boolean;
  /** Unlinked mentions among the kept pages ("unlinked" edges, from the page whose text names the other; needs `content`). Default false. */
  unlinked?: boolean;
}

/** A block node's id: the `refKey` of its block ref. */
export function blockNodeId(note: NoteKey, pageId: string, blockId: string): string {
  return refKey({ kind: "block", note, pageId, blockId });
}

export interface WorkspaceGraph {
  nodes: WorkspaceNode[];
  edges: WorkspaceEdge[];
  /** One colour group per note in the graph, in reading order. */
  projects: { id: string; title: string; note: NoteKey }[];
  pageCount: number;
  tagCount: number;
  /** Pages left out because of `maxNodes`. */
  truncated: number;
}

const DEFAULT_MAX_NODES = 5000;

function dayTime(day: string | undefined): number {
  if (!day) return Number.NaN;
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return new Date(y, m - 1, d).getTime();
}

/**
 * The graph across notes for a set of refs: their pages, and with
 * `depth` > 0 the pages within that many link steps of them (in either
 * direction, across notes); the links, mentions and page-tree edges
 * among those pages; and their tags.
 */
export function workspaceGraph(source: readonly NoteEntry[] | Workspace, options: WorkspaceGraphOptions, content?: ContentRelations | null): WorkspaceGraph {
  const ws = asWorkspace(source);
  const mode = options.mode ?? "links";
  const depth = Math.max(0, Math.min(5, Math.floor(options.depth ?? 0)));
  const withTags = options.tags ?? true;
  const withTree = options.tree ?? true;
  const maxNodes = Math.max(1, options.maxNodes ?? DEFAULT_MAX_NODES);

  // The scope, then what lies within `depth` steps of it (on site numbers: see `CompactGraph`).
  const c = compactOf(ws);
  // No refs: every page (its ids as they are, without a set of them all).
  const seeds = options.refs.length ? scopePages(ws, options.refs) : null;
  const reach = new Int32Array(c.ids.length).fill(-1);
  let frontier: number[] = [];
  for (const id of seeds ?? c.ids) {
    const k = c.index.get(id);
    if (k !== undefined && reach[k]! < 0) {
      reach[k] = 0;
      frontier.push(k);
    }
  }
  const reached = [...frontier];
  for (let step = 1; step <= depth && frontier.length; step += 1) {
    const next: number[] = [];
    for (const k of frontier) {
      for (let a = c.start[k]!; a < c.start[k + 1]!; a += 1) {
        const other = c.adj[a]!;
        if (reach[other]! >= 0) continue;
        reach[other] = step;
        next.push(other);
        reached.push(other);
      }
    }
    frontier = next;
  }
  const orderOfSite = (k: number) => c.sites[k]!.order;
  let keptSites = reached;
  if (keptSites.length > maxNodes) keptSites.sort((a, b) => reach[a]! - reach[b]! || orderOfSite(a) - orderOfSite(b));
  const truncated = Math.max(0, keptSites.length - maxNodes);
  keptSites = keptSites.slice(0, maxNodes).sort((a, b) => orderOfSite(a) - orderOfSite(b));
  const kept = keptSites.map((k) => c.ids[k]!);
  const keep = new Set(kept);
  const keepSite = new Uint8Array(c.ids.length);
  for (const k of keptSites) keepSite[k] = 1;

  // Edges among the kept pages.
  const edges: WorkspaceEdge[] = [];
  const degreeOf = new Uint32Array(c.ids.length);
  for (let i = 0; i < c.from.length; i += 1) {
    const f = c.from[i]!;
    const t = c.to[i]!;
    if (!keepSite[f] || !keepSite[t]) continue;
    edges.push({ from: c.ids[f]!, to: c.ids[t]!, kind: c.kind[i] ? "mention" : "link" });
    degreeOf[f]! += 1;
    degreeOf[t]! += 1;
  }
  // What pages say (found by the caller over this very workspace: the same page numbers).
  if (content && content.pages === c.ids.length) {
    if (options.related) {
      const seen = new Set<number>();
      const { from, to, score } = content.related;
      for (let i = 0; i < from.length; i += 1) {
        const f = from[i]!;
        const t = to[i]!;
        if (!keepSite[f] || !keepSite[t]) continue;
        const pair = f < t ? f * 0x100000000 + t : t * 0x100000000 + f;
        if (seen.has(pair)) continue;
        seen.add(pair);
        edges.push({ from: c.ids[f]!, to: c.ids[t]!, kind: "related", weight: Math.round(similarity(score[i]!) * 1000) / 1000 });
      }
    }
    if (options.unlinked) {
      const { from, to, count } = content.mentions;
      for (let i = 0; i < from.length; i += 1) {
        if (keepSite[from[i]!] && keepSite[to[i]!]) edges.push({ from: c.ids[from[i]!]!, to: c.ids[to[i]!]!, kind: "unlinked", weight: count[i]! });
      }
    }
  }
  if (withTree) {
    for (const k of keptSites) {
      const site = c.sites[k]!;
      const parent = site.page.parentId ? pageNodeId(site.entry.note, site.page.parentId) : null;
      if (parent && keep.has(parent)) edges.push({ from: parent, to: site.id, kind: "tree" });
    }
  }

  // Page nodes.
  const anyDated = keptSites.some((k) => c.sites[k]!.page.createdFrom === "property");
  const nodes: WorkspaceNode[] = [];
  const projects = new Map<string, { id: string; title: string; note: NoteKey }>();
  const tagged = (page: PageEntry) => page.tags.length > 0;
  const tagModes = mode === "tags" || mode === "tagtree";
  for (const k of keptSites) {
    const { id, entry, page, order } = c.sites[k]!;
    const group = noteGroupId(entry.note);
    if (!projects.has(group)) projects.set(group, { id: group, title: entry.title, note: entry.note });
    const time = page.createdFrom === "property" ? dayTime(page.created) : Number.NaN;
    nodes.push({
      id,
      title: page.title,
      level: page.level,
      degree: degreeOf[k]!,
      kind: "page",
      ref: { kind: "page", note: entry.note, pageId: page.pageId },
      project: group,
      subject: { title: page.title, path: [...page.trail, page.title], tags: [...page.tags] },
      orphan: tagModes ? !tagged(page) : c.start[k + 1] === c.start[k],
      // Dated pages first, by date; undated ones after, in reading order.
      order: anyDated ? (Number.isFinite(time) ? time : 8.64e15 + order) : order,
      pages: [],
      tagName: "",
      parent: page.parentId ? pageNodeId(entry.note, page.parentId) : null,
      tags: page.tags.map((tag) => tag.toLowerCase()),
      seed: !seeds || seeds.has(id),
      noteTitle: entry.title,
    });
  }

  // Tag nodes: every tag on a kept page, with the tags above it.
  if (withTags) {
    const names = new Map<string, string>();
    // A set per tag (insertion order kept): a list's `includes` made this quadratic in a tag's pages.
    const under = new Map<string, Set<string>>();
    for (const node of nodes) {
      const site = ws.pages.get(node.id)!;
      for (const tag of site.page.tags) {
        const key = tag.toLowerCase();
        edges.push({ from: tagNodeId(key), to: node.id, kind: "tag" });
        for (const ancestor of tagAncestors(tag)) {
          const ancestorKey = ancestor.toLowerCase();
          if (!names.has(ancestorKey)) names.set(ancestorKey, ancestor);
          let list = under.get(ancestorKey);
          if (!list) under.set(ancestorKey, (list = new Set()));
          list.add(node.id);
        }
      }
    }
    const orderOf = new Map(nodes.map((node) => [node.id, node.order]));
    const keys = [...names.keys()].sort();
    for (const key of keys) {
      const parent = tagParent(names.get(key)!);
      if (parent && names.has(parent.toLowerCase())) edges.push({ from: tagNodeId(parent.toLowerCase()), to: tagNodeId(key), kind: "tagtree" });
      const pagesUnder = [...(under.get(key) ?? [])];
      nodes.push({
        id: tagNodeId(key),
        title: `#${names.get(key)}`,
        level: 0,
        degree: pagesUnder.length,
        kind: "tag",
        ref: { kind: "tag", name: names.get(key)! },
        project: "",
        subject: null,
        orphan: false,
        order: pagesUnder.reduce((min, id) => Math.min(min, orderOf.get(id) ?? Infinity), Infinity),
        pages: pagesUnder,
        tagName: `#${names.get(key)}`,
        parent: null,
        tags: [],
        seed: false,
        noteTitle: "",
      });
    }
  }

  // Block nodes: boards, plans, diagrams and drawings, with the links their items hold.
  let blockCount = 0;
  if (options.blocks) {
    const byId = new Map(nodes.map((node) => [node.id, node]));
    for (const id of kept) {
      const site = ws.pages.get(id)!;
      for (const feature of site.page.features) {
        const nodeId = blockNodeId(site.entry.note, site.page.pageId, feature.blockId);
        const targets = new Map<string, "link" | "mention">();
        for (const [links, kind] of [
          [site.page.links, "link"],
          [site.page.mentions, "mention"],
        ] as const) {
          for (const link of links) {
            if (link.blockId !== feature.blockId || !link.item) continue;
            const target = ws.resolve(site.entry, link.to);
            if (!target || !keep.has(target.id) || target.id === id) continue;
            if (targets.get(target.id) !== "link") targets.set(target.id, kind);
          }
        }
        const page = byId.get(id)!;
        nodes.push({
          id: nodeId,
          title: feature.title,
          level: page.level + 1,
          degree: targets.size,
          kind: "block",
          ref: { kind: "block", note: site.entry.note, pageId: site.page.pageId, blockId: feature.blockId },
          feature: { kind: feature.kind, items: feature.items },
          project: page.project,
          subject: null,
          orphan: false,
          order: page.order,
          pages: [],
          tagName: "",
          parent: id,
          tags: [],
          seed: page.seed,
          noteTitle: page.noteTitle,
        });
        blockCount += 1;
        edges.push({ from: id, to: nodeId, kind: "item" });
        for (const [target, kind] of targets) edges.push({ from: nodeId, to: target, kind });
      }
    }
  }

  return {
    nodes,
    edges,
    projects: [...projects.values()],
    pageCount: kept.length,
    tagCount: nodes.length - kept.length - blockCount,
    truncated,
  };
}

/* ------------------------------------------------------------------ *
 * Stats and activity
 * ------------------------------------------------------------------ */

/** An inclusive day range, `YYYY-MM-DD`; either end may be left open. */
export interface DayRange {
  from?: string;
  to?: string;
}

export interface WorkspaceStatsOptions extends DayRange {
  /** What to count (see `scopePages`); empty: the whole workspace. */
  refs: ItemRef[];
  /** How many top tags and most linked pages to list. Default 10. */
  top?: number;
}

export interface PageCount {
  ref: ItemRef;
  title: string;
  noteTitle: string;
  count: number;
}

export interface DayCount {
  day: string;
  created: number;
  updated: number;
}

export interface WorkspaceStats {
  counts: {
    notes: number;
    pages: number;
    words: number;
    /** Distinct page → page links and mentions out of the scope's pages. */
    links: number;
    /** Distinct tags on the scope's pages (as written; nested ones count once each). */
    tags: number;
    /** Pages in scope that no link or mention touches, anywhere in the workspace. */
    orphans: number;
    /** Links out of the scope's pages whose target was not found. */
    unresolved: number;
  };
  topTags: { name: string; count: number }[];
  /** By distinct pages linking to them from anywhere in the workspace. */
  mostLinked: PageCount[];
  /** Words of the pages created each day (by `created`), and the running total, within the range. */
  wordsOverTime: { day: string; words: number; total: number }[];
  /** Pages created and updated per day, within the range (days with none left out). */
  perDay: DayCount[];
  /** Where the dates came from: pages dated by a property, and by the file. */
  dated: { property: number; file: number };
}

const inRange = (day: string | undefined, range: DayRange) => !!day && (!range.from || day >= range.from) && (!range.to || day <= range.to);

/** Counts, top tags, the most linked pages and activity over time for a set of refs. */
export function workspaceStats(source: readonly NoteEntry[] | Workspace, options: WorkspaceStatsOptions): WorkspaceStats {
  const ws = asWorkspace(source);
  const top = Math.max(1, options.top ?? 10);
  const scope = options.refs.length ? scopePages(ws, options.refs) : compactOf(ws).ids;
  const notes = new Set<NoteEntry>();
  const tagCounts = new Map<string, { name: string; count: number }>();
  let words = 0;
  let orphans = 0;
  let unresolved = 0;
  const dated = { property: 0, file: 0 };
  const sites: PageSite[] = [];
  const siteNumbers: number[] = [];
  const c = compactOf(ws);
  const inScope = new Uint8Array(c.ids.length);
  for (const id of scope) {
    const site = ws.pages.get(id);
    if (!site) continue;
    const k = c.index.get(id)!;
    inScope[k] = 1;
    sites.push(site);
    siteNumbers.push(k);
    notes.add(site.entry);
    words += site.page.words;
    if (c.start[k + 1] === c.start[k]) orphans += 1;
    dated[site.page.createdFrom === "property" ? "property" : "file"] += 1;
    for (const tag of site.page.tags) {
      const key = tag.toLowerCase();
      const known = tagCounts.get(key) ?? { name: tag, count: 0 };
      known.count += 1;
      tagCounts.set(key, known);
    }
    // Counted when the workspace was built: its links that found no page.
    unresolved += c.unresolved[k]!;
  }
  let links = 0;
  for (let i = 0; i < c.from.length; i += 1) links += inScope[c.from[i]!]!;

  const mostLinked = sites
    .map((site, at) => ({ site, count: c.inbound[siteNumbers[at]!]! }))
    .filter((item) => item.count > 0)
    .sort((a, b) => b.count - a.count || a.site.order - b.site.order)
    .slice(0, top)
    .map(({ site, count }) => ({ ref: { kind: "page", note: site.entry.note, pageId: site.page.pageId } as ItemRef, title: site.page.title, noteTitle: site.entry.title, count }));

  const perDay = new Map<string, DayCount>();
  const wordsByDay = new Map<string, number>();
  for (const { page } of sites) {
    if (inRange(page.created, options)) {
      const day = perDay.get(page.created!) ?? { day: page.created!, created: 0, updated: 0 };
      day.created += 1;
      perDay.set(page.created!, day);
      wordsByDay.set(page.created!, (wordsByDay.get(page.created!) ?? 0) + page.words);
    }
    if (inRange(page.updated, options)) {
      const day = perDay.get(page.updated!) ?? { day: page.updated!, created: 0, updated: 0 };
      day.updated += 1;
      perDay.set(page.updated!, day);
    }
  }
  let total = 0;
  const wordsOverTime = [...wordsByDay.keys()].sort().map((day) => {
    total += wordsByDay.get(day)!;
    return { day, words: wordsByDay.get(day)!, total };
  });

  return {
    counts: { notes: notes.size, pages: sites.length, words, links, tags: tagCounts.size, orphans, unresolved },
    topTags: [...tagCounts.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, top),
    mostLinked,
    wordsOverTime,
    perDay: [...perDay.values()].sort((a, b) => (a.day < b.day ? -1 : 1)),
    dated,
  };
}

export interface ActivityOptions extends DayRange {
  /** Only these (see `scopePages`); left out or empty: the whole workspace. */
  refs?: ItemRef[];
}

export interface WorkspaceActivity {
  /** The days covered, inclusive. Empty strings when there is nothing to show. */
  from: string;
  to: string;
  /** Every day from `from` to `to`, in order, zeros included: a calendar heatmap's cells. */
  days: { day: string; created: number; updated: number; total: number }[];
  /** The largest `total`, for the colour scale. */
  max: number;
}

/** The most days a heatmap is given (ten years). */
const MAX_DAYS = 3660;

/**
 * Pages created and updated per day, every day of the range, for a
 * calendar heatmap. An open end of the range is the first (or last) day
 * any page has; the span is capped at ten years, counting back from `to`.
 */
export function workspaceActivity(source: readonly NoteEntry[] | Workspace, options: ActivityOptions = {}): WorkspaceActivity {
  const ws = asWorkspace(source);
  const scope = options.refs?.length ? scopePages(ws, options.refs) : compactOf(ws).ids;
  const counts = new Map<string, { created: number; updated: number }>();
  let first = "";
  let last = "";
  for (const id of scope) {
    const page = ws.pages.get(id)?.page;
    if (!page) continue;
    for (const [day, field] of [
      [page.created, "created"],
      [page.updated, "updated"],
    ] as const) {
      if (!day) continue;
      const count = counts.get(day) ?? { created: 0, updated: 0 };
      count[field] += 1;
      counts.set(day, count);
      if (!first || day < first) first = day;
      if (!last || day > last) last = day;
    }
  }
  const to = options.to ?? last;
  let from = options.from ?? first;
  if (!from || !to || from > to) return { from: "", to: "", days: [], max: 0 };
  const floor = shiftDay(to, -(MAX_DAYS - 1));
  if (from < floor) from = floor;
  const days: WorkspaceActivity["days"] = [];
  let max = 0;
  for (let day = from; day <= to; day = shiftDay(day, 1)) {
    const count = counts.get(day) ?? { created: 0, updated: 0 };
    const total = count.created + count.updated;
    max = Math.max(max, total);
    days.push({ day, created: count.created, updated: count.updated, total });
  }
  return { from, to, days, max };
}

/* ------------------------------------------------------------------ *
 * Occurrences: where a page is linked or mentioned
 * ------------------------------------------------------------------ */

/** What a "where it appears" list steps through; `text` is what Reveal highlights. */
export interface LinkOccurrence {
  note: NoteKey;
  pageId: string;
  blockId: string;
  /** The words to highlight in the block: the link's text, or the title as written. */
  text: string;
  /** A link, an @-mention, an embed, or the title in plain words (an unlinked mention). */
  kind: "link" | "mention" | "embed" | "text";
  /** The card or task that holds the link (shared/blockitems.ts): Reveal goes to it. */
  item?: string;
}

/** The page an occurrence search is for. */
export type OccurrenceTarget = string | { note: NoteKey; pageId: string; title?: string };

export interface OccurrenceOptions {
  /** The workspace, to resolve links to a page of another note. */
  workspace?: Workspace;
  /** The note's search units: with them, plain-text mentions of the title are found too. */
  units?: readonly SearchUnit[];
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Where, in one note, a page is linked, mentioned or embedded, and (with
 * `units`) where its title appears as plain words. The target is a page
 * id of this note or a page title (string), or a page ref, which with
 * `workspace` also matches links from this note to a page of another
 * note. In reading order; the target page's own blocks are skipped for
 * plain-text matches.
 */
export function occurrences(entry: NoteEntry, target: OccurrenceTarget, options: OccurrenceOptions = {}): LinkOccurrence[] {
  const ws = options.workspace;
  let title = "";
  let targetId: string | null = null; // node id, when known
  let localId: string | null = null; // page id in this note, when the target is here
  if (typeof target === "string") {
    const here = entry.pages.find((page) => page.pageId === target) ?? entry.pages.find((page) => lower(page.title) === lower(target));
    localId = here?.pageId ?? null;
    title = here?.title ?? target;
  } else {
    targetId = pageNodeId(target.note, target.pageId);
    if (sameNote(target.note, entry.note)) localId = target.pageId;
    title = target.title ?? ws?.pages.get(targetId)?.page.title ?? entry.pages.find((page) => page.pageId === localId)?.title ?? "";
  }
  const wantedTitle = lower(title);

  const matches = (link: PageLink): boolean => {
    if (ws && targetId) {
      const site = ws.resolve(entry, link.to);
      if (site) return site.id === targetId || (!!localId && sameNote(site.entry.note, entry.note) && site.page.pageId === localId);
    }
    const to = link.to;
    if (to.kind === "page") return to.pageId === localId;
    if (to.kind === "wiki") return !!wantedTitle && lower(to.page) === wantedTitle;
    if (to.kind === "mention") return !!wantedTitle && mentionPrefixes(to.text).some((prefix) => lower(prefix) === wantedTitle);
    return false;
  };
  /** What to highlight: a plain-text mention's words up to the end of the title, a `[[link]]`'s target or alias, a link's text. */
  const shownText = (link: PageLink, kind: LinkOccurrence["kind"]): string => {
    if (kind === "embed") return "";
    if (link.to.kind === "mention") {
      const prefix = mentionPrefixes(link.to.text).find((entry) => lower(entry) === wantedTitle);
      return prefix ? `@${prefix}` : link.text;
    }
    return link.text.replace(/^\[\[([^\]|]*)(?:\|([^\]]*))?\]\]$/, (_w, t: string, alias?: string) => alias || t);
  };

  // Reading order: the page's place in the note, then the block's in the page.
  const pageAt = new Map(entry.pages.map((page, at) => [page.pageId, at]));
  const blockAt = new Map<string, number>();
  for (const page of entry.pages) page.blockIds.forEach((id, at) => blockAt.set(id, at));
  const position = (pageId: string, blockId: string) => (pageAt.get(pageId) ?? 0) * 1e6 + (blockAt.get(blockId) ?? 0);

  const found: (LinkOccurrence & { at: number })[] = [];
  const linked = new Set<string>();
  for (const page of entry.pages) {
    const groups: [PageLink[], LinkOccurrence["kind"]][] = [
      [page.links, "link"],
      [page.mentions, "mention"],
      [page.embeds, "embed"],
    ];
    for (const [links, kind] of groups) {
      for (const link of links) {
        if (!matches(link)) continue;
        linked.add(link.blockId);
        const text = shownText(link, kind);
        found.push({ note: entry.note, pageId: page.pageId, blockId: link.blockId, text, kind, at: position(page.pageId, link.blockId), ...(link.item ? { item: link.item } : {}) });
      }
    }
  }

  if (options.units && wantedTitle.length >= 3) {
    const pattern = new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRegex(title.trim())}(?![\\p{L}\\p{N}_])`, "iu");
    const seen = new Set<string>();
    for (const unit of options.units) {
      if (!unit.blockId || unit.pageId === localId || linked.has(unit.blockId) || seen.has(unit.blockId)) continue;
      const match = pattern.exec(unit.text);
      if (!match) continue;
      seen.add(unit.blockId);
      found.push({ note: entry.note, pageId: unit.pageId, blockId: unit.blockId, text: match[0], kind: "text", at: position(unit.pageId, unit.blockId) });
    }
  }
  return found.sort((a, b) => a.at - b.at).map(({ at: _at, ...rest }) => rest);
}

/** A card, task, shape or drawing element of a note that links to (or @mentions) one of its pages. */
export interface ItemBacklink extends LinkOccurrence {
  item: string;
  /** What the item is called: the card's title, the task's name, the shape's label. */
  label: string;
  /** "Board", "Plan", "Diagram" or "Drawing": the feature the item is in. */
  feature: string;
}

/**
 * The items of one note that link to a page of it, by `[[link]]` or by a
 * plain-text @mention of its title (the in-note backlinks panel lists
 * them beside the blocks that link). Only the boards, plans, diagrams and
 * drawings are indexed, so it stays cheap on a long note; the page's own
 * items are left out, as a page's own blocks are.
 */
export function itemBacklinks(doc: NoterDoc, note: NoteKey, pageId: string): ItemBacklink[] {
  const features = { ...doc, pages: doc.pages.map((page) => ({ ...page, blocks: page.blocks.filter((block) => blockItems(block).length > 0) })) };
  const blocks = new Map<string, Block>();
  for (const page of features.pages) for (const block of page.blocks) blocks.set(block.id, block);
  const out: ItemBacklink[] = [];
  const seen = new Set<string>();
  for (const found of occurrences(indexNote(features, note), pageId)) {
    if (!found.item || found.pageId === pageId) continue;
    const key = `${found.blockId}|${found.item}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const block = blocks.get(found.blockId);
    const item = block ? blockItems(block).find((entry) => entry.id === found.item) : undefined;
    if (!block || !item) continue;
    out.push({ ...found, item: found.item, label: item.label, feature: featureNoun(block) ?? "Block" });
  }
  return out;
}
