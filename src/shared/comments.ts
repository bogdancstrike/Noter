/**
 * Review comments: Word-style threads on a span of a page's text.
 *
 * The model
 * ---------
 * A page carries `threads` (types.ts `CommentThread`), sorted by where
 * they sit on the page. The words a thread is about are marked in the
 * block's own rich text with `<span class="cmt" data-c="threadId">`, so
 * the mark travels with the words as they are typed around, cut, pasted
 * and undone; nothing has to recompute offsets on every keystroke. The
 * thread's `anchor` keeps the last place the span was seen (block, field,
 * offsets) and the words it covered (`quote`), which is what finds it
 * again when the span itself is lost: a Markdown round trip, the words
 * deleted and retyped.
 *
 * `syncAnchors(page)` is the one place that reconciles the two:
 *   - a span found: the anchor follows it (pieces of a split span count
 *     as one; adjacent pieces are merged back);
 *   - no span: the quote is looked for in the anchor's block (nearest
 *     the old offset), then anywhere on the page, and wrapped again;
 *   - not found: the thread is `orphaned` (shown at the top of the
 *     margin), never dropped;
 *   - spans with no thread, and copies of a span in another field, are
 *     unwrapped (the words stay).
 *
 * Merge-friendly for git: ids are stable, threads are sorted by
 * position, and each thread is one self-contained JSON object.
 *
 * Also here, all pure: the thread operations (add, reply, edit, delete,
 * resolve, reopen), the margin's card stacking (`stackCards`), the
 * Markdown forms (an HTML comment per page in an export, and a review
 * summary), and the printed form (numbered notes at the foot of a page).
 *
 * DOM-free: imported by both sides and the tests.
 */
import { escapeHtml } from "./richtext";
import { blockTexts } from "./search";
import type { Block, CommentAnchor, CommentThread, DocPage, NoterDoc, ThreadComment } from "./types";
import { lookup } from "./lookup";

/* ------------------------------------------------------------------ *
 * Rich-text fields
 * ------------------------------------------------------------------ */

/** One editable piece of rich text in a block. */
export interface RichField {
  get(): string;
  set(html: string): void;
}

/** The block's rich-text fields in reading order: its text, a list's items, a table's cells. */
export function richFields(block: Block): RichField[] {
  switch (block.kind) {
    case "heading":
    case "paragraph":
    case "quote":
      return [{ get: () => block.html, set: (html) => (block.html = html) }];
    case "list":
      return block.items.map((item) => ({ get: () => item.html, set: (html) => (item.html = html) }));
    case "table":
      return block.rows.flatMap((row) => row.cells.map((cell) => ({ get: () => cell.html, set: (html) => (cell.html = html) })));
    default:
      return [];
  }
}

/* ------------------------------------------------------------------ *
 * A small tokenizer over sanitised rich text
 * ------------------------------------------------------------------ */

type Token =
  | { kind: "text"; raw: string; units: string[]; length: number }
  | { kind: "tag"; raw: string; name: string; closing: boolean; thread: string | null };

