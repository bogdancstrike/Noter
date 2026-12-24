/**
 * drafts.ts: unsaved notes written to ~/Noter/drafts a moment after each
 * change, removed once clean, flushed on quit and brought back at start.
 * The back end is the real (Rust) one, over the scratch home folder.
 */
import { afterEach, beforeAll, expect, jest, test } from "bun:test";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { paragraph } from "../shared/document";
import { backend } from "../../test/fakes/backend";
import { clearToasts, doc, ensureHosts, lastToast, page, toasts } from "../../test/helpers/state-group";
import { announceRestoredDrafts, flushDrafts, restoreDraftRecord, restoreDrafts, startDrafts } from "./drafts";
import { activeNote, edit, file, state, tabs, undo, windowChrome } from "./state";
import { changeSettings } from "./settings";

ensureHosts();

const home = (globalThis as { __testHome?: string }).__testHome!;
const draftsDir = join(home, "Noter", "drafts");

function onDisk(): string[] {
  return existsSync(draftsDir) ? readdirSync(draftsDir).sort() : [];
}

/** Waits until the draft writes and removals have really reached the disk (slower on a busy machine). */
async function settle(rounds = 4): Promise<void> {
  for (let i = 0; i < rounds; i++) await new Promise((r) => setTimeout(r, 0));
  await backend.idle();
}

function touch(text = "more"): void {
  edit((d) => void d.pages[0]!.blocks.push(paragraph(text)));
}

beforeAll(() => startDrafts());

afterEach(() => {
  jest.useRealTimers();
  backend.reset();
  clearToasts();
});

test("a dirty note's draft is written once typing pauses, and only once per revision", async () => {
  jest.useFakeTimers();
  file.openDoc(doc([page("A")], "Draft A"));
  const note = activeNote();
  touch("one");
  touch("two"); // a burst: one write
  expect(backend.callsTo("saveDraft").length).toBe(0);
  jest.advanceTimersByTime(799);
  expect(backend.callsTo("saveDraft").length).toBe(0);
  jest.advanceTimersByTime(1);
  jest.useRealTimers();
  await settle();
  expect(backend.callsTo("saveDraft").length).toBe(1);
  const saved = backend.callsTo("saveDraft")[0];
  expect(saved.key).toBe(note.draftKey);
  expect(saved.doc.title).toBe("Draft A");
  expect(onDisk()).toEqual([`${note.draftKey}.json`]);

  // Flushing an unchanged note writes nothing more.
  await flushDrafts();
  expect(backend.callsTo("saveDraft").length).toBe(1);
  touch("three");
  await flushDrafts();
  expect(backend.callsTo("saveDraft").length).toBe(2);

  // Undone back to the file: clean, so the draft goes at once.
  while (state.dirty) undo();
  await settle();
  expect(backend.callsTo("discardDraft").map((p) => p.key)).toEqual([note.draftKey]);
  expect(onDisk()).toEqual([]);
  await tabs.close(note.id);
});

test("a draft the back end refuses is tried again; a clean note with no draft discards nothing", async () => {
  file.openDoc(doc([page("B")], "Draft B"));
  const note = activeNote();
  backend.on("saveDraft", () => ({ ok: false }));
  touch();
  await expect(flushDrafts()).rejects.toThrow("could not be written");
  await expect(flushDrafts()).rejects.toThrow("could not be written");
  expect(backend.callsTo("saveDraft").length).toBe(2); // not recorded as written
  backend.off("saveDraft");
  undo(); // clean again, but there was never a draft on disk
  await settle();
  expect(backend.callsTo("discardDraft")).toEqual([]);
  await tabs.close(note.id);
});

test("closing a note without saving drops its draft and its pending write", async () => {
  jest.useFakeTimers();
  file.openDoc(doc([page("C")], "Draft C"));
  const note = activeNote();
  touch();
  jest.useRealTimers();
  await flushDrafts();
  expect(onDisk()).toContain(`${note.draftKey}.json`);
  touch("again"); // a write is pending
  backend.on("confirmDiscard", () => ({ choice: "discard" }));
  await tabs.close(note.id);
  await settle();
  expect(backend.callsTo("discardDraft").map((p) => p.key)).toEqual([note.draftKey]);
  expect(onDisk()).not.toContain(`${note.draftKey}.json`);
  await new Promise((r) => setTimeout(r, 850));
  expect(backend.callsTo("saveDraft").length).toBe(1); // the pending write was cancelled
});

test("quitting writes every pending draft and asks nothing; so does the page unloading", async () => {
  file.openDoc(doc([page("Q")], "Quit"));
  const note = activeNote();
  touch();
  backend.on("windowControl", () => ({ maximized: false }));
  await windowChrome.control("close");
  expect(backend.callsTo("confirmDiscard")).toEqual([]);
  expect(backend.callsTo("saveDraft").map((p) => p.key)).toEqual([note.draftKey]);
  touch("later");
  window.dispatchEvent(new Event("beforeunload"));
  await settle();
  expect(backend.callsTo("saveDraft").length).toBe(2);
});

