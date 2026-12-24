/**
 * Saves that change a note's format while another one waits or hangs: what
 * is written, where and as what always belong to the same moment
 * (state.ts `file.save`, opennote.ts `saveNote`). The back end is the real
 * one, over the scratch home.
 */
import { afterEach, beforeAll, beforeEach, expect, jest, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { backend } from "../../test/fakes/backend";
import { hold } from "../../test/helpers/hold";
import { plannerOn } from "../../test/helpers/plannerplugin";
import { clearToasts, doc, ensureHosts, page, toasts } from "../../test/helpers/state-group";
import { paragraph, table } from "../shared/document";
import { inTurn } from "./inturn";
import { startBuiltin } from "./plugins/host";
import { activeNote, allNotes, edit, file, setConflictDialog, setSaveBackConfirm, tabs, type Session } from "./state";
import type { SaveFormat } from "../shared/types";

ensureHosts();
const root = join((globalThis as { __testHome?: string }).__testHome!, "Noter");
const at = (name: string) => join(root, name);
const turn = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms));
const ENDING: Record<string, string> = { docx: ".docx", csv: ".csv", noter: ".noter.html" };

/** What a file is, by how it begins. */
function kindOf(name: string): string {
  if (!existsSync(at(name))) return "none";
  const text = readFileSync(at(name), "latin1");
  return text.startsWith("PK") ? "docx" : /^<!doctype html/i.test(text) ? "noter" : text.startsWith("<?xml") ? "mspdi" : "csv";
}

beforeAll(async () => {
  for (const id of ["word", "csv"]) await startBuiltin(id);
  await plannerOn();
});

beforeEach(() => {
  rmSync(root, { recursive: true, force: true });
  mkdirSync(at("Sub"), { recursive: true });
});

afterEach(async () => {
  jest.useRealTimers();
  clock.__noterTurnLimit = limit;
  setSaveBackConfirm(async () => "save");
  backend.reset();
  for (const note of [...allNotes()]) {
    note.dirty = false;
    await tabs.close(note.id);
  }
  await backend.idle();
  clearToasts();
});

function write(words: string): void {
  edit((d) => void d.pages[0]!.blocks.push(paragraph(words)));
}

async function savedAs(name: string, format: SaveFormat): Promise<Session> {
  file.openDoc(doc([page("P")], "N"));
  edit((d) => void d.pages[0]!.blocks.push(paragraph("precious"), table(2, 2)));
  expect(await file.saveAs(root, name, format)).toBe(true);
  return activeNote();
}

/** Lets what is under way get as far as it can: a pretended clock stops every timer, never a read. */
async function settled(): Promise<void> {
  for (let i = 0; i < 40; i += 1) await readFile(import.meta.path);
}

/** A turn waits longer than the tests' alarm allows here: behind a disk that hangs. */
const clock = globalThis as { __noterTurnLimit?: number };
const limit = clock.__noterTurnLimit;

/** `ms` pass on the pretended clock. */
async function late(ms: number): Promise<void> {
  await settled();
  jest.advanceTimersByTime(ms);
  await settled();
}

for (const [from, to] of [["docx", "csv"], ["docx", "noter"], ["noter", "docx"], ["csv", "docx"]] as const) {
  test(`Ctrl S while a Save as from ${from} to ${to} is being written: each file is what its name says`, async () => {
    const note = await savedAs("A", from);
    const held = hold("saveFileAs");
    const first = file.saveAs(root, "B", to, note);
    await turn();
    const second = file.save(note);
    await turn();
    write("more");
    held.release();
    expect(await Promise.all([first, second])).toEqual([true, true]);
    expect([note.path, note.format, note.dirty]).toEqual([at(`B${ENDING[to]}`), to, false]);
    expect(kindOf(`A${ENDING[from]}`)).toBe(from);
    expect(kindOf(`B${ENDING[to]}`)).toBe(to);
  });
}

test("the other order: a Save as after a save that is being written", async () => {
  const note = await savedAs("A", "docx");
  write("more");
  const held = hold("saveFile");
  const first = file.save(note);
  await turn();
  const second = file.saveAs(root, "B", "csv", note);
  held.release();
  expect(await Promise.all([first, second])).toEqual([true, true]);
  expect([note.path, note.format, note.dirty]).toEqual([at("B.csv"), "csv", false]);
  expect([kindOf("A.docx"), kindOf("B.csv")]).toEqual(["docx", "csv"]);
});

test("a file and format the note took while its save waited are asked about before anything is written", async () => {
  const note = await savedAs("A", "noter");
  write("more");
  writeFileSync(at("C.csv"), "a,b\n1,2\n");
  const asked: string[] = [];
  setSaveBackConfirm(async (_type, path) => (asked.push(path), "cancel"));
  let release = () => {};
  const busy = inTurn(note, () => new Promise<void>((resolve) => (release = resolve)));
  const save = file.save(note);
  await turn();
  note.path = at("C.csv");
  note.format = "csv";
  release();
  await busy;
  expect(await save).toBe(false);
  expect(asked).toEqual([at("C.csv")]);
  expect(readFileSync(at("C.csv"), "utf8")).toBe("a,b\n1,2\n");
  expect(note.dirty).toBe(true);
});

