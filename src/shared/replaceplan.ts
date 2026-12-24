/**
 * Replace across notes, planned: what Find in Notes' "Replace…" shows in
 * its preview, and the edits that applying it sends (docs/SEARCH.md).
 *
 * The plan is made in two steps, both DOM-free and pure, so the view
 * (open notes) and the window's part of the request for notes on disk (shared/requests.ts, over
 * what the Rust back end sends) plan alike:
 *
 *   1. `planDocReplace` / `planMarkdownReplace` find every match in a
 *      note's replaceable fields and say what each becomes, with the
 *      line around it for the preview. A rich-text field is read as the
 *      screen shows it (`replace.ts` `htmlText`), so tags and attributes
 *      are never touched; a Markdown file is read as its raw text.
 *   2. `noteEditOf` keeps the matches the person left ticked and turns
 *      them into field changes: `{ loc, before, after }`, the whole
 *      field's value before and after. `applyChanges` applies those to a
 *      document only when every field still holds its `before`, so an
 *      edit made in between is never written over.
 *
 * Link targets are left alone unless `includeLinks` is set: the target
 * of a `[[Target|alias]]` (the alias is words, and is replaced), a
 * Markdown link's destination, an autolink or a bare web address. With
 * `includeLinks`, a rich-text link's `href` is replaced too (decoded
 * first, so `#wiki:Old%20name` matches "Old name").
 *
 * Preserve case (Sublime's): the replacement takes the shape of what it
 * replaces — "SERVICE" → "API", "service" → "api", "Service" → "Api" —
 * and is used as typed when the match is of mixed case.
 *
 * Also the edit shapes shared with the rename planners (`renameplan.ts`)
 * and the back end (native/src/rpc/library/replace.rs).
 */
import type { PathMask } from "./glob";
import type { ItemRef, NoteKey } from "./itemref";
import { applyInHtml, compileReplacer, findMatches, htmlText, type HtmlMatch } from "./replace";
import type { SearchOptions } from "./search";
import type { Block, DocPage, NoterDoc } from "./types";

/* ------------------------------------------------------------------ *
 * Shapes
 * ------------------------------------------------------------------ */

export interface ReplaceSpec {
  query: string;
  options: SearchOptions;
  replacement: string;
  /** Give the replacement the case of what it replaces. */
  preserveCase?: boolean;
  /** Replace inside link targets (hrefs, `[[target]]`, Markdown destinations) too. */
  includeLinks?: boolean;
}

/** A path into a block (or a page, for its title): `["items", 2, "html"]`. */
export type FieldPath = (string | number)[];

/**
 * Where a stored string lives. A page's title: `blockId` null and path
 * `["title"]`. A Markdown file's raw text: `pageId` "", `blockId` null,
 * path `["$text"]`.
 */
export interface FieldLoc {
  pageId: string;
  blockId: string | null;
  path: FieldPath;
}

/** One link a rename rewrites, for the list in its dialog. */
export interface LinkChange {
  from: string;
  to: string;
}

/** A stored string's whole value before and after. */
export interface FieldChange {
  loc: FieldLoc;
  before: string;
  after: string;
  /** For a rename: the links this change rewrites. */
  links?: LinkChange[];
}

/** "doc": a Noter note (the document model); "md": a Markdown file's raw text. */
export type NoteFormat = "doc" | "md";

/** Everything one apply changes in one note. */
export interface NoteEdit {
  note: NoteKey;
  /** The file (for an open note, where it is saved; null: never saved). */
  path: string | null;
  /** The file's modification time when planned: a file changed since is refused. */
  mtime?: number;
  format: NoteFormat;
  title: string;
  changes: FieldChange[];
  /** Replacements (or links rewritten) in it. */
  count: number;
}

/** One match in the preview. */
export interface PlannedMatch {
  /** `field.match`, unique in its note. */
  id: string;
  /** In the field's text: the visible text of rich text, else the raw string. */
  start: number;
  end: number;
  /** What it becomes. */
  text: string;
  /** In a link's target (only with `includeLinks`). */
  inLink?: boolean;
  /** The line around it, for the preview. */
  before: string;
  match: string;
  after: string;
}

