/**
 * One open note: the document, its history, whether it is saved, and
 * telling everyone when it changes.
 *
 * Every function here names its note. state.ts adds "the note in front"
 * on top (`begin`, `edit`, `undo`, `file.save`), for the many callers
 * that mean that one; whatever changes another note, or finishes later
 * (a save, a canvas's late message), uses these.
 *
 * What holds, whoever changes a note:
 * - every change bumps `revision`, sets `dirty` and is heard by every
 *   `onNoteChange` listener: edits, typing, undo, redo and Discard;
 * - `dirty` is false exactly when the note reads as `original`, what was
 *   last written or opened, as far as the last undo or save looked;
 * - a save ends on the note it began with (`saveNote`): what was sent is
 *   what counts as saved, so words typed meanwhile stay unsaved, and a
 *   note's saves are written one after the other.
 */
import { newId } from "../shared/diagram";
import { findBlock, findDiagram } from "../shared/document";
import { snapshot, thaw } from "../shared/snapshot";
import type { JsonValue as FileJson, NodeShape, NoterDoc, SaveFormat } from "../shared/types";
import { inTurn } from "./inturn";

export type Tool = "select" | "node" | "entity" | "rack" | "text" | "zone" | "link" | "pan";

/** Everything the diagram studio needs that is not part of the document. */
export interface DiagramUI {
  /** Which diagram block is open in the studio, or null when it is shut. */
  blockId: string | null;
  selection: Set<string>;
  tool: Tool;
  shape: NodeShape;
  icon: string | null;
  iconSet: string;
  /** Which group inside the set is on show, or "all". */
  iconGroup: string;
  iconQuery: string;
  /**
   * The cable armed on the rail, or null for a plain line. A cable id,
   * `auto` for Packet Tracer's automatic choice, or `serial_dce` /
   * `serial_dte` for a serial link clocked from the first or the second
   * end.
   */
  cable: string | null;
  zoom: number;
  editing: string | null;
}

/**
 * What the app knows about one open note, on top of the note itself.
 *
 * Everything here is per-note rather than per-window: the file it came
 * from, whether it needs saving, where the caret is, what the studio is
 * doing, and its own undo stack. Switching tabs is then a matter of
 * pointing `state` at a different one of these, and nothing else in the
 * app has to know that more than one is open.
 */
export interface Session {
  id: string;
  doc: NoterDoc;
  path: string | null;
  /** What a save writes: the note, or its plan as MS Project XML. */
  format: SaveFormat;
  dirty: boolean;
  /** The note as last saved or opened, as JSON: what Discard changes goes back to. */
  original: string;
  pageId: string;
  blockId: string | null;
  dia: DiagramUI;
  past: NoterDoc[];
  future: NoterDoc[];
  /** Pages folded shut in the sidebar's tree. View state: not saved, not undone. */
  collapsed: Set<string>;
  /**
   * Bumped by every change to the document. Whatever is derived from it
   * and costly to redo — the search index, the draft on disk — compares
   * revisions rather than documents.
   */
  revision: number;
  /** Names this note's draft in ~/Noter/drafts (see `drafts.ts`). */
  draftKey: string;
  /** What the file it was opened from was like (a CSV's delimiter), for its file type's save back (filetypes.ts). */
  fileMeta: Record<string, FileJson>;
  /** What its file held when it was last read or written (a stamp, native/src/rpc/filewrite.rs); null when not known. */
  seen: string | null;
  /** What its file was found to hold since, when the person has been told (filechange.ts): each change is told once. */
  told: string | null;
  /** The format whose save back to the file was agreed to (asked once, filetypes.ts `saveBackNote`). */
  saveBackAgreed?: SaveFormat;
}

let sessionCount = 0;

export function newSession(doc: NoterDoc, path: string | null, format: SaveFormat = "noter"): Session {
  sessionCount += 1;
  return {
    id: `s${sessionCount}${Math.random().toString(36).slice(2, 6)}`,
    doc,
    path,
    format,
    fileMeta: {},
    seen: null,
    told: null,
    dirty: false,
    original: JSON.stringify(doc),
    pageId: doc.pages[0]!.id,
    blockId: null,
    dia: {
      blockId: null,
      selection: new Set(),
      tool: "select",
      shape: "round",
      icon: null,
      iconSet: "cisco",
      iconGroup: "all",
      iconQuery: "",
      cable: null,
      zoom: 1,
      editing: null,
    },
    past: [],
    future: [],
    collapsed: new Set(),
    revision: 0,
    draftKey: newId("draft"),
  };
}