test("a Save as that lands after a later one changes nothing of the note", async () => {
  file.openDoc(doc([page("P")], "N"));
  write("precious words");
  const note = activeNote();
  let release = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  let calls = 0;
  backend.on("saveFileAs", async (params) => {
    if ((calls += 1) === 1) await gate;
    return backend.real("saveFileAs", params);
  });
  jest.useFakeTimers();
  const first = file.saveAs(root, "Plan", "docx", note);
  await late(11000);
  expect(await first).toBe(false);
  // Under a new name it waits for the one that hangs only so long.
  const second = file.saveAs(root, "Note", "noter", note);
  await late(6000);
  jest.useRealTimers();
  expect(await second).toBe(true);
  release();
  await backend.idle();
  await turn(50);
  expect(kindOf("Plan.docx")).toBe("docx");
  expect([note.path, note.format, note.saveBackAgreed, note.dirty]).toEqual([at("Note.noter.html"), "noter", undefined, false]);
  write("more words");
  expect(await file.save(note)).toBe(true);
  expect(kindOf("Note.noter.html")).toBe("noter");
  expect(readFileSync(at("Note.noter.html"), "utf8")).toContain("precious words");
});

test("a save that fails late says nothing when its words were saved since", async () => {
  const note = await savedAs("A", "noter");
  write("more");
  const held = hold("saveFile", () => ({ cancelled: true, path: null, message: "" }));
  jest.useFakeTimers();
  const first = file.save(note);
  await late(11000);
  expect(await first).toBe(false);
  // Under a new name it waits for the one that hangs only so long.
  const second = file.saveAs(root, "B", "noter", note);
  await late(6000);
  jest.useRealTimers();
  expect(await second).toBe(true);
  clearToasts();
  held.release();
  await turn(20);
  expect(toasts().join()).not.toContain("was not saved");
});

test("Replace is about the file it asked about: another one the note moved to meanwhile is asked about too", async () => {
  const note = await savedAs("A", "noter");
  writeFileSync(at("A.noter.html"), "somebody else's");
  writeFileSync(at("Other.noter.html"), "another file");
  write("mine");
  let asked = 0;
  setConflictDialog(async () => {
    asked += 1;
    if (asked > 1) return "cancel";
    note.path = at("Other.noter.html");
    return "over";
  }, async () => {});
  expect(await file.save(note)).toBe(false);
  setConflictDialog(async () => "cancel", async () => {});
  expect(asked).toBe(2);
  expect(readFileSync(at("A.noter.html"), "utf8")).toBe("somebody else's");
  expect(readFileSync(at("Other.noter.html"), "utf8")).toBe("another file");
});

for (const name of ["A", "B"]) {
  test(`a save that waits while a Save as goes beside it, to ${name === "A" ? "the same file" : "another"}: its words count, and no conflict is asked about`, async () => {
    const note = await savedAs("A", "noter");
    write("one");
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    let calls = 0;
    backend.on("saveFile", async (params) => {
      if ((calls += 1) > 1) return backend.real("saveFile", params);
      await gate;
      return { cancelled: true, path: null, message: "EIO" };
    });
    clock.__noterTurnLimit = 0;
    // Over its own file it is asked about, and replaced.
    backend.on("saveFileAs", (params) => backend.real("saveFileAs", { ...params, overwrite: true }));
    jest.useFakeTimers();
    const first = file.save(note);
    await settled();
    const second = file.save(note);
    await settled();
    const beside = file.saveAs(root, name, "noter", note);
    await late(6000);
    jest.useRealTimers();
    expect(await beside).toBe(true);
    write("two");
    release();
    expect([await first, await second]).toEqual([false, true]);
    expect([note.path, note.dirty]).toEqual([at(`${name}.noter.html`), false]);
    expect(readFileSync(note.path!, "utf8")).toContain("two");
    let asked = 0;
    setConflictDialog(async () => ((asked += 1), "cancel"), async () => {});
    write("three");
    expect(await file.save(note)).toBe(true);
    expect(asked).toBe(0);
  });
}

test("a save that began before a Save as and lands after it does not take the note back", async () => {
  const note = await savedAs("A", "noter");
  write("one");
  const held = hold("saveFile");
  jest.useFakeTimers();
  const first = file.save(note);
  await settled();
  const beside = file.saveAs(root, "B", "noter", note);
  await late(6000);
  jest.useRealTimers();
  expect(await beside).toBe(true);
  held.release();
  await first;
  expect([note.path, note.dirty]).toEqual([at("B.noter.html"), false]);
});

test("a save overtaken by another write to its file: the note's own is no news, any other is asked about", async () => {
  for (const own of [true, false]) {
    const note = await savedAs(own ? "Own" : "Other", "noter");
    const path = note.path!;
    write("mine");
    let asked = 0;
    setConflictDialog(async () => ((asked += 1), "cancel"), async () => {});
    let calls = 0;
    backend.on("saveFile", async (params) => {
      if ((calls += 1) > 1) return backend.real("saveFile", params);
      if (!own) writeFileSync(path, readFileSync(path, "utf8").replace("precious", "replaced in the file"));
      return { cancelled: true, path: null, message: "A newer version was written to this file meanwhile.", overtaken: true };
    });
    expect(await file.save(note)).toBe(own);
    expect(asked).toBe(own ? 0 : 1);
    expect(note.dirty).toBe(!own);
    expect(readFileSync(path, "utf8")).toContain(own ? "mine" : "replaced in the file");
    setConflictDialog(async () => "cancel", async () => {});
    backend.reset();
  }
});
