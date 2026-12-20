/**
 * What a site (a knowledge base, a published static site) is built from:
 * a selection of pages, notes and vault folders turned into the notes
 * `buildSite` takes. One resolver for both sides: the view (which reads
 * through the RPC and has the open notes) and the Bun process
 * (bun/sitebuild.ts, which reads the files itself and is handed the open
 * notes' live copies), so both build the same site from the same
 * selection.
 *
 * - Pages are grouped by note, each with its subtree, levels re-based.
 * - A note is given whole, once, however often it is named.
 * - A folder gives every note under it (.noter.html and .md), at any
 *   depth, in the listing's order.
 * - `sources` names every note id and path read, so an edit to one of
 *   them builds a served site again.
 */
import type { ItemRef, NoteKey } from "./itemref";
import { subtree } from "./pagetree";
import type { SiteNote } from "./sitebuilder";
import type { DocPage, NoterDoc, VaultNode } from "./types";

/** The notes (.noter.html and .md) under a vault folder, at any depth, in the listing's order. */
export function notesUnder(nodes: readonly VaultNode[], out: string[] = []): string[] {
  for (const node of nodes) {
    if (node.kind === "note" || node.kind === "markdown") out.push(node.path);
    else if (node.kind === "folder" && node.children) notesUnder(node.children, out);
  }
  return out;
}

/** A copy of a note with only these pages, each with its subtree; null when none is there. */
export function pagesOf(doc: NoterDoc, ids: readonly string[]): NoterDoc | null {
  const pages: DocPage[] = [];
  for (const id of ids) {
    const run = subtree(doc.pages, id);
    if (!run.length) continue;
    const base = run[0]!.level ?? 0;
    pages.push(...run.map((page) => ({ ...page, level: (page.level ?? 0) - base })));
  }
  return pages.length ? { ...doc, pages } : null;
}

/** How a side reads notes. */
export interface SiteReader {
  /** The pages of a note, each with its subtree: from its live copy when it is open. */
  pages(note: NoteKey, ids: string[]): Promise<NoterDoc | null>;
  /** A whole note: its live copy when it is open, else the file. */
  note(note: NoteKey): Promise<NoterDoc | null>;
  /** The note paths under a vault folder, in the listing's order. */
  folder(path: string): Promise<string[]>;
  /** The open note at this path, if any (its id). */
  openAt(path: string): string;
}

function keyOf(note: NoteKey): string {
  return note.path ?? note.noteId ?? "";
}

/** The notes a selection makes a site of, and the note ids and paths they came from. */
export async function resolveSiteNotes(refs: readonly ItemRef[], reader: SiteReader): Promise<{ notes: SiteNote[]; sources: Set<string> }> {
  const notes: SiteNote[] = [];
  const sources = new Set<string>();
  const seen = new Set<string>();
  const pagesByNote = new Map<string, { note: NoteKey; ids: string[] }>();
  for (const ref of refs) {
    if (ref.kind !== "page") continue;
    const key = keyOf(ref.note);
    if (!pagesByNote.has(key)) pagesByNote.set(key, { note: ref.note, ids: [] });
    pagesByNote.get(key)!.ids.push(ref.pageId);
  }
  const add = (doc: NoterDoc | null, note: NoteKey) => {
    if (!doc) return;
    notes.push({ title: doc.title, doc });
    if (note.noteId) sources.add(note.noteId);
    if (note.path) sources.add(note.path);
  };
  for (const { note, ids } of pagesByNote.values()) {
    add(await reader.pages(note, ids), note);
    seen.add(keyOf(note));
  }
  const whole = async (note: NoteKey) => {
    const key = keyOf(note);
    if (!key || seen.has(key)) return;
    seen.add(key);
    add(await reader.note(note), note);
  };
  for (const ref of refs) {
    if (ref.kind === "note") await whole(ref.note);
    else if (ref.kind === "folder") {
      for (const path of await reader.folder(ref.path)) await whole({ path, noteId: reader.openAt(path) });
    }
  }
  return { notes, sources };
}

/** A title for a selection's site: the folder's name, the page's, the note's, else "Knowledge base". */
export function titleFor(refs: readonly ItemRef[], notes: readonly SiteNote[]): string {
  if (refs.length === 1) {
    const ref = refs[0]!;
    if (ref.kind === "folder") return ref.path.split(/[\\/]/).pop() || "Knowledge base";
    if (ref.kind === "page" && notes[0]) return notes[0].doc.pages[0]?.title || notes[0].title;
    if (notes[0]) return notes[0].title;
  }
  return "Knowledge base";
}
