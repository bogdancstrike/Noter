/**
 * The pages of the vault as a base's rows (`scope: "vault"`,
 * shared/bases.ts). An open note's are those on screen, unsaved changes
 * included. A saved note's are read from its file (`workspaceRows`) and
 * kept with the stamp of that version, so a reading asks only for what
 * changed. What a base printed or saved shows is what was last read.
 */
import { setVaultNotes, usesVault, usesWords, wordCount, type BaseRow, type VaultNote } from "../shared/bases";
import { emptyDoc, newPage } from "../shared/document";
import type { NoteKey } from "../shared/itemref";
import { markdownToDoc } from "../shared/markdown";
import { normalizeProperties } from "../shared/properties";
import { fromHtml } from "../shared/serialize";
import type { DocPage, NoterDoc } from "../shared/types";
import { onAppEvent } from "./appevents";
import { reveal } from "./reveal";
import { activeNote, allNotes, edit, file, onNoteChange, pages, rpc, setDocHooks, type Session } from "./state";
import { changeOpen } from "./vaulttasks";
import { noteKeyOf } from "./workspace";

interface Saved extends VaultNote {
  stamp: string;
  /** A Markdown file: its pages get new ids each time it is opened. */
  markdown: boolean;
  words: boolean;
}

const saved = new Map<string, Saved>();
/** The same, in the order they are listed. */
let listed: Saved[] = [];
let readAt = 0;
let withWords = false;

const norm = (path: string) => path.replace(/\\/g, "/");
const stemOf = (path: string) => (path.split(/[\\/]/).pop() ?? path).replace(/(\.noter)?\.(html|json|md|markdown)$/i, "");
const isMarkdown = (path: string) => /\.(md|markdown)$/i.test(path);

function openNote(note: NoteKey): Session | undefined {
  return allNotes().find((session) => (note.noteId && session.id === note.noteId) || (note.path && session.path && norm(session.path) === norm(note.path)));
}

function notes(): VaultNote[] {
  if (!readAt) void readRows();
  const open = allNotes();
  const paths = new Set(open.flatMap((note) => (note.path ? [norm(note.path)] : [])));
  return [
    ...open.map((note) => ({ note: noteKeyOf(note), title: note.doc.title.trim() || "Untitled note", doc: note.doc, open: true })),
    ...listed.filter((note) => !paths.has(norm(note.note.path!))),
  ];
}
setVaultNotes(notes);

/** A note kept without its blocks: only what a base shows of them. */
function keep(path: string, stamp: string, doc: NoterDoc, counts: Saved["counts"], words: boolean): Saved {
  return { note: { path, noteId: "" }, title: doc.title.trim() || stemOf(path), doc, open: false, counts, stamp, markdown: isMarkdown(path), words };
}

type Answer = Awaited<ReturnType<typeof rpc.workspaceRows>>["notes"][number];

function readNote(answer: Answer): Saved | null {
  const { path, stamp, rows } = answer;
  const counts: Saved["counts"] = new Map();
  if (rows) {
    const doc = { ...emptyDoc(rows.title ?? ""), pages: [] as DocPage[] };
    for (const row of rows.pages) {
      const page = newPage(row.title ?? "", [], "content", Number(row.level) || 0);
      page.id = row.id;
      page.blocks = [];
      page.properties = normalizeProperties(row.properties);
      counts.set(page.id, { blocks: row.blocks });
      doc.pages.push(page);
    }
    return keep(path, stamp, doc, counts, false);
  }
  const doc = answer.markdown !== undefined ? markdownToDoc(answer.markdown, stemOf(path)) : answer.docText !== undefined ? fromHtml(answer.docText) : null;
  if (!doc) return null;
  for (const page of doc.pages) {
    counts.set(page.id, { blocks: page.blocks.length, words: wordCount(page) });
    page.blocks = [];
  }
  return keep(path, stamp, doc, counts, true);
}

let reading: Promise<boolean> | null = null;

/** Reads the saved notes that changed. `words`: their words too, from now on. True when the rows answer differently since. */
export function readRows(words = false): Promise<boolean> {
  if (words && !withWords) {
    // One on its way does not count them: after it, another that does.
    withWords = true;
    const before = reading;
    reading = null;
    if (before) return before.then(() => readRows());
  }
  reading ??= read().finally(() => (reading = null));
  return reading;
}

