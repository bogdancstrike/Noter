/**
 * ItemRef: one way to point at anything in Noter (docs/PLATFORM.md, service 1).
 *
 * Every surface (the Pages tree, the Files tree, the graph, search
 * results, backlinks, boards, the palette) names the things it shows
 * with an ItemRef, so the shared services (the Selection, the Actions,
 * Reveal) can take a pick from any of them without knowing which one
 * made it.
 *
 * The contract
 * ------------
 * - A **NoteKey** names a note. `noteId` is the view's session id while
 *   the note is open in a tab (`Session.id` in mainview/state.ts), and ""
 *   for a note that is only on disk. `path` is its file, or null for a
 *   note that has never been saved. At least one of the two is set.
 * - Two refs to the same note match when their noteIds match (both set)
 *   or their paths match (both set): a file picked in the Files tree is
 *   the same note once it is open in a tab. `sameRef` applies this rule;
 *   `refKey` is a string for Maps and Sets that is stable for as long as
 *   a note stays open or closed (prefer `sameRef` across the two).
 * - A **TextRange** is a span of plain text inside one block: `field` is
 *   the index (as a string) of the block's text unit in reading order,
 *   as `blockTexts` in search.ts cuts it, and `start`/`end` are offsets
 *   into that unit's plain text. A range is a detail of where, not part
 *   of what: `sameRef` and `refKey` ignore it.
 * - A block ref's **item** names one entry inside the block: a card of a
 *   board, a task of a plan (shared/blockitems.ts). Unlike a range it is
 *   part of what: two cards of one board are two things.
 * - Refs are plain data and serialise with `refToString`, which
 *   `parseRef` reads back exactly (round-trip safe), so they travel
 *   through drag and drop, the RPC, sessions and links.
 *
 * DOM-free: imported by both sides and by the tests.
 */

export type NoteKey = { path: string | null; noteId: string };
export type TextRange = { field?: string; start: number; end: number };
export type ItemRef =
  | { kind: "folder"; path: string }
  | { kind: "note"; note: NoteKey }
  | { kind: "page"; note: NoteKey; pageId: string }
  | { kind: "block"; note: NoteKey; pageId: string; blockId: string; range?: TextRange; item?: string }
  | { kind: "heading"; note: NoteKey; pageId: string; blockId: string }
  | { kind: "tag"; name: string };

export type ItemKind = ItemRef["kind"];

/** The refs that live inside a note (everything but folders and tags). */
export type NoteItemRef = Extract<ItemRef, { note: NoteKey }>;

const KINDS: readonly ItemKind[] = ["folder", "note", "page", "block", "heading", "tag"];
const PREFIX = "noter-ref:";
/** Stands for a null (or absent) part; `encodePart` never produces a bare "*". */
const NONE = "*";

/* ------------------------------------------------------------------ *
 * Identity
 * ------------------------------------------------------------------ */

/** Paths compare with forward slashes, so a Windows path and its URL form match. */
function normPath(path: string): string {
  return path.replace(/\\/g, "/");
}

/** Whether two NoteKeys name the same note (see the contract above). */
export function sameNote(a: NoteKey, b: NoteKey): boolean {
  if (a.noteId && b.noteId && a.noteId === b.noteId) return true;
  return !!a.path && !!b.path && normPath(a.path) === normPath(b.path);
}

/** Whether a ref points into a note (and so carries `note`). */
export function hasNote(ref: ItemRef): ref is NoteItemRef {
  return ref.kind === "note" || ref.kind === "page" || ref.kind === "block" || ref.kind === "heading";
}

/** A card or a task: a block ref naming one item inside its block. */
export type ItemBlockRef = Extract<ItemRef, { kind: "block" }> & { item: string };

/** Whether a ref is a card or a task (a block ref with an item). */
export function isItemRef(ref: ItemRef): ref is ItemBlockRef {
  return ref.kind === "block" && !!ref.item;
}

/** Whether two refs point at the same thing. A block's text range is ignored. */
export function sameRef(a: ItemRef, b: ItemRef): boolean {
  if (a.kind !== b.kind) return false;
  switch (a.kind) {
    case "folder":
      return normPath(a.path) === normPath((b as typeof a).path);
    case "tag":
      return a.name.toLowerCase() === (b as typeof a).name.toLowerCase();
    case "note":
      return sameNote(a.note, (b as typeof a).note);
    case "page":
      return a.pageId === (b as typeof a).pageId && sameNote(a.note, (b as typeof a).note);
    case "block":
      return (
        a.blockId === (b as typeof a).blockId &&
        (a.item ?? "") === ((b as typeof a).item ?? "") &&
        a.pageId === (b as typeof a).pageId &&
        sameNote(a.note, (b as typeof a).note)
      );
    case "heading":
      return a.blockId === (b as typeof a).blockId && a.pageId === (b as typeof a).pageId && sameNote(a.note, (b as typeof a).note);
  }
}