const TAG = /<\/?([a-zA-Z][a-zA-Z0-9-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
const ENTITY = /&(#?[a-zA-Z0-9]{1,8});/y;
const ENTITIES: Record<string, string> = lookup({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'" });

/** Characters of a text run, an entity counting as the one character it stands for. */
function unitsOf(raw: string): string[] {
  const units: string[] = [];
  for (let i = 0; i < raw.length; ) {
    if (raw[i] === "&") {
      ENTITY.lastIndex = i;
      const match = ENTITY.exec(raw);
      if (match) {
        units.push(match[0]);
        i += match[0].length;
        continue;
      }
    }
    // Keep a surrogate pair together.
    const code = raw.codePointAt(i)!;
    const char = String.fromCodePoint(code);
    units.push(char);
    i += char.length;
  }
  return units;
}

function decodeUnit(unit: string): string {
  if (!unit.startsWith("&") || unit.length === 1) return unit;
  const name = unit.slice(1, -1);
  if (ENTITIES[name.toLowerCase()]) return ENTITIES[name.toLowerCase()]!;
  if (/^#\d+$/.test(name)) return String.fromCodePoint(Number(name.slice(1)));
  if (/^#x[0-9a-f]+$/i.test(name)) return String.fromCodePoint(parseInt(name.slice(2), 16));
  return unit;
}

function textToken(raw: string): Token {
  const units = unitsOf(raw);
  return { kind: "text", raw, units, length: units.reduce((sum, unit) => sum + decodeUnit(unit).length, 0) };
}

/** How many of `units` make up the first `offset` characters of their text. */
function unitsBefore(units: string[], offset: number): number {
  let index = 0;
  for (let at = 0; index < units.length && at < offset; index += 1) at += decodeUnit(units[index]!).length;
  return index;
}

function threadOf(attrs: string): string | null {
  if (!/class\s*=\s*["']?[^"'>]*\bcmt\b/i.test(attrs)) return null;
  const id = /data-c\s*=\s*["']?([A-Za-z0-9_-]{1,48})/i.exec(attrs);
  return id ? id[1]! : null;
}

function tokenize(html: string): Token[] {
  const out: Token[] = [];
  let cursor = 0;
  for (const match of html.matchAll(TAG)) {
    if (match.index > cursor) out.push(textToken(html.slice(cursor, match.index)));
    const name = match[1]!.toLowerCase();
    const closing = match[0].startsWith("</");
    out.push({ kind: "tag", raw: match[0], name, closing, thread: !closing && name === "span" ? threadOf(match[2] ?? "") : null });
    cursor = match.index + match[0].length;
  }
  if (cursor < html.length) out.push(textToken(html.slice(cursor)));
  return out;
}

/** How many characters a token adds to the plain text, as a string's length counts them (an emoji is two). */
function tokenLength(token: Token): number {
  if (token.kind === "text") return token.length;
  return token.name === "br" ? 1 : 0;
}

/** A field's plain text, as anchors count it: tags dropped, entities decoded, `<br>` a newline. */
export function fieldText(html: string): string {
  let out = "";
  for (const token of tokenize(html)) {
    if (token.kind === "text") out += token.units.map(decodeUnit).join("");
    else if (token.name === "br") out += "\n";
  }
  return out;
}

/** Where a thread's span covers a field: from its first piece to its last. */
interface SpanFound {
  start: number;
  end: number;
  pieces: number;
}

/** Every comment span in a field, by thread id. Pieces of a split span count as one. */
export function findSpans(html: string): Map<string, SpanFound> {
  const found = new Map<string, SpanFound>();
  // Every open <span>, with the thread it marks (or null), so a close pairs with its open.
  const stack: (string | null)[] = [];
  let at = 0;
  for (const token of tokenize(html)) {
    if (token.kind === "tag" && token.name === "span") {
      if (token.closing) {
        const id = stack.pop();
        if (id) {
          const entry = found.get(id);
          if (entry) entry.end = Math.max(entry.end, at);
        }
      } else {
        stack.push(token.thread);
        if (token.thread) {
          const entry = found.get(token.thread);
          if (entry) entry.pieces += 1;
          else found.set(token.thread, { start: at, end: at, pieces: 1 });
        }
      }
    }
    at += tokenLength(token);
  }
  return found;
}

/**
 * Wraps characters `start` to `end` of a field's plain text in a comment
 * span. Each run of text inside the range gets its own piece, so the
 * markup stays well nested whatever formatting the range crosses.
 */
export function wrapRange(html: string, start: number, end: number, id: string): string {
  if (end <= start) return html;
  const open = `<span class="cmt" data-c="${id}">`;
  let at = 0;
  let out = "";
  for (const token of tokenize(html)) {
    if (token.kind === "tag") {
      out += token.raw;
      at += tokenLength(token);
      continue;
    }
    const from = unitsBefore(token.units, start - at);
    const to = unitsBefore(token.units, end - at);
    if (from >= to) out += token.raw;
    else {
      out +=
        token.units.slice(0, from).join("") +
        open +
        token.units.slice(from, to).join("") +
        "</span>" +
        token.units.slice(to).join("");
    }
    at += token.length;
  }
  return out;
}

/**
 * Rewrites a field's comment spans: `keep(id)` false unwraps a thread's
 * spans (the words stay), and a piece that closes right where another
 * piece of the same thread opens is merged into it.
 */
function rewriteSpans(html: string, keep: (id: string) => boolean): string {
  const tokens = tokenize(html);
  const out: string[] = [];
  const stack: { id: string | null; dropped: boolean }[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]!;
    if (token.kind === "tag" && token.name === "span") {
      if (!token.closing) {
        const dropped = !!token.thread && !keep(token.thread);
        stack.push({ id: token.thread, dropped });
        if (!dropped) out.push(token.raw);
        continue;
      }
      const top = stack.pop();
      if (top?.dropped) continue;
      // `</span><span data-c="same">`: one piece, not two.
      const next = tokens[i + 1];
      if (top?.id && next?.kind === "tag" && !next.closing && next.thread === top.id) {
        stack.push(top);
        i += 1;
        continue;
      }
      out.push(token.raw);
      continue;
    }
    out.push(token.raw);
  }
  return out.join("");
}

/** A field with one thread's spans taken off. */
export function unwrapThread(html: string, id: string): string {
  return rewriteSpans(html, (thread) => thread !== id);
}

/** A fragment with every comment span taken off: a paste must not copy someone's thread. */
export function stripCommentSpans(html: string): string {
  return html.includes("cmt") ? rewriteSpans(html, () => false) : html;
}

/** Puts `markup` right after the last piece of a thread's span. */
function afterSpan(html: string, id: string, markup: string): string {
  const tokens = tokenize(html);
  const stack: (string | null)[] = [];
  let last = -1;
  tokens.forEach((token, index) => {
    if (token.kind !== "tag" || token.name !== "span") return;
    if (!token.closing) stack.push(token.thread);
    else if (stack.pop() === id) last = index;
  });
  if (last === -1) return html;
  return tokens.map((token, index) => (index === last ? token.raw + markup : token.raw)).join("");
}

/* ------------------------------------------------------------------ *
 * Keeping anchors and spans in step
 * ------------------------------------------------------------------ */

export interface SyncOptions {
  /**
   * Also change the text: wrap a lost thread's words again, unwrap stray
   * spans, merge split pieces. Off while a field is being typed in (its
   * DOM is the truth then); on when the page is drawn afresh.
   */
  rewrap?: boolean;
  /** A thread with no comments yet that must survive (the card being written). */
  keep?: string | null;
}

interface Location {
  blockId: string;
  blockIndex: number;
  field: number;
  start: number;
  end: number;
  quote: string;
}

/** Every rich field on the page with its block, in reading order. */
function pageFields(page: DocPage): { block: Block; blockIndex: number; field: number; rich: RichField }[] {
  return page.blocks.flatMap((block, blockIndex) => richFields(block).map((rich, field) => ({ block, blockIndex, field, rich })));
}

/** The occurrence of `quote` in `text` nearest to `near`, or -1. */
function nearest(text: string, quote: string, near: number): number {
  let best = -1;
  for (let at = text.indexOf(quote); at !== -1; at = text.indexOf(quote, at + 1)) {
    if (best === -1 || Math.abs(at - near) < Math.abs(best - near)) best = at;
  }
  return best;
}

/** Sort key: where on the page; an anchor whose block is gone sorts last. */
function positionOf(page: DocPage, thread: CommentThread): [number, number, number] {
  const index = page.blocks.findIndex((block) => block.id === thread.anchor.blockId);
  return [index === -1 ? Number.MAX_SAFE_INTEGER : index, thread.anchor.field, thread.anchor.start];
}

/** Threads in page order (ids break ties, so the order is the same on every machine). */
export function sortThreads(page: DocPage, threads: CommentThread[]): CommentThread[] {
  return [...threads].sort((a, b) => {
    const pa = positionOf(page, a);
    const pb = positionOf(page, b);
    return pa[0] - pb[0] || pa[1] - pb[1] || pa[2] - pb[2] || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  });
}

/** Whether any text on the page carries a comment's span. */
export function hasCommentSpans(page: DocPage): boolean {
  return pageFields(page).some((entry) => entry.rich.get().includes('class="cmt"'));
}

/**
 * Reconciles a page's threads with the spans in its text (see the top
 * of this file). Changes the page in place; returns whether anything
 * changed.
 */
export function syncAnchors(page: DocPage, options: SyncOptions = {}): boolean {
  const before = JSON.stringify(page.threads ?? null);
  let reworded = false;
  const fields = pageFields(page);

  // Threads with nothing said in them are gone, but for the one being written.
  const threads = (page.threads ?? []).filter((thread) => thread.comments.length > 0 || thread.id === options.keep);
  const known = new Set(threads.map((thread) => thread.id));

  // Where each thread's span is: its first field wins.
  const seen = new Map<string, Location>();
  for (const entry of fields) {
    const html = entry.rich.get();
    if (!html.includes("cmt")) continue;
    const text = fieldText(html);
    for (const [id, span] of findSpans(html)) {
      if (seen.has(id)) continue;
      const quote = text.slice(span.start, span.end);
      if (!quote.trim()) continue; // an empty span: its words were deleted
      seen.set(id, { blockId: entry.block.id, blockIndex: entry.blockIndex, field: entry.field, start: span.start, end: span.end, quote });
    }
  }

  if (options.rewrap) {
    // Strays and copies off; split pieces merged.
    for (const entry of fields) {
      const html = entry.rich.get();
      if (!html.includes("cmt")) continue;
      const clean = rewriteSpans(html, (id) => {
        const at = seen.get(id);
        return known.has(id) && !!at && at.blockId === entry.block.id && at.field === entry.field;
      });
      if (clean === html) continue;
      entry.rich.set(clean);
      reworded = true;
    }
  }

  for (const thread of threads) {
    const at = seen.get(thread.id);
    if (at) {
      thread.anchor = { blockId: at.blockId, field: at.field, start: at.start, end: at.end, quote: at.quote };
      delete thread.orphaned;
      continue;
    }
    const found = options.rewrap ? relocate(fields, thread.anchor) : null;
    if (found) {
      found.rich.set(wrapRange(found.rich.get(), found.start, found.start + thread.anchor.quote.length, thread.id));
      reworded = true;
      thread.anchor = { ...thread.anchor, blockId: found.blockId, field: found.field, start: found.start, end: found.start + thread.anchor.quote.length };
      delete thread.orphaned;
    } else thread.orphaned = true;
  }

  const sorted = sortThreads(page, threads);
  if (sorted.length) page.threads = sorted;
  else delete page.threads;
  return reworded || JSON.stringify(page.threads ?? null) !== before;
}

/** Finds a lost anchor's words: its own block first (nearest the old place), then the page. */
function relocate(
  fields: ReturnType<typeof pageFields>,
  anchor: CommentAnchor,
): { rich: RichField; blockId: string; field: number; start: number } | null {
  const quote = anchor.quote;
  if (!quote.trim()) return null;
  const own = fields.filter((entry) => entry.block.id === anchor.blockId);
  // In its own block: the same field first, then the others.
  const ordered = [...own.filter((entry) => entry.field === anchor.field), ...own.filter((entry) => entry.field !== anchor.field)];
  for (const entry of [...ordered, ...fields.filter((entry) => entry.block.id !== anchor.blockId)]) {
    const text = fieldText(entry.rich.get());
    const start = entry.block.id === anchor.blockId && entry.field === anchor.field ? nearest(text, quote, anchor.start) : text.indexOf(quote);
    if (start !== -1) return { rich: entry.rich, blockId: entry.block.id, field: entry.field, start };
  }
  return null;
}

/** Takes a thread off the page: its spans unwrapped, the thread dropped. */
export function removeThread(page: DocPage, id: string): void {
  for (const entry of pageFields(page)) {
    const html = entry.rich.get();
    if (html.includes(id)) entry.rich.set(unwrapThread(html, id));
  }
  const rest = (page.threads ?? []).filter((thread) => thread.id !== id);
  if (rest.length) page.threads = rest;
  else delete page.threads;
}

/* ------------------------------------------------------------------ *
 * Thread operations (pure: they return new values)
 * ------------------------------------------------------------------ */

/** A new thread on an anchor, with its first comment (or none yet, while it is being written). */
export function newThread(id: string, anchor: CommentAnchor, first?: ThreadComment): CommentThread {
  return { id, anchor: { ...anchor }, comments: first ? [first] : [] };
}

export function newComment(id: string, author: string, text: string, at: string): ThreadComment {
  return { id, author, at, text };
}

/** The list with a thread added (replacing one with the same id). */
export function addThread(threads: CommentThread[], thread: CommentThread): CommentThread[] {
  return [...threads.filter((entry) => entry.id !== thread.id), thread];
}

export function replyTo(thread: CommentThread, comment: ThreadComment): CommentThread {
  return { ...thread, comments: [...thread.comments, comment] };
}

export function editComment(thread: CommentThread, commentId: string, text: string, at: string): CommentThread {
  return {
    ...thread,
    comments: thread.comments.map((comment) => (comment.id === commentId ? { ...comment, text, edited: at } : comment)),
  };
}

/** The thread without one comment; null when that was the last one (the thread goes too). */
export function deleteComment(thread: CommentThread, commentId: string): CommentThread | null {
  const comments = thread.comments.filter((comment) => comment.id !== commentId);
  return comments.length ? { ...thread, comments } : null;
}

export function deleteThread(threads: CommentThread[], id: string): CommentThread[] {
  return threads.filter((thread) => thread.id !== id);
}

export function resolveThread(thread: CommentThread, by: string, at: string): CommentThread {
  return { ...thread, resolved: { by, at } };
}

export function reopenThread(thread: CommentThread): CommentThread {
  const { resolved: _resolved, ...open } = thread;
  return open;
}

/** Replaces one thread of a page by what `change` makes of it (null removes it). */
export function updateThread(page: DocPage, id: string, change: (thread: CommentThread) => CommentThread | null): void {
  const thread = page.threads?.find((entry) => entry.id === id);
  if (!thread) return;
  const next = change(thread);
  if (!next) {
    removeThread(page, id);
    return;
  }
  page.threads = page.threads!.map((entry) => (entry.id === id ? next : entry));
}

/** Open threads, then resolved: how many of each a page has. */
export function threadCounts(page: DocPage): { open: number; resolved: number } {
  const threads = page.threads ?? [];
  const resolved = threads.filter((thread) => thread.resolved && thread.comments.length).length;
  return { open: threads.filter((thread) => !thread.resolved && thread.comments.length).length, resolved };
}

/**
 * Where a thread is, as a TextRange of its block in the ItemRef sense
 * (itemref.ts: `field` indexes `blockTexts`, offsets into that unit), so
 * Reveal can mark it. Null when its words are not in the block.
 */
export function threadRange(page: DocPage, thread: CommentThread): { blockId: string; range: { field: string; start: number; end: number } } | null {
  const block = page.blocks.find((entry) => entry.id === thread.anchor.blockId);
  const quote = thread.anchor.quote.replace(/\s+/g, " ").trim();
  if (!block || !quote) return null;
  const units = blockTexts(block);
  for (let field = 0; field < units.length; field += 1) {
    const start = units[field]!.indexOf(quote);
    if (start !== -1) return { blockId: block.id, range: { field: String(field), start, end: start + quote.length } };
  }
  return null;
}

/** Normalises threads read from a file: anything malformed is dropped. */
export function normalizeThreads(raw: unknown): CommentThread[] {
  if (!Array.isArray(raw)) return [];
  const str = (value: unknown) => (typeof value === "string" ? value : "");
  const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0);
  const out: CommentThread[] = [];
  const ids = new Set<string>();
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const thread = entry as Record<string, unknown>;
    const id = str(thread.id);
    if (!/^[A-Za-z0-9_-]{1,48}$/.test(id) || ids.has(id)) continue;
    const anchor = (thread.anchor ?? {}) as Record<string, unknown>;
    const comments = (Array.isArray(thread.comments) ? thread.comments : [])
      .filter((comment): comment is Record<string, unknown> => !!comment && typeof comment === "object")
      .map((comment) => ({
        id: str(comment.id) || `c${Math.random().toString(36).slice(2, 10)}`,
        author: str(comment.author) || "Someone",
        at: str(comment.at),
        text: str(comment.text),
        ...(str(comment.edited) ? { edited: str(comment.edited) } : {}),
      }));
    if (!comments.length) continue;
    const resolved = thread.resolved as Record<string, unknown> | undefined;
    ids.add(id);
    out.push({
      id,
      anchor: { blockId: str(anchor.blockId), field: num(anchor.field), start: num(anchor.start), end: num(anchor.end), quote: str(anchor.quote) },
      comments,
      ...(resolved && typeof resolved === "object" ? { resolved: { by: str(resolved.by), at: str(resolved.at) } } : {}),
      ...(thread.orphaned === true ? { orphaned: true } : {}),
    });
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * The margin's layout
 * ------------------------------------------------------------------ */

/**
 * Where each card goes in the margin: as near its anchor as it can, none
 * overlapping, `gap` apart. `anchorsY[i]` and `heights[i]` are card i's;
 * the answer is each card's top, in the same order. With `focus`, that
 * card sits exactly at its anchor and the others make room above and
 * below it (as Word does for the comment being read); without, cards
 * only ever move down.
 */
export function stackCards(anchorsY: number[], heights: number[], gap: number, focus: number | null = null): number[] {
  const order = anchorsY.map((_, index) => index).sort((a, b) => anchorsY[a]! - anchorsY[b]! || a - b);
  const tops = new Array<number>(anchorsY.length).fill(0);
  const down = (from: number, floor: number) => {
    let next = floor;
    for (let k = from; k < order.length; k += 1) {
      const i = order[k]!;
      tops[i] = Math.max(anchorsY[i]!, next);
      next = tops[i]! + heights[i]! + gap;
    }
  };
  const at = focus === null ? -1 : order.indexOf(focus);
  if (at === -1) {
    down(0, 0);
    return tops;
  }
  // The focused card at its anchor; those after it pushed down.
  down(at, Math.max(0, anchorsY[focus!]!));
  // Those before it pushed up, as far as the top allows.
  let ceiling = tops[focus!]!;
  for (let k = at - 1; k >= 0; k -= 1) {
    const i = order[k]!;
    tops[i] = Math.min(anchorsY[i]!, ceiling - gap - heights[i]!);
    ceiling = tops[i]!;
  }
  // Out of room at the top: lay everything down from 0 again.
  if (at > 0 && tops[order[0]!]! < 0) down(0, 0);
  return tops;
}

/* ------------------------------------------------------------------ *
 * Showing a comment
 * ------------------------------------------------------------------ */

/** "BM" for "Bogdan Marin"; one letter for one word. */
export function initials(name: string): string {
  const words = name.trim().split(/[\s._-]+/).filter(Boolean);
  if (!words.length) return "?";
  const letters = words.length === 1 ? [...words[0]!].slice(0, 1) : [[...words[0]!][0], [...words.at(-1)!][0]];
  return letters.join("").toUpperCase();
}

/** "just now", "5 min ago", "3 h ago", "yesterday", "4 days ago", else the date. */
export function relativeTime(iso: string, now: Date = new Date()): string {
  const then = new Date(iso);
  if (Number.isNaN(then.getTime())) return "";
  const seconds = (now.getTime() - then.getTime()) / 1000;
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} h ago`;
  const days = Math.floor(seconds / 86400);
  if (days === 1) return "yesterday";
  if (days < 7) return `${days} days ago`;
  return iso.slice(0, 10);
}

/** A comment's text as markup: escaped, then **bold**, *italic*, `code` and line breaks. */
export function commentHtml(text: string): string {
  return escapeHtml(text)
    .replace(/`([^`\n]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>")
    .replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<i>$2</i>")
    .replace(/\r?\n/g, "<br>");
}

/** A short local date and time for exports: "2026-12-16 14:05". */
function stamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/* ------------------------------------------------------------------ *
 * Markdown
 * ------------------------------------------------------------------ */

/** Text that must not end an HTML comment early. */
function commentSafe(text: string): string {
  return text.replace(/--/g, "‐‐");
}

/**
 * A page's threads for a Markdown export: one HTML comment at the end of
 * the page, so the file reads clean in any Markdown viewer and the
 * review stays in the source.
 *
 *     <!-- comments
 *     1. "the quoted words" (resolved by Ana)
 *        - Bogdan, 2026-12-16 14:05: the comment
 *        - Ana, 2026-12-16 15:10: a reply
 *     -->
 */
export function threadsMarkdown(page: DocPage): string {
  const threads = (page.threads ?? []).filter((thread) => thread.comments.length);
  if (!threads.length) return "";
  const lines = ["<!-- comments"];
  threads.forEach((thread, index) => {
    const state = thread.resolved ? (thread.resolved.by ? ` (resolved by ${thread.resolved.by})` : " (resolved)") : thread.orphaned ? " (text removed)" : "";
    lines.push(commentSafe(`${index + 1}. "${thread.anchor.quote.replace(/\s+/g, " ").trim()}"${state}`));
    for (const comment of thread.comments) {
      lines.push(commentSafe(`   - ${comment.author}, ${stamp(comment.at)}: ${comment.text.replace(/\r?\n/g, " ")}`));
    }
  });
  lines.push("-->");
  return lines.join("\n");
}

/** The `<!-- comments … -->` block `threadsMarkdown` writes, found in a Markdown file. */
export const THREADS_MARKDOWN = /(?:^|\n)<!-- comments\n([\s\S]*?)\n-->[ \t]*(?=\n|$)/;

/**
 * Reads back what `threadsMarkdown` wrote, so a page exported to Markdown
 * and imported again keeps its review: each thread anchored by its quote
 * alone (`syncAnchors` with `rewrap` finds the words). `makeId` gives the
 * threads' and comments' ids.
 */
export function parseThreadsMarkdown(body: string, makeId: (prefix: string) => string): CommentThread[] {
  const threads: CommentThread[] = [];
  for (const line of body.split("\n")) {
    const head = /^\d+\. "(.*)"(?: \((?:resolved by (.*)|(resolved)|text removed)\))?\s*$/.exec(line);
    if (head) {
      threads.push({
        id: makeId("cm"),
        anchor: { blockId: "", field: 0, start: 0, end: 0, quote: head[1]! },
        comments: [],
        ...(head[2] !== undefined || head[3] ? { resolved: { by: head[2] ?? "", at: "" } } : {}),
      });
      continue;
    }
    const said = /^\s+- (.+?), (\d{4}-\d\d-\d\d \d\d:\d\d): (.*)$/.exec(line);
    const thread = threads.at(-1);
    if (said && thread) {
      const at = new Date(said[2]!.replace(" ", "T"));
      thread.comments.push({ id: makeId("c"), author: said[1]!, at: Number.isNaN(at.getTime()) ? "" : at.toISOString(), text: said[3]! });
    }
  }
  for (const thread of threads) if (thread.resolved) thread.resolved.at = thread.comments.at(-1)?.at ?? "";
  return threads.filter((thread) => thread.comments.length);
}

/** Every page's comments as a readable review summary (the palette's "Export comments as Markdown"). */
export function reviewMarkdown(doc: NoterDoc, pages: DocPage[] = doc.pages): string {
  const parts = [`# Comments: ${doc.title || "Note"}`];
  for (const page of pages) {
    const threads = (page.threads ?? []).filter((thread) => thread.comments.length);
    if (!threads.length) continue;
    parts.push(`## ${page.title || "Untitled page"}`);
    threads.forEach((thread, index) => {
      const state = thread.resolved ? (thread.resolved.by ? ` *(resolved by ${thread.resolved.by}, ${stamp(thread.resolved.at)})*` : " *(resolved)*") : thread.orphaned ? " *(text removed)*" : "";
      const lines = [`${index + 1}. > ${thread.anchor.quote.replace(/\s+/g, " ").trim()}${state}`, ""];
      for (const comment of thread.comments) {
        lines.push(`   - **${comment.author}** (${stamp(comment.at)}): ${comment.text.replace(/\r?\n/g, "\n     ")}`);
      }
      parts.push(lines.join("\n"));
    });
  }
  return parts.length > 1 ? `${parts.join("\n\n")}\n` : `${parts[0]}\n\nNo comments.\n`;
}

/* ------------------------------------------------------------------ *
 * Print
 * ------------------------------------------------------------------ */

/**
 * The document dressed for printing with its comments: each open
 * thread's words marked and followed by a superscript number, and per
 * page the numbered notes to set at its foot. Resolved threads are left
 * out. Returns a copy; the note itself is untouched.
 */
export function printedComments(doc: NoterDoc): { doc: NoterDoc; notes: Map<string, string> } {
  const copy = JSON.parse(JSON.stringify(doc)) as NoterDoc;
  const notes = new Map<string, string>();
  let number = 0;
  for (const page of copy.pages) {
    const threads = (page.threads ?? []).filter((thread) => !thread.resolved && thread.comments.length);
    if (!threads.length) continue;
    const items: string[] = [];
    for (const thread of threads) {
      number += 1;
      // A plain <sup>: the printed markup is sanitised, which keeps no class on it.
      const ref = `<sup>${number}</sup>`;
      if (!thread.orphaned) {
        for (const entry of pageFields(page)) {
          const html = entry.rich.get();
          if (html.includes(`data-c="${thread.id}"`)) {
            entry.rich.set(afterSpan(html, thread.id, ref));
            break;
          }
        }
      }
      const said = thread.comments
        .map((comment) => `<span class="cmt-note__by">${escapeHtml(comment.author)}:</span> ${commentHtml(comment.text)}`)
        .join(`<br>`);
      items.push(`<li value="${number}"><span class="cmt-note__quote">“${escapeHtml(thread.anchor.quote.replace(/\s+/g, " ").trim())}”</span> ${said}</li>`);
    }
    notes.set(page.id, `<aside class="noter-comments"><ol>${items.join("")}</ol></aside>`);
  }
  return { doc: copy, notes };
}

/** The print stylesheet's part for comments, used only when printing with them. */
export const PRINTED_COMMENTS_CSS = [
  `.noter-doc span.cmt { background: #fff3bf; box-decoration-break: clone; -webkit-box-decoration-break: clone; }`,
  `.noter-doc span.cmt + sup { color: #b45309; font-weight: 600; font-size: 0.7em; margin-left: 1px; }`,
  `.noter-comments { margin-top: 18px; padding-top: 8px; border-top: 1px solid #e2e8f0; font-size: 8.5pt; color: #475569; break-inside: avoid; }`,
  `.noter-comments ol { margin: 0; padding-left: 20px; }`,
  `.noter-comments li { margin: 0 0 4px; }`,
  `.noter-comments li::marker { color: #b45309; font-weight: 600; }`,
  `.cmt-note__quote { font-style: italic; color: #64748b; }`,
  `.cmt-note__by { font-weight: 600; color: #334155; }`,
].join("\n");