async function read(): Promise<boolean> {
  readAt = Date.now();
  const words = withWords;
  const known = Object.fromEntries([...saved].filter(([, note]) => note.words || !words).map(([path, note]) => [path, note.stamp]));
  const answer = await rpc.workspaceRows({ known, ...(words ? { words } : {}) });
  let changed = false;
  const there = new Set<string>();
  for (const note of answer.notes) {
    there.add(note.path);
    if (!note.rows && note.docText === undefined && note.markdown === undefined) continue;
    changed = true;
    let made: Saved | null = null;
    try {
      made = readNote(note);
    } catch (error) {
      // One note that does not read leaves the others listed.
      console.error(`the pages of ${note.path} could not be read`, error);
    }
    if (made) saved.set(note.path, made);
    else saved.delete(note.path);
  }
  for (const path of [...saved.keys()]) if (!there.has(path)) changed = saved.delete(path);
  if (changed) {
    const order = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
    listed = [...saved.values()].sort((a, b) => order.compare(a.title, b.title) || a.note.path!.localeCompare(b.note.path!));
    redraw();
  }
  return changed;
}

/* ------------------------------------------------------------------ *
 * What shows them
 * ------------------------------------------------------------------ */

const views = new Map<HTMLElement, { draw: () => void; words: boolean }>();

/** Draws a base over the vault again (`draw`) as its rows change, for as long as `el` is in the window. */
export function followVault(el: HTMLElement, words: boolean, draw: () => void): void {
  views.set(el, { draw, words });
  if ((words && !withWords) || Date.now() - readAt > 1000) refresh();
}

function shown(): { draw: () => void; words: boolean }[] {
  for (const el of views.keys()) if (!el.isConnected) views.delete(el);
  return [...views].filter(([el]) => !el.querySelector(".base__cellinput")).map(([, view]) => view);
}

let held = false;
window.addEventListener("pointerdown", () => (held = true), true);
for (const end of ["pointerup", "pointercancel", "blur"]) window.addEventListener(end, () => (held = false), true);

function redraw(): void {
  // Not under a button that is down: the row pressed would be another one, and its click lost.
  if (held) return void setTimeout(redraw, 100);
  for (const view of shown()) view.draw();
}

function refresh(): void {
  // Drawn, it may not be in the window yet: `views` is looked at once it is.
  queueMicrotask(() => {
    void readRows([...views.values()].some((view) => view.words)).catch((error) => console.error("the vault's pages could not be read", error));
  });
}

onAppEvent("vault-change", () => {
  if (shown().length) refresh();
});
// Back from another program, which may have written a note.
window.addEventListener("focus", () => {
  if (shown().length) refresh();
});

let timer: ReturnType<typeof setTimeout> | null = null;
onNoteChange(() => {
  if (timer || !views.size) return;
  timer = setTimeout(() => {
    timer = null;
    redraw();
  }, 200);
});

/** A note that shows the vault is written with its rows, read first if they never were. */
setDocHooks({
  preparing(doc) {
    const bases = usesVault(doc);
    if (!bases.length) return null;
    const words = bases.some(usesWords);
    if (readAt && !reading && (withWords || !words)) return null;
    return readRows(words).then(
      () => {},
      () => {},
    );
  },
});

/* ------------------------------------------------------------------ *
 * Going to a row, and changing it
 * ------------------------------------------------------------------ */

/** Opens a row's note at the page. */
export async function openRow(row: BaseRow, pane: "active" | "side" = "active"): Promise<void> {
  const note = row.from?.note;
  if (!note) return;
  const kept = note.path ? saved.get(note.path) : undefined;
  if (kept?.markdown && !openNote(note)) {
    await file.open(note.path!);
    const page = activeNote().doc.pages.find((one) => one.title === row.page.title);
    if (page) pages.select(page.id);
    return;
  }
  await reveal({ kind: "page", note, pageId: row.pageId }, { pane });
}

/** Whether a row's page can be changed from here: its note is open. */
export function canChange(row: BaseRow): boolean {
  return !row.from || row.from.open;
}

/** Changes the pages of rows that are in open notes: one undo step in each note. */
export function changeRows(rows: BaseRow[], mutate: (page: DocPage) => void): void {
  const byNote = new Map<Session, Set<string>>();
  for (const row of rows) {
    const note = row.from ? openNote(row.from.note) : activeNote();
    if (note) byNote.set(note, (byNote.get(note) ?? new Set()).add(row.pageId));
  }
  for (const [note, ids] of byNote) {
    const change = (doc: NoterDoc) => {
      for (const page of doc.pages) if (ids.has(page.id)) mutate(page);
    };
    if (note === activeNote()) edit(change, "doc");
    else void changeOpen(note, change);
  }
  redraw();
}