test("drafts that cannot be written: quitting asks about the unsaved note instead of staying open", async () => {
  file.openDoc(doc([page("F")], "Failing drafts"));
  touch();
  backend.on("saveDraft", () => {
    throw new Error("not ported");
  });
  backend.on("confirmDiscard", () => ({ choice: "discard" }));
  backend.on("windowControl", () => ({ maximized: false }));
  await windowChrome.control("close");
  // Every dirty note is asked about (earlier tests leave theirs open too), this one among them.
  expect(backend.callsTo("confirmDiscard").some((p) => String(p.detail).includes("Failing drafts"))).toBe(true);
  expect(backend.callsTo("windowControl")).toEqual([{ action: "close" }]);
});

test("drafts come back at start as unsaved tabs, compared with their file when there is one", async () => {
  // Leave two drafts on disk: one of a saved file, one of a new note.
  const folder = join(home, "drafted");
  file.openDoc(doc([page("Saved page")], "On disk"));
  touch();
  await file.saveAs(folder, "ondisk");
  const path = state.path!;
  touch("unsaved words");
  await flushDrafts();
  file.openDoc(doc([page("New page")], "Never saved"));
  touch();
  await flushDrafts();
  const before = tabs.list().length;
  expect(onDisk().length).toBeGreaterThanOrEqual(2);

  const count = await restoreDrafts();
  expect(count).toBe(onDisk().length);
  expect(tabs.list().length).toBeGreaterThanOrEqual(before);
  expect(lastToast()).toMatch(/^Restored \d+ unsaved notes from last time\. Save to keep the changes\.$/);
  const fromFile = tabs.list().find((n) => n.path === path)!;
  expect(fromFile.dirty).toBe(true);
  // Discard changes goes back to the file on disk.
  expect(JSON.parse(fromFile.original).title).toBe("On disk");
});

test("a draft whose file is gone, or unreadable, is all there is", async () => {
  backend.on("openFile", () => {
    throw new Error("gone");
  });
  await restoreDraftRecord({ key: "k-gone", path: "/gone.noter.html", format: "noter", doc: doc([page("G")], "Gone"), savedAt: 1 } as never);
  expect(activeNote().draftKey).toBe("k-gone");
  expect(activeNote().dirty).toBe(true); // no file holds it: closing asks
  backend.on("openFile", () => ({ cancelled: true, path: null, doc: null, message: "" }));
  await restoreDraftRecord({ key: "k-none", path: "/none.noter.html", format: "noter", doc: doc([page("N")], "None"), savedAt: 1 } as never);
  expect(activeNote().draftKey).toBe("k-none");
  // Restored drafts count as written: a clean-again note discards them.
  undo();
});

test("no drafts: nothing is restored or announced", async () => {
  backend.on("listDrafts", () => ({ drafts: [] }));
  clearToasts();
  expect(await restoreDrafts()).toBe(0);
  announceRestoredDrafts(0);
  expect(toasts()).toEqual([]);
  announceRestoredDrafts(1);
  expect(lastToast()).toBe("Restored 1 unsaved note from last time. Save to keep the changes.");
});

test("turning drafts off applies at once: the open notes' drafts go, none is written, quitting asks; on again writes them", async () => {
  file.openDoc(doc([page("T")], "Toggle"));
  const note = activeNote();
  touch();
  await flushDrafts();
  expect(onDisk()).toContain(`${note.draftKey}.json`);

  await changeSettings({ drafts: false });
  await settle();
  expect(backend.callsTo("discardDraft").map((p) => p.key)).toContain(note.draftKey);
  expect(onDisk()).not.toContain(`${note.draftKey}.json`);

  // No draft for later edits, flushed or not.
  const before = backend.callsTo("saveDraft").length;
  touch("off");
  await flushDrafts();
  await new Promise((r) => setTimeout(r, 850));
  expect(backend.callsTo("saveDraft").length).toBe(before);

  // Quitting offers the unsaved note for saving (here: cancelled, so the window stays).
  backend.on("confirmDiscard", () => ({ choice: "cancel" }));
  backend.on("windowControl", () => ({ maximized: false }));
  await windowChrome.control("close");
  expect(backend.callsTo("confirmDiscard").length).toBe(1);
  expect(backend.callsTo("windowControl").filter((p) => p.action === "close")).toEqual([]);

  // On again: the unsaved note's draft is written straight away.
  await changeSettings({ drafts: true });
  await settle();
  expect(backend.callsTo("saveDraft").map((p) => p.key)).toContain(note.draftKey);
  expect(onDisk()).toContain(`${note.draftKey}.json`);
  backend.on("confirmDiscard", () => ({ choice: "discard" }));
  await tabs.close(note.id);
});