function noteKeyString(note: NoteKey): string {
  return note.noteId ? `id:${note.noteId}` : `path:${normPath(note.path ?? "")}`;
}

/**
 * A string naming what a ref points at, for Maps and Sets. Notes are
 * keyed by session id while open and by path otherwise; use `sameRef`
 * to match a picked file against the same note open in a tab.
 */
export function refKey(ref: ItemRef): string {
  switch (ref.kind) {
    case "folder":
      return `folder|${normPath(ref.path)}`;
    case "tag":
      return `tag|${ref.name.toLowerCase()}`;
    case "note":
      return `note|${noteKeyString(ref.note)}`;
    case "page":
      return `page|${noteKeyString(ref.note)}|${ref.pageId}`;
    case "block":
      return `block|${noteKeyString(ref.note)}|${ref.pageId}|${ref.blockId}${ref.item ? `|${ref.item}` : ""}`;
    case "heading":
      return `heading|${noteKeyString(ref.note)}|${ref.pageId}|${ref.blockId}`;
  }
}

/* ------------------------------------------------------------------ *
 * Serialising
 * ------------------------------------------------------------------ */

function encodePart(value: string | null | undefined): string {
  if (value === null || value === undefined) return NONE;
  // encodeURIComponent leaves "*" alone; escape it so NONE stays unambiguous.
  return encodeURIComponent(value).replace(/\*/g, "%2A");
}

function decodePart(value: string): string | null {
  if (value === NONE) return null;
  return decodeURIComponent(value);
}

/**
 * A ref as one line of text: `noter-ref:<kind>/<part>/<part>…`, each part
 * URI-encoded and `*` for a missing one. A block's range (three parts)
 * and item (one part, last) are optional, so a block has 4, 5, 7 or 8. `parseRef(refToString(r))`
 * gives back `r` exactly.
 */
export function refToString(ref: ItemRef): string {
  const parts: (string | null | undefined)[] = [ref.kind];
  switch (ref.kind) {
    case "folder":
      parts.push(ref.path);
      break;
    case "tag":
      parts.push(ref.name);
      break;
    case "note":
      parts.push(ref.note.path, ref.note.noteId);
      break;
    case "page":
      parts.push(ref.note.path, ref.note.noteId, ref.pageId);
      break;
    case "heading":
      parts.push(ref.note.path, ref.note.noteId, ref.pageId, ref.blockId);
      break;
    case "block":
      parts.push(ref.note.path, ref.note.noteId, ref.pageId, ref.blockId);
      if (ref.range) parts.push(ref.range.field, String(ref.range.start), String(ref.range.end));
      if (ref.item) parts.push(ref.item);
      break;
  }
  return PREFIX + parts.map((part, at) => (at === 0 ? part : encodePart(part))).join("/");
}

function offset(value: string | null): number | null {
  if (value === null || !/^\d+$/.test(value)) return null;
  return Number(value);
}

/** Reads what `refToString` wrote; null for anything else. */
export function parseRef(text: string): ItemRef | null {
  if (typeof text !== "string" || !text.startsWith(PREFIX)) return null;
  const [kind, ...raw] = text.slice(PREFIX.length).split("/");
  if (!KINDS.includes(kind as ItemKind)) return null;
  let parts: (string | null)[];
  try {
    parts = raw.map(decodePart);
  } catch {
    return null;
  }
  const note = (): NoteKey | null => {
    const [path, noteId] = parts;
    if (noteId === null || noteId === undefined || path === undefined) return null;
    if (!noteId && !path) return null;
    return { path: path ?? null, noteId };
  };
  switch (kind as ItemKind) {
    case "folder":
      return parts.length === 1 && parts[0] ? { kind: "folder", path: parts[0] } : null;
    case "tag":
      return parts.length === 1 && parts[0] ? { kind: "tag", name: parts[0] } : null;
    case "note": {
      const key = note();
      return parts.length === 2 && key ? { kind: "note", note: key } : null;
    }
    case "page": {
      const key = note();
      return parts.length === 3 && key && parts[2] ? { kind: "page", note: key, pageId: parts[2] } : null;
    }
    case "heading": {
      const key = note();
      return parts.length === 4 && key && parts[2] && parts[3] ? { kind: "heading", note: key, pageId: parts[2], blockId: parts[3] } : null;
    }
    case "block": {
      const key = note();
      if (!key || parts[2] === null || parts[2] === undefined || !parts[3]) return null;
      // A block's page may be unknown (""): it is looked up from the block.
      const ref: ItemRef = { kind: "block", note: key, pageId: parts[2], blockId: parts[3] };
      if (parts.length === 4) return ref;
      if (parts.length === 5 || parts.length === 8) {
        const item = parts[parts.length - 1];
        if (!item) return null;
        ref.item = item;
      } else if (parts.length !== 7) return null;
      if (parts.length === 5) return ref;
      const start = offset(parts[5] ?? null);
      const end = offset(parts[6] ?? null);
      if (start === null || end === null) return null;
      ref.range = parts[4] === null ? { start, end } : { field: parts[4]!, start, end };
      return ref;
    }
  }
}