/* ------------------------------------------------------------------ *
 * Telling everyone
 * ------------------------------------------------------------------ */

const changeListeners = new Set<(note: Session) => void>();

/** Listens to every change to any note (typing included, which repaints nothing). Returns the way to stop. */
export function onNoteChange(listener: (note: Session) => void): () => void {
  changeListeners.add(listener);
  return () => void changeListeners.delete(listener);
}

const savedListeners = new Set<(note: Session) => void>();

/** Listens to every note written to its file. Returns the way to stop. */
export function onNoteSaved(listener: (note: Session) => void): () => void {
  savedListeners.add(listener);
  return () => void savedListeners.delete(listener);
}

function changed(note: Session, dirty: boolean): void {
  note.revision += 1;
  note.dirty = dirty;
  for (const listener of [...changeListeners]) listener(note);
}

/* ------------------------------------------------------------------ *
 * History
 *
 * Whole-document snapshots, diagrams included: an undo always restores
 * exactly what was on screen. Each snapshot shares with the one before
 * it every page, block and string that did not change
 * (shared/snapshot.ts), so a step of a 20 MB note costs what changed,
 * not 20 MB; the snapshots are never changed, and an undo or redo puts
 * back a copy of one (`thaw`).
 * ------------------------------------------------------------------ */

const LIMIT = 120;

/** Records the state to come back to. Call once before a change; returns the step, the newest in `past` until another is taken. */
export function beginStep(note: Session): NoterDoc {
  const step = snapshot(note.doc, note.past.at(-1));
  note.past.push(step);
  if (note.past.length > LIMIT) note.past.shift();
  note.future.length = 0;
  return step;
}

/** A change already made to the note's document. */
export function noteChanged(note: Session): void {
  changed(note, true);
}

/** One self-contained change to a note, in front or not: one step of its own undo. Repainting is the caller's. */
export function changeNote(note: Session, mutate: (doc: NoterDoc) => void): void {
  beginStep(note);
  mutate(note.doc);
  noteChanged(note);
}

function restore(note: Session, doc: NoterDoc): void {
  const had = new Set(note.doc.pages.map((page) => page.id));
  note.doc = doc;
  // A page brought back (a delete undone, a new page redone) comes to the
  // front, shown and marked in the explorer: that is what the step was about.
  const back = doc.pages.find((page) => !had.has(page.id));
  if (back) {
    note.pageId = back.id;
    note.blockId = null;
  } else if (!doc.pages.some((page) => page.id === note.pageId)) {
    note.pageId = doc.pages[0]!.id;
  }
  if (note.dia.blockId && !findBlock(doc, note.dia.blockId)) note.dia.blockId = null;
  const diagram = findDiagram(doc, note.dia.blockId);
  if (diagram) {
    const ids = new Set(diagram.elements.map((element) => element.id));
    for (const id of [...note.dia.selection]) if (!ids.has(id)) note.dia.selection.delete(id);
  }
  // Back where it was saved is not a change.
  changed(note, JSON.stringify(doc) !== note.original);
}

/** Takes the note's last step back. False when there is none. */
export function undoNote(note: Session): boolean {
  const previous = note.past.pop();
  if (!previous) return false;
  note.future.push(snapshot(note.doc, previous));
  restore(note, thaw(previous));
  return true;
}

export function redoNote(note: Session): boolean {
  const next = note.future.pop();
  if (!next) return false;
  note.past.push(snapshot(note.doc, next));
  restore(note, thaw(next));
  return true;
}

/** Back to the note as last saved or opened, as a step undo takes back. */
export function revertNote(note: Session): void {
  beginStep(note);
  restore(note, JSON.parse(note.original) as NoterDoc);
}

/* ------------------------------------------------------------------ *
 * Opened and saved
 * ------------------------------------------------------------------ */

/** The note is now this document, just read from its file (which held `seen`): saved, and with no history. */
export function loadNote(note: Session, doc: NoterDoc, seen: string | null = null): void {
  note.seen = seen;
  note.told = null;
  note.doc = doc;
  note.original = JSON.stringify(doc);
  note.dirty = false;
  note.past.length = 0;
  note.future.length = 0;
  note.revision += 1;
  if (!doc.pages.some((page) => page.id === note.pageId)) {
    note.pageId = doc.pages[0]!.id;
    note.blockId = null;
  }
}

/**
 * The note's file was written by another program and reads as `doc` now:
 * the note shows that, saved, as one step undo takes back. Null when it
 * reads the same as before (only the way it is written changed).
 */
