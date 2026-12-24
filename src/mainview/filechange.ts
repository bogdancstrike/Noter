/**
 * An open note whose file another program wrote: a `git pull`, a sync
 * tool, another editor.
 *
 * - With nothing unsaved, the note shows the new version, as one step of
 *   its own undo.
 * - With unsaved changes nothing is replaced: the person is told, once
 *   for each change, and a save asks first. The back end is what refuses
 *   to write over a file that changed (native/src/rpc/files.rs
 *   `save_file`), so no save slips past a check that came late.
 *
 * The files are looked at when the window comes to the front and when the
 * explorer's watch hears of a change (vaultwatch.ts). A note keeps the
 * stamp of what its file held (`Session.seen`, opennote.ts): it is the
 * content that counts, as a checkout may touch a file and change nothing.
 */
import { diffLines, pageText } from "../plugins/diff/diff";
import { diffHtml } from "../plugins/diff/diffview";
import type { NoterDoc } from "../shared/types";
import { actionToast, h, modal, toast } from "./dom";
import { isSaving, onNoteChange, takeNewVersion, undoNote } from "./opennote";
import { uiApi } from "./plugins/context";
import { allNotes, onVaultChanged, paint, readAgain, rpc, setConflictDialog, type ConflictChoice, type Session } from "./state";

/** What to do about a note whose file now holds `onDisk` (a stamp; null: it is gone). */
export function onFileSeen(note: { seen: string | null; told: string | null; dirty: boolean; future: readonly unknown[] }, onDisk: string | null): "nothing" | "reload" | "tell" {
  if (onDisk === null || note.seen === null || onDisk === note.seen) return "nothing";
  // Changes undone but not redone are the person's too: a new version would drop them.
  if (!note.dirty && !note.future.length) return "reload";
  return onDisk === note.told ? "nothing" : "tell";
}

const nameOf = (note: Session) => note.path?.split(/[\\/]/).pop() ?? note.doc.title;

let looking: Promise<void> | null = null;
let again = false;

/** Looks at the open notes' files, and brings what changed. Asked for meanwhile, it looks once more. */
export function checkOpenFiles(): Promise<void> {
  if (looking) {
    again = true;
    return looking;
  }
  looking = (async () => {
    do {
      again = false;
      await look();
    } while (again);
  })()
    .catch((error) => console.error("looking at the open notes' files failed", error))
    .finally(() => (looking = null));
  return looking;
}

async function look(): Promise<void> {
  const asked = new Map<Session, string>();
  for (const note of allNotes()) if (note.path && note.seen && !isSaving(note)) asked.set(note, note.seen);
  if (!asked.size) return;
  const { changed } = await rpc.filesChanged({ files: [...asked].map(([note, stamp]) => ({ path: note.path!, stamp })) });
  if (!changed.length) return;
  const now = new Map(changed.map((entry) => [entry.path, entry.stamp]));
  /** Still the note that was asked about: not saved, closed or moved meanwhile. */
  const same = (note: Session) => allNotes().includes(note) && note.seen === asked.get(note) && !isSaving(note);

  const shown: { note: Session; step: NoterDoc }[] = [];
  for (const note of asked.keys()) {
    const onDisk = note.path ? now.get(note.path) : undefined;
    if (onDisk === undefined || !same(note)) continue;
    let next = onFileSeen(note, onDisk);
    if (next === "reload") {
      const read = await readAgain(note).catch(() => null);
      // It does not read (half written, say): the next look tries again.
      if (!read || !same(note)) continue;
      // Typed into while it was read: then it has changes of its own.
      next = onFileSeen(note, read.stamp);
      if (next === "reload") {
        const step = takeNewVersion(note, read.doc, read.stamp);
        note.fileMeta = read.meta;
        if (step) shown.push({ note, step });
      }
    }
    if (next === "tell") {
      note.told = onDisk;
      actionToast(`${nameOf(note)} changed on disk. Your changes are kept, and saving asks what to do.`, "info", [{ label: "Show what changed", run: () => void showWhatChanged(note) }]);
    }
  }
  if (!shown.length) return;
  paint();
  const what = shown.length === 1 ? `${nameOf(shown[0]!.note)} changed on disk: this is the new version.` : `${shown.length} open notes changed on disk: these are the new versions.`;
  actionToast(what, "info", [
    {
      label: "Undo",
      run: () => {
        // Only that step: a note changed since keeps what came after it.
        for (const { note, step } of shown) if (note.past.at(-1) === step) undoNote(note);
        paint();
      },
    },
  ]);
}

const textOf = (doc: NoterDoc) => doc.pages.map((page) => `# ${page.title}\n${pageText(page)}`).join("\n\n");

/** The note as it is here beside its file as it is now, line by line. */
export async function showWhatChanged(note: Session): Promise<void> {
  const read = await readAgain(note).catch(() => null);
  if (!read) {
    toast(`${nameOf(note)} could not be read.`, "error");
    return;
  }
  const mine = textOf(note.doc);
  const theirs = textOf(read.doc);
  if (mine === theirs) toast("The text is the same. What differs is a style, a picture, a drawing or a setting.", "info");
  else uiApi.showHtml(`${nameOf(note)}: yours → on disk`, diffHtml(diffLines(mine, theirs), { a: "Yours", b: "On disk" }));
}

function ask(note: Session): Promise<ConflictChoice> {
  return new Promise((resolve) => {
    modal(
      `${nameOf(note)} changed on disk`,
      (close) => {
        const button = (text: string, choice: ConflictChoice, look = "") =>
          h(`button.btn${look}`, {
            text,
            type: "button",
            onClick: () => {
              close();
              resolve(choice);
            },
          });
        return [
          h("div.modal__body", {}, h("p", { text: "Another program wrote this file after you opened it. Nothing has been saved yet." }), h("p.hint", { text: "A copy keeps both versions. Saving over it replaces the other one with yours." })),
          h("div.modal__foot", {}, button("Cancel", "cancel", ".btn--quiet"), button("Save over it", "over"), button("Show what changed", "compare"), button("Save mine as a copy", "copy", ".btn--primary")),
        ];
      },
      () => resolve("cancel"),
    );
  });
}

let started = false;

/** Starts looking. Call once, at boot. */
export function startFileChecks(): void {
  if (started) return;
  started = true;
  setConflictDialog(ask, showWhatChanged);
  window.addEventListener("focus", () => void checkOpenFiles());
  onVaultChanged(() => void checkOpenFiles());
  // The changes that held a new version back are gone (discarded): it can be shown.
  onNoteChange((note) => {
    if (!note.dirty && note.told && note.told !== note.seen) queueMicrotask(() => void checkOpenFiles());
  });
}