/* ------------------------------------------------------------------ *
 * Labels, icons, parents
 * ------------------------------------------------------------------ */

function baseName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

/** A file's name without the extensions Noter adds (`.noter.html`, `.md`). */
export function noteFileName(path: string): string {
  return baseName(path).replace(/\.noter\.(html|json)$/i, "").replace(/\.(md|markdown)$/i, "");
}

/**
 * What to call a ref in a menu, a chip or a toast. `resolve` supplies
 * the live name (a page's title, a heading's text) where it knows one;
 * otherwise the ref's own data is used: a file's name, `#tag`.
 */
export function refLabel(ref: ItemRef, resolve?: (ref: ItemRef) => string | null | undefined): string {
  const known = resolve?.(ref);
  if (known) return known;
  switch (ref.kind) {
    case "folder":
      return baseName(ref.path);
    case "tag":
      return `#${ref.name}`;
    case "note":
      return ref.note.path ? noteFileName(ref.note.path) : "Untitled note";
    case "page":
      return "Untitled page";
    case "heading":
      return "Heading";
    case "block":
      return ref.item ? "Item" : "Block";
  }
}

/** An icon id from shared/icons.ts for a ref. */
export function refIcon(ref: ItemRef): string {
  switch (ref.kind) {
    case "folder":
      return "lucide:folder";
    case "tag":
      return "lucide:hash";
    case "note":
      return /\.(md|markdown)$/i.test(ref.note.path ?? "") ? "lucide:file-code" : "lucide:file-text";
    case "page":
      return "lucide:file";
    case "heading":
      return "lucide:hash";
    case "block":
      return ref.item ? "lucide:square-check" : "lucide:type";
  }
}

/**
 * What a ref sits inside: a block or heading → its page, a page → its
 * note, a note on disk → its folder, a folder → the folder above. Null
 * at the top (a tag, an unsaved note, the file system's root).
 */
export function refParent(ref: ItemRef): ItemRef | null {
  switch (ref.kind) {
    case "block":
    case "heading":
      return ref.pageId ? { kind: "page", note: ref.note, pageId: ref.pageId } : { kind: "note", note: ref.note };
    case "page":
      return { kind: "note", note: ref.note };
    case "note":
    case "folder": {
      const path = ref.kind === "note" ? ref.note.path : ref.path;
      if (!path) return null;
      const parent = path.replace(/[\\/]+$/, "").replace(/[\\/][^\\/]*$/, "");
      return parent && parent !== path ? { kind: "folder", path: parent } : null;
    }
    case "tag":
      return null;
  }
}

/* ------------------------------------------------------------------ *
 * Counting a selection
 * ------------------------------------------------------------------ */

const NOUN: Record<ItemKind, string> = {
  folder: "folder",
  note: "file",
  page: "page",
  block: "block",
  heading: "heading",
  tag: "tag",
};

/**
 * "3 pages", "2 pages, 1 file", "1 folder": what a set of refs is, by
 * kind. Items count as "item" unless `itemNoun` names them ("2 cards").
 */
export function describeRefs(refs: readonly ItemRef[], itemNoun?: (ref: ItemRef) => string | null): string {
  const counts = new Map<string, number>();
  for (const ref of refs) {
    // A card or a task is an "item", not the block it sits in ("card", "task" … when `itemNoun` knows).
    const noun = ref.kind === "block" && ref.item ? (itemNoun?.(ref) ?? "item") : NOUN[ref.kind];
    counts.set(noun, (counts.get(noun) ?? 0) + 1);
  }
  if (!counts.size) return "Nothing";
  return [...counts].map(([noun, count]) => `${count} ${noun}${count === 1 ? "" : "s"}`).join(", ");
}
