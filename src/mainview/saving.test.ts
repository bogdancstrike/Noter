/**
 * Saving, drafts, renames and closing at the same time: each race with the
 * request held open by the test, and in the other order. The back end is
 * the real one, over the scratch home.
 */
import { afterEach, beforeAll, beforeEach, expect, jest, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { backend } from "../../test/fakes/backend";
import { hold } from "../../test/helpers/hold";
import { clearToasts, doc, ensureHosts, page, toasts } from "../../test/helpers/state-group";
import { paragraph } from "../shared/document";
import { flushDrafts, startDrafts } from "./drafts";
import { isSaving } from "./opennote";
import { changeSettings } from "./settings";
import { activeNote, allNotes, edit, file, setQuittingHook, tabs, windowChrome, type Session } from "./state";
import { moveFiles, renameFile, setVaultFilesView, trashFiles } from "./vaultfiles";

ensureHosts();
const home = (globalThis as { __testHome?: string }).__testHome!;
const root = join(home, "Noter");
const drafts = join(root, "drafts");
const at = (name: string) => join(root, name);
const turn = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms));
const onDisk = (name: string) => readFileSync(at(name), "utf8");
const draftFiles = () => (existsSync(drafts) ? readdirSync(drafts) : []);

beforeAll(async () => {
  startDrafts();
  setVaultFilesView({ root: () => root, changed: () => {} });
  await changeSettings({ vaultFolder: root });
});

beforeEach(() => {
  rmSync(root, { recursive: true, force: true });
  mkdirSync(at("Sub"), { recursive: true });
});

afterEach(async () => {
  jest.useRealTimers();
  backend.reset();
  for (const note of [...allNotes()]) {
    note.dirty = false;
    await tabs.close(note.id);
  }
  await backend.idle();
  clearToasts();
});

function write(note: Session, words: string): void {
  tabs.select(note.id);
  edit((d) => void d.pages[0]!.blocks.push(paragraph(words)));
}

/** A note saved as `name`, in front. */
async function saved(name: string): Promise<Session> {
  file.openDoc(doc([page(name)], name));
  write(activeNote(), "first");
  expect(await file.saveAs(root, name)).toBe(true);
  return activeNote();
}
/** An unsaved note with no file, in front. */
function unsaved(title: string): Session {
  file.openDoc(doc([page(title)], title));
  write(activeNote(), "words");
  return activeNote();
}

/* ---------- a save and the file's place ---------- */

const ways: [string, (path: string) => Promise<unknown>, string][] = [
  ["renamed", (path) => renameFile(path, "New", false), "New.noter.html"],
  ["moved", (path) => moveFiles([path], at("Sub")), "Sub/Old.noter.html"],
];
for (const [how, go, landed] of ways) {
  test(`a file ${how} while its note is being saved: one file, with the new words`, async () => {
    const note = await saved("Old");
    write(note, "second");
    const held = hold("saveFile");
    const save = file.save(note);
    await turn();
    const moving = go(note.path!);
    await turn();
    held.release();
    expect(await save).toBe(true);
    await moving;
    expect(note.path).toBe(at(landed));
    expect(existsSync(at("Old.noter.html"))).toBe(false);
    expect(onDisk(landed)).toContain("second");
    expect(note.dirty).toBe(false);
  });

  test(`a save asked for while the file is being ${how}: it lands where the file is then`, async () => {
    const note = await saved("Old");
    write(note, "second");
    const held = hold(how === "renamed" ? "vaultRename" : "vaultMove");
    const moving = go(note.path!);
    await turn();
    const save = file.save(note);
    await turn();
    expect(backend.callsTo("saveFile")).toHaveLength(0);
    held.release();
    await moving;
    expect(await save).toBe(true);
    expect(existsSync(at("Old.noter.html"))).toBe(false);
    expect(onDisk(landed)).toContain("second");
  });
}

test("a file put in the Trash while its note is being saved: the save lands first, and nothing puts the file back", async () => {
  const note = await saved("Gone");
  write(note, "second");
  backend.on("vaultTrash", ({ path }: { path: string }) => {
    rmSync(path);
    return { ok: true, message: "" };
  });
  const held = hold("saveFile");
  const save = file.save(note);
  await turn();
  const trash = trashFiles([note.path!]);
  held.release();
  await Promise.all([save, trash]);
  expect(existsSync(at("Gone.noter.html"))).toBe(false);
  expect(note.path).toBeNull();
  expect(note.dirty).toBe(true);
});