export function takeNewVersion(note: Session, doc: NoterDoc, seen: string | null): NoterDoc | null {
  note.seen = seen;
  note.told = null;
  const original = JSON.stringify(doc);
  if (original === note.original) return null;
  const step = beginStep(note);
  note.original = original;
  restore(note, doc);
  return step;
}

/** Unsaved work brought back: compared with `original` (the file as it is on disk), when that is known. */
export function restoreUnsaved(note: Session, original: string | null): void {
  if (original === null) matchesNoFile(note);
  else {
    note.original = original;
    note.dirty = JSON.stringify(note.doc) !== original;
  }
  note.revision += 1;
}

/**
 * The note's file moved to `path`, or (null) went to the Trash: then the
 * note has no file, and is unsaved until it is saved again. Its listeners
 * hear of it (a draft names the file).
 */
export function noteMoved(note: Session, path: string | null): void {
  note.path = path;
  if (path === null) {
    note.seen = null;
    matchesNoFile(note);
  }
  changed(note, note.dirty);
}

/**
 * No file holds this note: it is unsaved, and undoing or discarding every
 * change does not make it saved. `original` is still what Discard goes
 * back to; the space keeps it equal to no document's JSON.
 */
function matchesNoFile(note: Session): void {
  if (!note.original.endsWith(" ")) note.original += " ";
  note.dirty = true;
}

/** Reads the note's blocks again in place (a plugin's reader that came late): no more unsaved than it was. */
export function rereadNote(note: Session, reread: (doc: NoterDoc) => void): void {
  reread(note.doc);
  const original = JSON.parse(note.original) as NoterDoc;
  reread(original);
  note.original = JSON.stringify(original) + (note.original.endsWith(" ") ? " " : "");
}

/** How many saves of a note are under way or waiting for their turn. */
const saving = new WeakMap<Session, number>();

/** Whether the note is being written right now: its file is then no news. */
export function isSaving(note: Session): boolean {
  return saving.has(note);
}

/** Counts what is asked for and what begins, in one order. */
let moments = 0;

/** The last save that counted, for each note. */
const landedLast = new WeakMap<Session, { asked: number; begun: number }>();

/**
 * Whether a save that landed counts, when another did first (one that
 * hangs is not waited for by Save as). For the file the note is in, the
 * one begun last has the newest words; to take the note to another file,
 * the one asked for last is what the person wants.
 */
function counts(note: Session, path: string | null, { asked, begun }: { asked: number; begun: number }): boolean {
  const last = landedLast.get(note);
  return !last || (path === note.path ? begun > last.begun : asked > last.asked);
}

/** Where a save landed, and as what: all of it holds for the note from then on, or none. */
export interface Landing {
  path: string | null;
  stamp?: string;
  format: SaveFormat;
  /** The person chose this format, so saving back to it is not asked about. */
  agreed?: boolean;
}

/**
 * Writes a note: `write` sends the note as it is when its turn comes (a
 * note's saves go one after the other, and never while its file is being
 * moved: inturn.ts) and answers with where it landed, or null when nothing
 * was written. Whatever happens meanwhile (another tab in front, more
 * typing) the note marked saved is this one, as sent. What a save changes
 * in the note (its file, format, agreement, stamp) is set here only: a
 * `write` that set it would do so for a save that no longer counts. `patience`: how long
 * a save under a new name waits for one that does not end.
 */
export async function saveNote<T extends Landing>(note: Session, write: () => Promise<T | null>, patience?: number): Promise<T | null> {
  const asked = (moments += 1);
  saving.set(note, (saving.get(note) ?? 0) + 1);
  try {
    return await inTurn(
      note,
      async () => {
        const moment = { asked, begun: (moments += 1) };
        const sent = JSON.stringify(note.doc);
        const revision = note.revision;
        const landed = await write();
        if (!landed || !counts(note, landed.path, moment)) return landed;
        landedLast.set(note, moment);
        note.path = landed.path;
        note.format = landed.format;
        if (landed.agreed) note.saveBackAgreed = landed.format;
        note.seen = landed.stamp ?? null;
        note.told = null;
        note.original = sent;
        note.dirty = note.revision !== revision && JSON.stringify(note.doc) !== sent;
        for (const listener of [...savedListeners]) listener(note);
        return landed;
      },
      patience,
    );
  } finally {
    const left = saving.get(note)! - 1;
    if (left) saving.set(note, left);
    else saving.delete(note);
  }
}
