/**
 * Saving under a name that is taken, through the dialogs and the real back
 * end (writenew.ts, docs/adr/0003-writing-files.md): Replace, the free
 * name, Cancel; and the Save as dialog itself: Cancel answers, it stays
 * open until the file is written, its first focus.
 */
import { beforeAll, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { $, backend, boot, click, key, settle, until } from "../../../test/app";
import { hold } from "../../../test/helpers/hold";
import { button, closeDialogs, dialog, dialogsOpen, menuPath, resetShell, toasts, toastWith, topDialog } from "../../../test/helpers/shell";
import { paragraph } from "../../shared/document";
import { file, state, tabs, edit, activeNote, windowChrome } from "../state";
import { changeSettings } from "../settings";

const root = join((globalThis as { __testHome?: string }).__testHome!, "Taken");
const at = (name: string) => join(root, name);
const text = (name: string) => readFileSync(at(name), "utf8");

beforeAll(boot);
beforeEach(async () => {
  await resetShell();
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root, { recursive: true });
  backend.on("listDirectory", ({ path }: { path?: string }) => backend.real("listDirectory", { path: path ?? root }));
});

const write = (words: string) => edit((d) => void d.pages[0]!.blocks.push(paragraph(words)));

/** A new note, with these words, up to pressing Save in the Save as dialog. */
async function saveNew(words: string): Promise<HTMLElement> {
  await file.new();
  write(words);
  menuPath("File", "Save as…");
  const dlg = await dialog("Save note as");
  await until(() => dlg.querySelector(".browser__path")!.textContent === root);
  click(button(dlg, "Save"));
  return dlg;
}

test("two new notes saved under the suggested name: the second asks, and the first note's words stay in its file", async () => {
  await saveNew("first words");
  await until(() => !topDialog());
  const dlg = await saveNew("other words");
  const question = await dialog(/already exists/);
  expect(question.textContent).toContain(root);
  expect(text("Untitled note.noter.html")).toContain("first words");
  // Enter takes the safe way out.
  await until(() => document.activeElement === button(question, "Save as “Untitled note 2.noter.html”"));
  click(button(question, "Save as “Untitled note 2.noter.html”"));
  await until(() => !topDialog());
  expect(dlg.isConnected).toBe(false);
  expect(text("Untitled note.noter.html")).toContain("first words");
  expect(text("Untitled note 2.noter.html")).toContain("other words");
  expect(state.path).toBe(at("Untitled note 2.noter.html"));
  expect(state.dirty).toBe(false);
});

test("Replace puts this note in the file; Cancel goes back to the dialog with nothing written", async () => {
  await saveNew("first words");
  await until(() => !topDialog());
  const dlg = await saveNew("other words");
  click(button(await dialog(/already exists/), "Cancel"));
  await until(() => !button(dlg, "Save").disabled);
  expect(dialogsOpen()).toEqual([dlg]);
  expect(document.activeElement).toBe($("#save-name"));
  expect(text("Untitled note.noter.html")).toContain("first words");
  expect(state.path).toBeNull();
  expect(state.dirty).toBe(true);
  expect(toasts().some((toast) => toast.includes("already exists"))).toBe(false);
  click(button(dlg, "Save"));
  click(button(await dialog(/already exists/), "Replace"));
  await until(() => !topDialog());
  expect(text("Untitled note.noter.html")).toContain("other words");
  expect(existsSync(at("Untitled note 2.noter.html"))).toBe(false);
});

test("the free name taken too before it was chosen: it asks again", async () => {
  await saveNew("first words");
  await until(() => !topDialog());
  await saveNew("other words");
  const question = await dialog(/already exists/);
  await backend.real("saveFileAs", { doc: state.doc, directory: root, filename: "Untitled note 2.noter.html", format: "noter" });
  click(button(question, /^Save as/));
  const again = await dialog(/“Untitled note 2.noter.html” already exists/);
  click(button(again, /^Save as/));
  await until(() => !topDialog());
  expect(state.dirty).toBe(false);
  expect(text(state.path!.slice(root.length + 1))).toContain("other words");
  expect(text("Untitled note.noter.html")).toContain("first words");
});

test("an export under a taken name asks too, and Cancel tells of no error", async () => {
  for (const second of [false, true]) {
    menuPath("File", "Export", "JSON");
    const dlg = await dialog("Export JSON");
    await until(() => dlg.querySelector(".browser__path")!.textContent === root);
    click(button(dlg, "Save"));
    if (!second) await until(() => !topDialog());
  }
  click(button(await dialog(/already exists/), "Cancel"));
  await settle();
  expect(topDialog()!.textContent).toContain("Export JSON");
  click(button(topDialog()!, "Cancel"));
  expect(topDialog()).toBeNull();
});