export interface PlannedField {
  loc: FieldLoc;
  /** "html": rich text; "text": a plain string; "md": a Markdown file. */
  kind: "html" | "text" | "md";
  /** The stored value now. */
  source: string;
  pageId: string;
  pageTitle: string;
  /** The page's ancestors' titles, outermost first. */
  trail: string[];
  /** "Title", "Text", "List"… */
  label: string;
  matches: PlannedMatch[];
}

export interface PlannedNote {
  note: NoteKey;
  path: string | null;
  mtime?: number;
  format: NoteFormat;
  title: string;
  /** Open in a tab (changed through the editor) or only on disk. */
  open: boolean;
  fields: PlannedField[];
  count: number;
}

/* ------------------------------------------------------------------ *
 * The RPC's shapes (native/src/rpc/library/replace.rs)
 * ------------------------------------------------------------------ */

export interface PlanReplaceParams {
  spec: ReplaceSpec;
  /** Open notes' paths: the view plans those. */
  exclude: string[];
  mask?: PathMask;
  /** The scope; none or empty: everywhere. */
  refs?: ItemRef[];
}

export interface PlanReplaceResult {
  notes: PlannedNote[];
  fileCount: number;
  truncated: boolean;
  error?: string;
  /** Notes the pattern was too slow for, by path: not searched to the end, so left as they are. */
  gaveUp?: string[];
}

/** A page renamed, or files moved; `exclude`: open notes' paths. */
export type PlanRenameParams =
  | { kind: "page"; target: { note: NoteKey; pageId: string; noteTitle?: string }; oldTitle: string; newTitle: string; exclude: string[] }
  | { kind: "files"; moves: { from: string; to: string }[]; exclude: string[] };

export interface FileOutcome {
  path: string;
  count: number;
}

export interface FileRefusal {
  path: string;
  reason: string;
}

export interface ReplaceFilesResult {
  /** The batch, for `undoReplace`; null when no file was written. */
  id: string | null;
  applied: FileOutcome[];
  refused: FileRefusal[];
}

export interface UndoReplaceResult {
  ok: boolean;
  restored: string[];
  refused: FileRefusal[];
  message: string;
}

/* ------------------------------------------------------------------ *
 * Preserve case
 * ------------------------------------------------------------------ */

/** The replacement in the case of what it replaces (see the header). */
export function preserveCase(matched: string, replacement: string): string {
  const letters = matched.replace(/[^\p{L}]/gu, "");
  if (!letters || !/\p{L}/u.test(replacement)) return replacement;
  const upper = letters.toUpperCase();
  const lower = letters.toLowerCase();
  if (upper === lower) return replacement; // no case in this script
  if (letters.length > 1 && letters === upper) return replacement.toUpperCase();
  if (letters === lower) return replacement.toLowerCase();
  const first = letters[0]!;
  if (first === first.toUpperCase() && letters.slice(1) === letters.slice(1).toLowerCase()) {
    const lowered = replacement.toLowerCase();
    // "Api" from "api" or "API"; but a typed "iPhone" keeps its own shape after the first letter.
    const rest = replacement.slice(1) === replacement.slice(1).toUpperCase() ? lowered.slice(1) : replacement.slice(1);
    return replacement.charAt(0).toUpperCase() + rest;
  }
  return replacement;
}

/* ------------------------------------------------------------------ *
 * Link targets
 * ------------------------------------------------------------------ */

type Range = [number, number];

/** `[[target]]` / `[[target|alias]]`: the target part. */
const WIKI = /\[\[([^\[\]|\n]+)(\|[^\[\]\n]*)?\]\]/g;

/** The targets of `[[…]]` wikilinks in text (the alias is left replaceable). */
function wikiTargets(text: string): Range[] {
  const out: Range[] = [];
  for (const match of text.matchAll(WIKI)) {
    const start = match.index! + 2;
    out.push([start, start + match[1]!.length]);
  }
  return out;
}

