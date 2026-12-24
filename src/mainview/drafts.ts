/**
 * Drafts in the view: unsaved changes written to disk a moment after
 * each edit, and brought back when Noter starts (Sublime's "hot exit").
 * The back end's side, and the file format, are in
 * native/src/rpc/wp2/drafts.rs.
 *
 * - Every change to a note reaches `noteChanged` (opennote.ts
 *   tells it). A dirty note's draft is written after a short quiet spell, so
 *   a burst of typing makes one write, not one per key.
 * - A note that is clean again — saved, or undone back to the file — has
 *   its draft removed at once; so does a note closed without saving.
 * - What is written and what is removed go in turn (inturn.ts), so a
 *   draft still on its way never outlives the save or the close after it.
 * - Quitting writes every pending draft and closes without asking. When
 *   one cannot be written (a full disk) or takes too long, each unsaved
 *   note is asked about instead; while writing, it is told once.
 * - Starting up restores every draft as a tab, still marked unsaved.
 * - The setting (Settings › General › Keep unsaved work as drafts) is
 *   read at each step, so turning it off or on applies at once: off, no
 *   draft is written, the open notes' drafts are removed and quitting
 *   asks about unsaved notes again.
 */
import { noteRead } from "./appevents";
import { toast } from "./dom";
import { inTurn, within } from "./inturn";
import { startupRequest } from "./rpcretry";
import { onSettingsChange, settings } from "./settings";
import {
  allNotes,
  askBeforeQuitting,
  onNoteChange,
  onNoteSaved,
  paint,
  restoreDraft,
  rpc,
  setBeforeQuit,
  setClosedHook,
  type Session,
} from "./state";
import type { DraftRecord } from "../shared/types";

/** How long typing must pause before a draft is written. */
const QUIET_MS = 800;

const timers = new Map<string, ReturnType<typeof setTimeout>>();
/** The revision each note's draft on disk holds, so an unchanged note is not rewritten. */
const written = new Map<string, number>();

/** How long quitting waits for the drafts; then it asks about each unsaved note instead. */
const QUIT_MS = 5000;
/** How many writes of each draft are under way or waiting; a draft no longer needed (`forget`) takes its entry out, and they count no more. */
const writing = new Map<string, { count: number }>();
/** Writes and removals not yet done. */
const pending = new Set<Promise<unknown>>();
/** The person was told that drafts cannot be written, and none has been since. */
let told = false;

function after<T>(work: Promise<T>): Promise<T> {
  pending.add(work);
  void work.catch(() => {}).finally(() => pending.delete(work));
  return work;
}

/** Writes the note's draft when its turn comes, if it needs one then. False when it was refused. */
function write(note: Session): Promise<boolean> {
  const key = note.draftKey;
  stopTimer(key);
  const run = writing.get(key) ?? { count: 0 };
  run.count += 1;
  writing.set(key, run);
  const wanted = () => writing.get(key) === run;
  const work = async () => {
    try {
      const { revision } = note;
      if (!wanted() || !note.dirty || written.get(key) === revision || !allNotes().includes(note)) return true;
      const { ok } = await rpc.saveDraft({ key, path: note.path, format: note.format, doc: note.doc, ...(note.seen ? { seen: note.seen } : {}) }).catch(() => ({ ok: false }));
      if (ok) told = false;
      if (ok && wanted()) written.set(key, revision);
      return ok;
    } finally {
      run.count -= 1;
      if (!run.count && wanted()) writing.delete(key);
    }
  };
  return after(inTurn(key, work));
}

function stopTimer(key: string): void {
  clearTimeout(timers.get(key));
  timers.delete(key);
}

/** The note needs no draft: the one on disk goes, after any write still on its way. */
function forget(note: Session): void {
  const key = note.draftKey;
  stopTimer(key);
  if (!written.has(key) && !writing.has(key)) return;
  written.delete(key);
  writing.delete(key);
  const discard = async () => {
    const { ok } = await rpc.discardDraft({ key }).catch(() => ({ ok: false }));
    // Still there: the next time the note needs no draft it is removed again.
    if (!ok && !written.has(key)) written.set(key, -1);
  };
  void after(inTurn(key, discard));
}

function noteChanged(note: Session): void {
  if (!note.dirty || !settings().drafts) {
    forget(note);
    return;
  }
  stopTimer(note.draftKey);
  timers.set(note.draftKey, setTimeout(() => void writeAndTell(note), QUIET_MS));
}

async function writeAndTell(note: Session): Promise<void> {
  if ((await write(note)) || told) return;
  told = true;
  toast("Unsaved changes cannot be kept as drafts just now. Save your notes to keep them.", "error");
}

/** Writes every pending draft now (nothing with drafts turned off), and waits for those to be removed. Fails when one was refused. */
export async function flushDrafts(): Promise<void> {
  for (const key of [...timers.keys()]) stopTimer(key);
  const wrote = settings().drafts ? await Promise.all(allNotes().filter((note) => note.dirty).map(write)) : [];
  await Promise.all(pending);
  if (wrote.includes(false)) throw new Error("a draft could not be written");
}

let started = false;

/**
 * Starts keeping drafts. Call once, at boot, whatever the setting: each
 * step reads it, so it can be turned on or off while Noter runs.
 */
export function startDrafts(): void {
  if (started) return;
  started = true;
  onNoteChange(noteChanged);
  onNoteSaved(noteChanged); // saved: its draft goes
  setClosedHook(forget);
  setBeforeQuit(async () => {
    noteRead();
    // Drafts off: every unsaved note is offered for saving, as without them.
    if (!settings().drafts) return askBeforeQuitting();
    await within(QUIT_MS, flushDrafts());
    return true;
  });
  // A last chance if the window goes some other way (the desktop closing it).
  window.addEventListener("beforeunload", () => void flushDrafts().catch(() => {}));
  onSettingsChange((next, previous) => {
    if (next.drafts === previous.drafts) return;
    if (next.drafts) for (const note of allNotes()) void writeAndTell(note);
    // Turned off: the drafts of the open notes would never come back, so they go now.
    else for (const note of allNotes()) forget(note);
  });
}

/**
 * Opens one draft left from last time as a tab, in front. A draft of a
 * saved file is compared with the file as it is now, so Discard changes
 * still goes back to the file.
 */
export async function restoreDraftRecord(draft: DraftRecord): Promise<void> {
  let original: string | null = null;
  // The version the changes were made to: when the file moved on since, saving asks (filechange.ts).
  let seen = draft.seen ?? null;
  if (draft.path) {
    try {
      const onDisk = await rpc.openFile({ path: draft.path });
      if (onDisk.doc) original = JSON.stringify(onDisk.doc);
      seen ??= onDisk.stamp ?? null;
    } catch {
      /* the file is gone: the draft is all there is */
    }
  }
  restoreDraft(draft.doc, draft.path, draft.format, draft.key, original, seen);
  written.set(draft.key, -1);
}

/** Says how many unsaved notes came back. */
export function announceRestoredDrafts(count: number): void {
  if (!count) return;
  toast(`Restored ${count} unsaved note${count === 1 ? "" : "s"} from last time. Save to keep the changes.`, "ok");
}

/** Opens every draft left from last time, oldest first. Returns how many came back. */
export async function restoreDrafts(): Promise<number> {
  const { drafts } = await startupRequest(() => rpc.listDrafts({}));
  for (const draft of drafts) await restoreDraftRecord(draft);
  if (drafts.length) {
    paint();
    announceRestoredDrafts(drafts.length);
  }
  return drafts.length;
}