test("a write that failed leaves the dialog open, to try again", async () => {
  backend.on("saveFileAs", () => ({ cancelled: true, path: null, message: "The disk is full." }));
  const dlg = await saveNew("words");
  await toastWith("The disk is full.");
  await until(() => !button(dlg, "Save").disabled);
  backend.off("saveFileAs");
  click(button(dlg, "Save"));
  await until(() => !topDialog());
  expect(state.path).toBe(at("Untitled note.noter.html"));
});

test("Save pressed twice writes once", async () => {
  const held = hold("saveFileAs");
  const dlg = await saveNew("words");
  key("Enter", {}, dlg.querySelector("#save-name"));
  held.release();
  await until(() => !topDialog());
  expect(backend.callsTo("saveFileAs")).toHaveLength(1);
});

test("Save every open note: Cancel for the one with no file, and the one after it is still written", async () => {
  await saveNew("first");
  await until(() => !topDialog());
  const saved = activeNote();
  write("second words");
  await file.new();
  write("never saved");
  // The never-saved one first.
  const list = tabs.list();
  list.sort((a, b) => Number(!!a.path) - Number(!!b.path));
  const all = file.saveAll();
  click(button(await dialog("Save note as"), "Cancel"));
  await all;
  expect(saved.dirty).toBe(false);
  expect(text("Untitled note.noter.html")).toContain("second words");
});

test("closing the window without drafts, Save, then Cancel: the window stays, and the next press asks again", async () => {
  await changeSettings({ drafts: false });
  try {
    await file.new();
    write("words");
    backend.on("confirmDiscard", () => ({ choice: "save" }));
    backend.on("windowControl", () => ({ maximized: false }));
    for (const press of [1, 2]) {
      const closing = windowChrome.control("close");
      click(button(await dialog("Save note as"), "Cancel"));
      await closing;
      expect(backend.callsTo("confirmDiscard")).toHaveLength(press);
    }
    expect(backend.callsTo("windowControl")).toHaveLength(0);
  } finally {
    await changeSettings({ drafts: true });
  }
});

test("the name has the first focus with its stem picked, also when the folder is listed first; and a label", async () => {
  await file.new();
  menuPath("File", "Save as…");
  const dlg = await dialog("Save note as");
  const name = dlg.querySelector<HTMLInputElement>("#save-name")!;
  // A folder row, before the frame that gives the focus.
  dlg.querySelector(".browser__list")!.prepend(document.createElement("button"));
  await until(() => document.activeElement === name);
  expect(name.value.slice(name.selectionStart!, name.selectionEnd!)).toBe("Untitled note");
  expect(dlg.querySelector('label[for="save-name"]')!.textContent).toBe("File name");
  closeDialogs();
});

test("a template under a taken name asks: Cancel says nothing, a free name keeps both, Replace writes over it", async () => {
  const folder = (await backend.real("listTemplates", {})).folder as string;
  rmSync(folder, { recursive: true, force: true });
  const names = () => readdirSync(folder).sort();
  const template = (name: string) => readFileSync(join(folder, name), "utf8");
  const save = async (words: string) => {
    await file.new();
    write(words);
    menuPath("File", "This note", "Save as a template…");
    const dlg = await dialog("Save as a template");
    dlg.querySelector("input")!.value = "Weekly";
    click(button(dlg, "Save template"));
  };
  await save("first words");
  await toastWith("Saved the template “Weekly”. It is in the gallery under Yours.");
  await save("other words");
  click(button(await dialog(/“Weekly.noter.html” already exists/), "Cancel"));
  await settle();
  expect([names(), toasts().some((toast) => toast.includes("already exists"))]).toEqual([["Weekly.noter.html"], false]);
  await save("other words");
  click(button(await dialog(/already exists/), "Save as “Weekly 2.noter.html”"));
  await toastWith("Saved the template “Weekly 2”. It is in the gallery under Yours.");
  expect(template("Weekly.noter.html")).toContain("first words");
  expect(template("Weekly 2.noter.html")).toContain("other words");
  await save("third words");
  click(button(await dialog(/already exists/), "Replace"));
  await until(() => template("Weekly.noter.html").includes("third words"));
  expect(names()).toEqual(["Weekly 2.noter.html", "Weekly.noter.html"]);
});