/** Bare web addresses. */
const BARE_URL = /\b(?:https?|ftp|file|mailto):[^\s<>()\[\]"']+/gi;

/** Link targets in Markdown: destinations, autolinks, reference definitions, wikilink targets, bare URLs. */
export function markdownLinkRanges(text: string): Range[] {
  const out: Range[] = wikiTargets(text);
  // [label](destination "title") and ![alt](src)
  for (const match of text.matchAll(/\]\(\s*(<[^>\n]*>|[^)\s]+)/g)) {
    const start = match.index! + match[0].length - match[1]!.length;
    out.push([start, start + match[1]!.length]);
  }
  // <https://…>
  for (const match of text.matchAll(/<([a-z][\w+.-]*:[^>\s]*)>/gi)) out.push([match.index!, match.index! + match[0].length]);
  // [ref]: destination
  for (const match of text.matchAll(/^ {0,3}\[[^\]\n]+\]:[ \t]*(\S+)/gm)) {
    const start = match.index! + match[0].length - match[1]!.length;
    out.push([start, start + match[1]!.length]);
  }
  for (const match of text.matchAll(BARE_URL)) out.push([match.index!, match.index! + match[0].length]);
  return out;
}

function overlaps(match: { start: number; end: number }, ranges: readonly Range[]): boolean {
  return ranges.some(([from, to]) => match.start < to && match.end > from);
}

/* ------------------------------------------------------------------ *
 * Finding
 * ------------------------------------------------------------------ */

const CONTEXT = 48;

/** The line around a match, clipped to `CONTEXT` characters each side. */
function around(text: string, start: number, end: number): { before: string; match: string; after: string } {
  let from = text.lastIndexOf("\n", start - 1) + 1;
  let to = text.indexOf("\n", end);
  if (to < 0) to = text.length;
  let lead = "";
  let tail = "";
  if (start - from > CONTEXT) {
    from = start - CONTEXT;
    lead = "…";
  }
  if (to - end > CONTEXT) {
    to = end + CONTEXT;
    tail = "…";
  }
  return { before: lead + text.slice(from, start), match: text.slice(start, end), after: text.slice(end, to) + tail };
}

type Compiled = { replacer: Exclude<ReturnType<typeof compileReplacer>, { error: string }>; spec: ReplaceSpec };

function compile(spec: ReplaceSpec): Compiled | { error: string } {
  const replacer = compileReplacer(spec.query, spec.options);
  if ("error" in replacer) return replacer;
  return { replacer, spec };
}

/** The matches in a plain string, link targets dropped unless asked for, case preserved when asked. */
function matchesIn(text: string, compiled: Compiled, skip: readonly Range[]): HtmlMatch[] {
  const found = findMatches(text, compiled.replacer, compiled.spec.replacement);
  return found
    .filter((match) => compiled.spec.includeLinks || !overlaps(match, skip))
    .map((match) => (compiled.spec.preserveCase ? { ...match, text: preserveCase(text.slice(match.start, match.end), match.text) } : match));
}

function planned(fieldIndex: number, text: string, found: HtmlMatch[], inLink = false, offset = 0): PlannedMatch[] {
  return found.map((match, at) => ({
    id: `${fieldIndex}.${at + offset}`,
    start: match.start,
    end: match.end,
    text: match.text,
    ...(inLink ? { inLink: true } : {}),
    ...around(text, match.start, match.end),
  }));
}

/* ------------------------------------------------------------------ *
 * Rich text: the visible text, and (with includeLinks) the hrefs
 * ------------------------------------------------------------------ */

const HREF = /\bhref="([^"]*)"/i;

function unescapeAttr(value: string): string {
  return value.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}