test("a file opened over a blank note that is being saved does not get its place", async () => {
  await file.new();
  const blank = activeNote();
  const held = hold("saveFileAs");
  const save = file.saveAs(root, "Blank");
  await turn();
  file.openDoc(doc([page("Other")], "Other"));
  held.release();
  await save;
  expect(blank.path).toBe(at("Blank.noter.html"));
  expect(activeNote()).not.toBe(blank);
  expect(activeNote().path).toBeNull();
});

/* ---------- closing tabs ---------- */

test("closing B and saving it, with A closed meanwhile: B closes, not the one that took its place", async () => {
  const a = await saved("A");
  const b = await saved("B");
  const c = unsaved("C");
  write(b, "second");
  backend.on("confirmDiscard", () => ({ choice: "save" }));
  const held = hold("saveFile");
  const closing = tabs.close(b.id);
  await turn();
  expect(await tabs.close(a.id)).toBe(true);
  held.release();
  expect(await closing).toBe(true);
  expect(allNotes()).not.toContain(b);
  expect(allNotes()).toContain(c);
  expect(onDisk("B.noter.html")).toContain("second");
});

test("the same tab closed twice at once: gone once, and nothing else with it", async () => {
  const other = await saved("Other");
  const note = unsaved("Twice");
  const held = hold("confirmDiscard", () => ({ choice: "discard" }));
  const both = [tabs.close(note.id), tabs.close(note.id)];
  held.release();
  expect(await Promise.all(both)).toEqual([true, true]);
  expect(allNotes()).toContain(other);
  expect(allNotes()).not.toContain(note);
});

/* ---------- drafts ---------- */

test("saved, or closed without saving, while its draft is being written: no draft is left", async () => {
  for (const end of ["save", "discard"] as const) {
    const note = await saved(end);
    write(note, "second");
    const held = hold("saveDraft");
    const flushing = flushDrafts();
    await turn();
    write(note, "third");
    if (end === "save") await file.save(note);
    else {
      backend.on("confirmDiscard", () => ({ choice: "discard" }));
      await tabs.close(note.id);
    }
    held.release();
    await flushing;
    await backend.idle();
    expect(draftFiles()).toEqual([]);
  }
});

test("a draft written, then one refused, then a save: the first one goes too", async () => {
  const note = await saved("Refused");
  write(note, "second");
  const held = hold("saveDraft");
  const first = flushDrafts();
  await turn();
  write(note, "third");
  const second = flushDrafts().catch(() => {});
  held.release();
  await turn();
  await first.catch(() => {});
  backend.on("saveDraft", () => ({ ok: false }));
  await second;
  await file.save(note);
  await backend.idle();
  expect(draftFiles()).toEqual([]);
});

test("words written while an old draft is being removed get one of their own", async () => {
  const note = await saved("Again");
  write(note, "second");
  await flushDrafts();
  const held = hold("discardDraft");
  await file.save(note);
  write(note, "third");
  const flushing = flushDrafts();
  held.release();
  await flushing;
  expect(draftFiles()).toHaveLength(1);
  expect(readFileSync(join(drafts, draftFiles()[0]!), "utf8")).toContain("third");
});

test("drafts that cannot be written are told once while writing, and again only after one was", async () => {
  const note = unsaved("Full disk");
  const told = () => toasts().filter((text) => text.includes("cannot be kept as drafts"));
  backend.on("saveDraft", () => ({ ok: false }));
  for (const words of ["a", "b"]) {
    write(note, words);
    await turn(850);
  }
  expect(told()).toHaveLength(1);
  clearToasts();
  backend.off("saveDraft");
  write(note, "c");
  await turn(850);
  await backend.idle();
  backend.on("saveDraft", () => ({ ok: false }));
  write(note, "d");
  await turn(850);
  expect(told()).toHaveLength(1);
});

/* ---------- quitting ---------- */

function quits(choice: "save" | "discard" | "cancel"): void {
  backend.on("confirmDiscard", () => ({ choice }));
  backend.on("windowControl", () => ({ maximized: false }));
}
const closes = () => backend.callsTo("windowControl").length;

