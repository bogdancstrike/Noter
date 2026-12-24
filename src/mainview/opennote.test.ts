/**
 * An open note's rules, through state.ts's requests: a save finishes on
 * the note it started from, undo tells every listener, and a note that is
 * not in front is changed with its own undo step.
 */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { emptyDoc, paragraph } from "../shared/document";
import { backend } from "../../test/fakes/backend";
import { doc, ensureHosts, page } from "../../test/helpers/state-group";
import { changeNote, newSession, noteMoved, redoNote, rereadNote, revertNote, saveNote, undoNote, type Session } from "./opennote";
import { activeNote, edit, file, onNoteChange, redo, state, tabs, undo } from "./state";

ensureHosts();

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));
const add = (text: string) => edit((d) => void d.pages[0]!.blocks.push(paragraph(text)));

function open(title: string): Session {
  file.openDoc(doc([page(title)], title), `/n/${title}.noter.html`);
  return activeNote();
}

/** Saves wait here until `go`; what was sent, in order. */
function slowSaves(): { sent: { path: string | null; text: string }[]; go: () => void } {
  const sent: { path: string | null; text: string }[] = [];
  const waiting: (() => void)[] = [];
  let open = false;
  const answer = async (p: { path?: string | null; doc: unknown }, path: string | null) => {
    sent.push({ path, text: JSON.stringify(p.doc) });
    if (!open) await new Promise<void>((resolve) => waiting.push(resolve));
    return { cancelled: false, path: path ?? "/n/chosen.noter.html", message: "ok" };
  };
  backend.on("saveFile", (p) => answer(p, p.path));
  backend.on("saveFileAs", (p) => answer(p, null));
  return {
    sent,
    go: () => {
      open = true;
      for (const resolve of waiting.splice(0)) resolve();
    },
  };
}

beforeEach(async () => {
  backend.on("confirmDiscard", () => ({ choice: "discard" }));
  for (const note of [...tabs.list()]) await tabs.close(note.id);
});
afterEach(() => backend.reset());

test("switching tabs during a save: the note that was saved is the one marked saved, and the other keeps its file", async () => {
  const a = open("A");
  add("a's words");
  const b = open("B");
  add("b's words");
  tabs.select(a.id);
  const saves = slowSaves();
  const saving = file.save();
  await tick();
  tabs.select(b.id);
  saves.go();
  expect(await saving).toBe(true);
  expect([a.path, a.dirty]).toEqual(["/n/A.noter.html", false]);
  expect([b.path, b.dirty]).toEqual(["/n/B.noter.html", true]);
  await file.save();
  expect(saves.sent.map((entry) => entry.path)).toEqual(["/n/A.noter.html", "/n/B.noter.html"]);
});

test("the same for Save as", async () => {
  const a = open("A");
  add("a's words");
  const b = open("B");
  tabs.select(a.id);
  const saves = slowSaves();
  const saving = file.saveAs("/n", "chosen");
  await tick();
  tabs.select(b.id);
  saves.go();
  await saving;
  expect([a.path, a.dirty]).toEqual(["/n/chosen.noter.html", false]);
  expect(b.path).toBe("/n/B.noter.html");
});

test("what is typed while a save runs stays unsaved, and Discard goes back to what was written", async () => {
  const note = open("A");
  add("sent");
  const saves = slowSaves();
  const saving = file.save();
  await tick();
  add("typed late");
  saves.go();
  await saving;
  expect(saves.sent[0]!.text).not.toContain("typed late");
  expect(note.dirty).toBe(true);
  expect(note.original).toContain("sent");
  expect(note.original).not.toContain("typed late");
  file.revert();
  expect(note.dirty).toBe(false);
});

test("two saves of one note are written one after the other", async () => {
  const note = open("A");
  add("one");
  const saves = slowSaves();
  const first = file.save();
  await tick();
  add("two");
  const second = file.save();
  await tick();
  expect(saves.sent).toHaveLength(1);
  saves.go();
  await Promise.all([first, second]);
  expect(saves.sent).toHaveLength(2);
  expect(saves.sent[1]!.text).toContain("two");
  expect(note.dirty).toBe(false);
});

test("a failed save leaves the note unsaved and the next one still runs", async () => {
  const note = open("A");
  add("x");
  backend.on("saveFile", () => {
    throw new Error("disk full");
  });
  await expect(file.save()).rejects.toThrow("disk full");
  expect(note.dirty).toBe(true);
  backend.on("saveFile", (p) => ({ cancelled: false, path: p.path, message: "ok" }));
  expect(await file.save()).toBe(true);
  expect(note.dirty).toBe(false);
});

test("closing a tab: words typed while its save runs keep it open", async () => {
  const note = open("A");
  add("x");
  backend.on("confirmDiscard", () => ({ choice: "save" }));
  const saves = slowSaves();
  const closing = tabs.close(note.id);
  await tick();
  add("late");
  saves.go();
  expect(await closing).toBe(false);
  expect(tabs.list()).toContain(note);
});

test("undo, redo and Discard changes tell the listeners, as an edit does", () => {
  open("A");
  const heard: Session[] = [];
  onNoteChange((note) => heard.push(note));
  add("x");
  undo();
  redo();
  file.revert();
  expect(heard).toHaveLength(4);
});

test("a note that is not in front changes with an undo step of its own, and the one in front stays there", () => {
  const a = open("A");
  const b = open("B");
  const heard: Session[] = [];
  onNoteChange((note) => heard.push(note));
  changeNote(a, (d) => void (d.title = "Changed"));
  expect(activeNote()).toBe(b);
  expect([a.doc.title, a.dirty, a.past.length]).toEqual(["Changed", true, 1]);
  expect(b.dirty).toBe(false);
  expect(heard).toEqual([a]);
  tabs.select(a.id);
  undo();
  expect(state.doc.title).toBe("A");
  expect(a.dirty).toBe(false);
});

test("opening a file that is already open with unsaved changes keeps them", async () => {
  const a = open("A");
  add("not saved yet");
  open("B");
  file.openDoc(doc([page("A")], "A"), "/n/A.noter.html");
  expect(activeNote()).toBe(a);
  expect(a.dirty).toBe(true);
  expect(JSON.stringify(a.doc)).toContain("not saved yet");
});

test("only opennote.ts writes a note's history and saved state", () => {
  for (const name of ["inspector", "sequenceview", "baseview", "editor", "canvaspage", "kanban", "replaceacross"]) {
    expect(readFileSync(join(import.meta.dir, `${name}.ts`), "utf8")).not.toMatch(/\.dirty = |\.revision \+= |\.past\.push/);
  }
});

test("a note whose file went is unsaved until it is saved, whatever is undone or discarded; one whose file moved is as it was", async () => {
  const note = newSession(emptyDoc("T"), "/t");
  const heard: (string | null)[] = [];
  const stop = onNoteChange((changed) => heard.push(changed.path));
  noteMoved(note, "/u");
  expect([note.path, note.dirty]).toEqual(["/u", false]);
  noteMoved(note, null);
  expect([note.path, note.dirty]).toEqual([null, true]);
  expect(heard).toEqual(["/u", null]);
  changeNote(note, (doc) => void (doc.title = "Other"));
  undoNote(note);
  expect(note.dirty).toBe(true);
  revertNote(note);
  expect([note.doc.title, note.dirty]).toEqual(["T", true]);
  rereadNote(note, () => {});
  redoNote(note);
  undoNote(note);
  expect(note.dirty).toBe(true);
  await saveNote(note, async () => ({ path: "/v", format: "noter" }));
  expect(note.dirty).toBe(false);
  stop();
});