function escapeAttr(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** An href as a person reads it, and how to write a new reading back. */
interface HrefText {
  token: number;
  text: string;
  write(next: string): string;
}

function hrefTexts(tokens: readonly string[]): HrefText[] {
  const out: HrefText[] = [];
  tokens.forEach((token, index) => {
    if (index % 2 === 0 || !/^<a\b/i.test(token)) return;
    const match = HREF.exec(token);
    if (!match) return;
    const raw = unescapeAttr(match[1]!);
    const wiki = raw.startsWith("#wiki:");
    const body = wiki ? raw.slice(6) : raw;
    const encoded = /%[0-9a-f]{2}/i.test(body);
    const text = encoded ? safeDecode(body) : body;
    out.push({
      token: index,
      text,
      write: (next) => {
        const value = (wiki ? "#wiki:" : "") + (encoded ? (wiki ? encodeURIComponent(next) : encodeURI(next)) : next);
        return token.replace(HREF, `href="${escapeAttr(value)}"`);
      },
    });
  });
  return out;
}

interface HtmlPlan {
  matches: PlannedMatch[];
  /** The rich text with the chosen matches replaced. */
  apply(chosen: ReadonlySet<string>): string;
}

function planHtml(html: string, compiled: Compiled, fieldIndex: number): HtmlPlan {
  const source = htmlText(html);
  const textMatches = planned(fieldIndex, source.text, matchesIn(source.text, compiled, wikiTargets(source.text)));
  const links: { href: HrefText; found: HtmlMatch[]; ids: string[] }[] = [];
  const matches = [...textMatches];
  if (compiled.spec.includeLinks) {
    let offset = textMatches.length;
    for (const href of hrefTexts(source.tokens)) {
      const found = matchesIn(href.text, compiled, []);
      if (!found.length) continue;
      const items = planned(fieldIndex, href.text, found, true, offset);
      offset += items.length;
      matches.push(...items);
      links.push({ href, found, ids: items.map((item) => item.id) });
    }
  }
  return {
    matches,
    apply(chosen) {
      const tokens = [...source.tokens];
      for (const link of links) {
        const keep = link.found.filter((_m, at) => chosen.has(link.ids[at]!));
        if (keep.length) tokens[link.href.token] = link.href.write(splice(link.href.text, keep));
      }
      const text = textMatches.filter((match) => chosen.has(match.id));
      return applyInHtml({ ...source, tokens }, text);
    },
  };
}

/** Plain text with the given matches (in order, not overlapping) replaced. */
export function splice(text: string, matches: readonly { start: number; end: number; text: string }[]): string {
  let out = "";
  let at = 0;
  for (const match of matches) {
    out += text.slice(at, match.start) + match.text;
    at = match.end;
  }
  return out + text.slice(at);
}

/* ------------------------------------------------------------------ *
 * Fields of a note
 * ------------------------------------------------------------------ */

const LABEL: Record<string, string> = {
  title: "Title",
  heading: "Heading",
  paragraph: "Text",
  list: "List",
  table: "Table",
  quote: "Quote",
  code: "Code",
};

interface RawField {
  loc: FieldLoc;
  kind: "html" | "text";
  value: string;
  label: string;
}

/**
 * The fields replace may change: what `replace.ts` `replaceInBlock`
 * changes, plus page titles, plus review comments (each remark of a
 * thread, `threads[t].comments[c].text`, and a base card's comments,
 * `comments[c].text`: plain text held by the page, labelled "Comment").
 * Search finds those (`docUnits`), so Replace changes them too.
 */
export function replaceableFields(page: DocPage): RawField[] {
  const out: RawField[] = [{ loc: { pageId: page.id, blockId: null, path: ["title"] }, kind: "text", value: page.title, label: LABEL.title! }];
  const add = (block: Block, path: FieldPath, kind: "html" | "text", value: string) =>
    out.push({ loc: { pageId: page.id, blockId: block.id, path }, kind, value, label: LABEL[block.kind] ?? block.kind });
  for (const block of page.blocks) {
    switch (block.kind) {
      case "heading":
      case "paragraph":
        add(block, ["html"], "html", block.html);
        break;
      case "quote":
        add(block, ["html"], "html", block.html);
        add(block, ["cite"], "text", block.cite);
        break;
      case "list":
        block.items.forEach((item, at) => add(block, ["items", at, "html"], "html", item.html));
        break;
      case "table":
        block.rows.forEach((row, r) => row.cells.forEach((cell, c) => add(block, ["rows", r, "cells", c, "html"], "html", cell.html)));
        break;
      case "code":
        add(block, ["text"], "text", block.text);
        break;
      default:
        break;
    }
  }
  const remark = (path: FieldPath, value: string) => out.push({ loc: { pageId: page.id, blockId: null, path }, kind: "text", value, label: "Comment" });
  (page.threads ?? []).forEach((thread, t) => thread.comments.forEach((comment, c) => remark(["threads", t, "comments", c, "text"], comment.text)));
  (page.comments ?? []).forEach((comment, c) => remark(["comments", c, "text"], comment.text));
  return out;
}

/** The titles above each page, outermost first. */
export function pageTrails(pages: readonly DocPage[]): Map<string, string[]> {
  const trails = new Map<string, string[]>();
  const stack: string[] = [];
  for (const page of pages) {
    const level = page.level ?? 0;
    stack.length = Math.min(stack.length, level);
    trails.set(page.id, [...stack]);
    stack[level] = page.title || "Untitled page";
  }
  return trails;
}

/** A field planned, with a way to apply a chosen subset of its matches. */
interface FieldPlan {
  field: PlannedField;
  apply(chosen: ReadonlySet<string>): string;
}

const plans = new WeakMap<PlannedField, FieldPlan["apply"]>();

/**
 * Every replacement in a note's replaceable fields, by page (only the
 * pages in `pageIds`, when given). An invalid pattern is an error.
 */
export function planDocReplace(doc: NoterDoc, spec: ReplaceSpec, pageIds?: ReadonlySet<string> | null): PlannedField[] | { error: string } {
  const compiled = compile(spec);
  if ("error" in compiled) return compiled;
  const trails = pageTrails(doc.pages);
  const out: PlannedField[] = [];
  let index = 0;
  for (const page of doc.pages) {
    if (pageIds && !pageIds.has(page.id)) continue;
    for (const raw of replaceableFields(page)) {
      if (!raw.value) continue;
      const at = index;
      let matches: PlannedMatch[];
      let apply: FieldPlan["apply"];
      if (raw.kind === "html") {
        const plan = planHtml(raw.value, compiled, at);
        matches = plan.matches;
        apply = plan.apply;
      } else {
        // A code block or a title: every match is words.
        matches = planned(at, raw.value, matchesIn(raw.value, compiled, compiled.spec.includeLinks ? [] : raw.loc.path[0] === "text" ? [] : wikiTargets(raw.value)));
        apply = (chosen) => splice(raw.value, matches.filter((match) => chosen.has(match.id)));
      }
      if (!matches.length) continue;
      index += 1;
      const field: PlannedField = {
        loc: raw.loc,
        kind: raw.kind,
        source: raw.value,
        pageId: page.id,
        pageTitle: page.title || "Untitled page",
        trail: trails.get(page.id) ?? [],
        label: raw.label,
        matches,
      };
      plans.set(field, apply);
      out.push(field);
    }
  }
  return out;
}

/** Every replacement in a Markdown file's raw text: one field, link targets left alone unless asked. */
export function planMarkdownReplace(text: string, spec: ReplaceSpec, title = ""): PlannedField[] | { error: string } {
  const compiled = compile(spec);
  if ("error" in compiled) return compiled;
  const matches = planned(0, text, matchesIn(text, compiled, markdownLinkRanges(text)));
  if (!matches.length) return [];
  const field: PlannedField = {
    loc: { pageId: "", blockId: null, path: ["$text"] },
    kind: "md",
    source: text,
    pageId: "",
    pageTitle: title,
    trail: [],
    label: "Markdown",
    matches,
  };
  plans.set(field, (chosen) => splice(text, matches.filter((match) => chosen.has(match.id))));
  return [field];
}

/**
 * The field's value with the chosen matches replaced. A field that came
 * over the RPC (no plan kept in this process) is planned again from its
 * source with the same spec, which finds the same matches.
 */
export function applyField(field: PlannedField, chosen: ReadonlySet<string>, spec?: ReplaceSpec): string {
  let apply = plans.get(field);
  if (!apply) {
    if (field.kind === "md") {
      if (!spec) throw new Error("A spec is needed to apply a field planned elsewhere.");
      const again = planMarkdownReplace(field.source, spec);
      if ("error" in again || !again[0]) return field.source;
      apply = plans.get(again[0])!;
    } else if (field.kind === "text") {
      apply = (keep) => splice(field.source, field.matches.filter((match) => keep.has(match.id)));
    } else {
      if (!spec) throw new Error("A spec is needed to apply a field planned elsewhere.");
      const compiled = compile(spec);
      if ("error" in compiled) return field.source;
      const index = Number(field.matches[0]?.id.split(".")[0] ?? 0);
      apply = planHtml(field.source, compiled, index).apply;
    }
  }
  return apply(chosen);
}

/** The ids of every match in a plan: all ticked, as the preview starts. */
export function allMatchIds(note: PlannedNote): Set<string> {
  return new Set(note.fields.flatMap((field) => field.matches.map((match) => match.id)));
}

/** A planned note with the chosen matches, as the edit to apply (null when none is chosen). */
export function noteEditOf(note: PlannedNote, chosen: ReadonlySet<string>, spec: ReplaceSpec): NoteEdit | null {
  const changes: FieldChange[] = [];
  let count = 0;
  for (const field of note.fields) {
    const keep = field.matches.filter((match) => chosen.has(match.id));
    if (!keep.length) continue;
    const after = applyField(field, chosen, spec);
    if (after === field.source) continue;
    changes.push({ loc: field.loc, before: field.source, after });
    count += keep.length;
  }
  if (!changes.length) return null;
  return { note: note.note, path: note.path, ...(note.mtime !== undefined ? { mtime: note.mtime } : {}), format: note.format, title: note.title, changes, count };
}

/* ------------------------------------------------------------------ *
 * Applying changes to a document
 * ------------------------------------------------------------------ */

function getAt(root: unknown, path: FieldPath): unknown {
  let at: unknown = root;
  for (const key of path) {
    if (at === null || typeof at !== "object") return undefined;
    at = (at as Record<string | number, unknown>)[key];
  }
  return at;
}

function setAt(root: unknown, path: FieldPath, value: string): void {
  let at = root as Record<string | number, unknown>;
  for (const key of path.slice(0, -1)) at = at[key] as Record<string | number, unknown>;
  at[path[path.length - 1]!] = value;
}

/** The object a field's path starts from: the page (title) or the block, wherever it is now. */
function holderOf(doc: NoterDoc, loc: FieldLoc): unknown {
  const page = doc.pages.find((entry) => entry.id === loc.pageId);
  if (loc.blockId === null) return page;
  const here = page?.blocks.find((block) => block.id === loc.blockId);
  if (here) return here;
  for (const other of doc.pages) {
    const block = other.blocks.find((entry) => entry.id === loc.blockId);
    if (block) return block;
  }
  return undefined;
}

/** A field's value now, or undefined when it is gone. */
export function readField(doc: NoterDoc, loc: FieldLoc): string | undefined {
  const holder = holderOf(doc, loc);
  if (!holder) return undefined;
  const value = getAt(holder, loc.path);
  return typeof value === "string" ? value : undefined;
}

export interface ApplyOutcome {
  ok: boolean;
  /** Fields that no longer hold what the plan read: nothing was changed. */
  conflicts: FieldLoc[];
}

/**
 * Applies changes to a document, all or nothing: when any field no
 * longer holds its `before` (or is gone), nothing changes. With
 * `reverse`, puts each `before` back where the field still holds its
 * `after` (an undo).
 */
export function applyChanges(doc: NoterDoc, changes: readonly FieldChange[], reverse = false): ApplyOutcome {
  const conflicts: FieldLoc[] = [];
  for (const change of changes) {
    const expected = reverse ? change.after : change.before;
    if (readField(doc, change.loc) !== expected) conflicts.push(change.loc);
  }
  if (conflicts.length) return { ok: false, conflicts };
  for (const change of changes) setAt(holderOf(doc, change.loc), change.loc.path, reverse ? change.before : change.after);
  return { ok: true, conflicts: [] };
}

/** Applies changes to a Markdown file's raw text (one `$text` change), or null on a conflict. */
export function applyTextChanges(text: string, changes: readonly FieldChange[], reverse = false): string | null {
  let out = text;
  for (const change of changes) {
    if (change.loc.path[0] !== "$text") return null;
    const expected = reverse ? change.after : change.before;
    if (out !== expected) return null;
    out = reverse ? change.before : change.after;
  }
  return out;
}

/** "42 replacements in 7 notes". */
export function countLine(count: number, notes: number, noun = "replacement"): string {
  return `${count} ${noun}${count === 1 ? "" : "s"} in ${notes} note${notes === 1 ? "" : "s"}`;
}