test("quitting with the drafts folder unwritable (the real back end): one question for each unsaved note", async () => {
  const one = unsaved("One");
  const two = unsaved("Two");
  const clean = await saved("Clean");
  writeFileSync(drafts, "in the way");
  quits("cancel");
  await windowChrome.control("close");
  expect(backend.callsTo("confirmDiscard")).toHaveLength(1);
  expect(closes()).toBe(0);
  quits("discard");
  backend.calls.length = 0;
  await windowChrome.control("close");
  expect(backend.callsTo("confirmDiscard").map((asked) => asked.detail)).toEqual([`"One" has never been saved.`, `"Two" has never been saved.`]);
  expect(closes()).toBe(1);
  expect([one, two, clean].every((note) => allNotes().includes(note))).toBe(true);
});

test("quitting while a draft is never answered: it asks instead, and the note can still be saved", async () => {
  const note = await saved("Hangs");
  write(note, "second");
  const held = hold("saveDraft");
  quits("save");
  jest.useFakeTimers();
  const quitting = windowChrome.control("close");
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
  expect(backend.callsTo("confirmDiscard")).toHaveLength(0);
  jest.advanceTimersByTime(5000);
  jest.useRealTimers();
  await quitting;
  expect(closes()).toBe(1);
  expect(onDisk("Hangs.noter.html")).toContain("second");
  held.release();
});

test("a save that is never answered does not hold the window: with drafts the words are kept and it closes", async () => {
  const note = await saved("Stuck");
  write(note, "second");
  const held = hold("saveFile");
  const save = file.save(note);
  quits("cancel");
  await windowChrome.control("close");
  expect(backend.callsTo("confirmDiscard")).toHaveLength(0);
  expect(closes()).toBe(1);
  expect(readFileSync(join(drafts, draftFiles()[0]!), "utf8")).toContain("second");
  held.release();
  await save;
});

test("without drafts, a save that is never answered gives the window back, and Save as puts the words elsewhere", async () => {
  await changeSettings({ drafts: false });
  try {
    const note = await saved("Stuck too");
    write(note, "second");
    let answer = (_: unknown) => {};
    backend.on("saveFile", () => new Promise((resolve) => (answer = resolve)));
    quits("save");
    jest.useFakeTimers();
    const quitting = windowChrome.control("close");
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
    jest.advanceTimersByTime(10_000);
    await quitting;
    expect(closes()).toBe(0);
    expect(note.dirty).toBe(true);
    expect(toasts().some((text) => text.includes("is still being saved"))).toBe(true);

    const elsewhere = file.saveAs(at("Sub"), "Rescued", undefined, note);
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
    jest.advanceTimersByTime(5000);
    jest.useRealTimers();
    expect(await elsewhere).toBe(true);
    expect(onDisk("Sub/Rescued.noter.html")).toContain("second");
    expect(note.dirty).toBe(false);

    // The first one lands after all: the note stays the file it was saved as since.
    answer({ cancelled: false, path: at("Stuck too.noter.html"), message: "Saved" });
    await turn();
    expect(note.path).toBe(at("Sub/Rescued.noter.html"));
    await windowChrome.control("close");
    expect(closes()).toBe(1);
  } finally {
    await changeSettings({ drafts: true });
  }
});

test("a session that is never written does not hold the window either", async () => {
  setQuittingHook(() => new Promise(() => {}));
  quits("cancel");
  jest.useFakeTimers();
  const quitting = windowChrome.control("close");
  for (let i = 0; i < 30; i += 1) await Promise.resolve();
  jest.advanceTimersByTime(3000);
  jest.useRealTimers();
  await quitting;
  expect(closes()).toBe(1);
  setQuittingHook(async () => {});
});

test("every press of the close button is heard by the shell, one while a question is up too", async () => {
  await changeSettings({ drafts: false });
  try {
    unsaved("Asked");
    const held = hold("confirmDiscard", () => ({ choice: "cancel" }));
    const first = windowChrome.control("close");
    await turn();
    const titles = backend.callsTo("setTitle").length;
    await windowChrome.control("close");
    expect(backend.callsTo("setTitle").length).toBe(titles + 1);
    expect(backend.callsTo("confirmDiscard")).toHaveLength(1);
    held.release();
    await first;
    expect(closes()).toBe(0);
  } finally {
    await changeSettings({ drafts: true });
  }
});

test("a note is being saved only while a save is under way, not while its file moves", async () => {
  const note = await saved("Flag");
  const held = hold("vaultRename");
  const moving = renameFile(note.path!, "Flagged", false);
  await turn();
  expect(isSaving(note)).toBe(false);
  const save = file.save(note);
  expect(isSaving(note)).toBe(true);
  held.release();
  await Promise.all([moving, save]);
  expect(isSaving(note)).toBe(false);
});
