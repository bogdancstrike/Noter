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
 * - Quitting writes every pending draft and closes without asking.
 * - Starting up restores every draft as a tab, still marked unsaved.
 * - The setting (Settings › General › Keep unsaved work as drafts) is
 *   read at each step, so turning it off or on applies at once: off, no
 *   draft is written, the open notes' drafts are removed and quitting
 *   asks about unsaved notes again.
 */
import { noteRead } from "./appevents";
import { toast } from "./dom";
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

async function write(note: Session): Promise<void> {
  timers.delete(note.draftKey);
  if (!note.dirty || written.get(note.draftKey) === note.revision) return;
  const revision = note.revision;
  const result = await rpc.saveDraft({ key: note.draftKey, path: note.path, format: note.format, doc: note.doc, ...(note.seen ? { seen: note.seen } : {}) });
  if (result.ok) written.set(note.draftKey, revision);
}

function forget(note: Session): void {
  const timer = timers.get(note.draftKey);
  if (timer) clearTimeout(timer);
  timers.delete(note.draftKey);
  if (!written.has(note.draftKey)) return;
  written.delete(note.draftKey);
  void rpc.discardDraft({ key: note.draftKey });
}

function noteChanged(note: Session): void {
  if (!note.dirty || !settings().drafts) {
    forget(note);
    return;
  }
  const timer = timers.get(note.draftKey);
  if (timer) clearTimeout(timer);
  timers.set(note.draftKey, setTimeout(() => void write(note), QUIET_MS));
}

/** Writes every pending draft now (nothing with drafts turned off). */
export async function flushDrafts(): Promise<void> {
  for (const timer of timers.values()) clearTimeout(timer);
  timers.clear();
  if (!settings().drafts) return;
  await Promise.all(allNotes().filter((note) => note.dirty).map(write));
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
    await flushDrafts();
    return true;
  });
  // A last chance if the window goes some other way (the desktop closing it).
  window.addEventListener("beforeunload", () => void flushDrafts());
  onSettingsChange((next, previous) => {
    if (next.drafts === previous.drafts) return;
    if (next.drafts) void flushDrafts();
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
