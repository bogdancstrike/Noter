/**
 * The tasks of every note (vaulttasks.ts), in the app over the Rust back
 * end and real files: read, marked, added, and never over a version that
 * was not read. The view over them is plugins/tasks.
 */
import { beforeAll, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { boot, until } from "../../../test/app";
import { seedVault, toasts } from "../../../test/helpers/explorer";
import { emptyDoc, list, newPage, paragraph } from "../../shared/document";
import { addCard, boardBlock } from "../../shared/kanban";
import { fromHtml, toHtml } from "../../shared/serialize";
import type { NoterDoc } from "../../shared/types";
import { workOf } from "../../shared/worklist";
import { activeNote, file, state, tabs } from "../state";
import { vaultApi } from "../vaulttasks";

let root = "";
const at = (rel: string) => join(root, rel);
const onDisk = (rel: string) => workOf(fromHtml(readFileSync(at(rel), "utf8"))!, { path: null, noteId: "" }, "", rel === "Tasks.noter.html").map((item) => [item.text, item.done]);
const find = (text: string) => vaultApi.tasks().find((item) => item.text === text)!;
const texts = () => vaultApi.tasks().map((item) => item.text);

function note(title: string, ...todos: string[]): NoterDoc {
  const doc = emptyDoc(title);
  doc.pages = [newPage("Page", [paragraph("words"), list("todo", todos)])];
  return doc;
}

beforeAll(async () => {
  const board = boardBlock("Launch", ["To do", "Done"]);
  addCard(board, board.columns[0]!.id, "ship it").deadline = "2026-12-01";
  const dated = emptyDoc("Launch");
  dated.pages = [newPage("Board", [board])];
  root = seedVault({
    "Home.noter.html": toHtml(note("Home", "fix the tap", "paint")),
    "Work/Launch.noter.html": toHtml(dated),
    "Shop.md": "# Shop\n\n- [ ] milk\n- [ ] bread\n",
    "Plain.noter.html": toHtml(emptyDoc("Plain")),
    "Broken.noter.html": '<script id="noter-document">{"todo" broken</script>',
  });
  await boot();
  await vaultApi.readTasks();
});

test("every saved note's, one that does not read left out", async () => {
  expect(texts()).toEqual(expect.arrayContaining(["fix the tap", "paint", "ship it", "milk", "bread"]));
  // Nothing changed: nothing is sent again, and nothing is new.
  expect(await vaultApi.readTasks()).toBe(false);
});

test("ticked in a note that is not open, it is in the file; the note is neither opened nor made recent", async () => {
  const open = tabs.list().length;
  expect(await vaultApi.setTask(find("fix the tap"), true)).toBe(true);
  expect(onDisk("Home.noter.html")).toEqual([["fix the tap", true], ["paint", false]]);
  expect(find("fix the tap").done).toBe(true);
  // One after the other, without a reading in between.
  expect(await Promise.all([vaultApi.setTask(find("paint"), true), vaultApi.setTask(find("fix the tap"), false)])).toEqual([true, true]);
  expect(onDisk("Home.noter.html")).toEqual([["fix the tap", false], ["paint", true]]);
  expect(tabs.list().length).toBe(open);
  expect(state.recent).not.toContain(at("Home.noter.html"));
});

test("a card goes to its board's last column; a Markdown file changes by one character", async () => {
  await vaultApi.setTask(find("ship it"), true);
  expect(onDisk("Work/Launch.noter.html")).toEqual([["ship it", true]]);
  await vaultApi.setTask(find("bread"), true);
  expect(readFileSync(at("Shop.md"), "utf8")).toBe("# Shop\n\n- [ ] milk\n- [x] bread\n");
});

test("a file that changed since it was read is not written over: the person is told, and the list is as the file", async () => {
  const stale = find("paint");
  const theirs = toHtml(note("Home", "theirs"));
  writeFileSync(at("Home.noter.html"), theirs);
  expect(await vaultApi.setTask(stale, false)).toBe(false);
  expect(readFileSync(at("Home.noter.html"), "utf8")).toBe(theirs);
  expect(toasts().join()).toContain("changed on disk meanwhile");
  await until(() => texts().includes("theirs") && !texts().includes("paint"));
});

test("an open note's are those on screen; ticked, it is one undo step, saved when nothing else was unsaved", async () => {
  await file.open(at("Home.noter.html"));
  const session = activeNote();
  expect(texts().filter((text) => text === "theirs")).toHaveLength(1);
  const steps = session.past.length;
  expect(await vaultApi.setTask(find("theirs"), true)).toBe(true);
  expect(session.past.length).toBe(steps + 1);
  expect(session.dirty).toBe(false);
  expect(onDisk("Home.noter.html")).toEqual([["theirs", true]]);

  // With changes of the person's own unsaved, the tick waits with them for their save.
  const { edit } = await import("../state");
  edit((doc) => void (doc.pages[0]!.title = "Mine"));
  await vaultApi.setTask(find("theirs"), false);
  expect(session.dirty).toBe(true);
  expect(find("theirs").done).toBe(false);
  expect(onDisk("Home.noter.html")).toEqual([["theirs", true]]);
});

test("one gone from the open note is not a step of its undo", async () => {
  const session = activeNote();
  const steps = session.past.length;
  expect(await vaultApi.setTask({ ...find("theirs"), itemId: "gone" }, true)).toBe(false);
  expect(session.past.length).toBe(steps);
});

test("a task added goes to the note Tasks, made for the first one and saved at once", async () => {
  expect(existsSync(at("Tasks.noter.html"))).toBe(false);
  expect(await vaultApi.addTask("buy <milk>")).toBe(true);
  expect(await vaultApi.addTask("call Ada")).toBe(true);
  expect(onDisk("Tasks.noter.html")).toEqual([["buy <milk>", false], ["call Ada", false]]);
  expect(find("call Ada").noteTitle).toBe("Tasks");
  expect(await vaultApi.addTask("   ")).toBe(false);
  // Open, it is added there.
  await file.open(at("Tasks.noter.html"));
  await vaultApi.addTask("third");
  expect(onDisk("Tasks.noter.html").map(([text]) => text)).toEqual(["buy <milk>", "call Ada", "third"]);
  await tabs.close(activeNote().id);
});

test("a task added is moved, changed, deleted and put back in its file", async () => {
  expect(await vaultApi.addTask("draft", { status: "doing", deadline: "2027-01-05" })).toBe(true);
  expect(find("draft")).toMatchObject({ own: true, status: "doing", deadline: "2027-01-05" });
  expect(await vaultApi.changeTask(find("draft"), { text: "final", status: "done", deadline: null })).toBe(true);
  expect(find("final")).toMatchObject({ status: "done", deadline: null });
  const back = await vaultApi.removeTask(find("final"));
  expect(find("final")).toBeUndefined();
  expect(readFileSync(at("Tasks.noter.html"), "utf8")).not.toContain("final");
  expect(await back!()).toBe(true);
  expect(find("final").status).toBe("done");
  expect(readFileSync(at("Tasks.noter.html"), "utf8")).toContain("final");
});

test("the only task of a note, deleted, is put back though the note is listed no more", async () => {
  const board = boardBlock("Solo", ["To do", "Done"]);
  addCard(board, board.columns[0]!.id, "alone").deadline = "2026-12-05";
  const doc = emptyDoc("Solo");
  doc.pages = [newPage("Board", [board])];
  writeFileSync(at("Solo.noter.html"), toHtml(doc));
  await vaultApi.readTasks();
  const back = await vaultApi.removeTask(find("alone"));
  await vaultApi.readTasks();
  expect(onDisk("Solo.noter.html")).toEqual([]);
  expect(await back!()).toBe(true);
  expect(find("alone")).toBeDefined();
  expect(onDisk("Solo.noter.html")).toEqual([["alone", false]]);

  // The file is another now: nothing is written, and it is said.
  const again = await vaultApi.removeTask(find("alone"));
  const theirs = toHtml(note("Solo", "theirs too"));
  writeFileSync(at("Solo.noter.html"), theirs);
  expect(await again!()).toBe(false);
  expect(toasts().join()).toContain("could not be put back");
  expect(readFileSync(at("Solo.noter.html"), "utf8")).toBe(theirs);
});

test("with a view over the note, Delete leaves the blocks picked in it", async () => {
  const { blockRange } = await import("../state");
  const { openViewPanel, closeViewPanel, registerViewType } = await import("../plugins/views");
  await file.open(at("Plain.noter.html"));
  const { edit } = await import("../state");
  edit((doc) => void (doc.pages[0]!.blocks = [paragraph("keep"), paragraph("me")]));
  const ids = state.doc.pages[0]!.blocks.map((block) => block.id);
  blockRange.set(ids[0]!, ids[0]!);
  const gone = registerViewType({ id: "test.over", title: "Over", initialState: () => null, render() {}, failed() {} });
  openViewPanel("test.over");
  document.querySelector<HTMLElement>(".view-panel .view__body")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true, cancelable: true }));
  expect(state.doc.pages[0]!.blocks.map((block) => block.id)).toEqual(ids);
  closeViewPanel();
  gone();
  document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true, cancelable: true }));
  expect(state.doc.pages[0]!.blocks.map((block) => block.id)).not.toEqual(ids);
});

test("what a to-do or a Markdown file cannot hold is refused, with the reason", async () => {
  const milk = readFileSync(at("Shop.md"), "utf8");
  expect(await vaultApi.changeTask(find("milk"), { status: "doing" })).toBe(false);
  expect(toasts().join()).toContain("open or done");
  expect(await vaultApi.removeTask(find("milk"))).toBeNull();
  expect(toasts().join()).toContain("can only be ticked here");
  expect(readFileSync(at("Shop.md"), "utf8")).toBe(milk);
});

test("another vault, the same tasks: they are the person's, not the folder's", async () => {
  const { changeSettings, settings } = await import("../settings");
  const was = settings().vaultFolder;
  await changeSettings({ vaultFolder: at("Work") });
  await vaultApi.readTasks();
  expect(await vaultApi.addTask("anywhere")).toBe(true);
  expect(existsSync(at("Work/Tasks.noter.html"))).toBe(false);
  expect(readFileSync(at("Tasks.noter.html"), "utf8")).toContain("anywhere");
  await changeSettings({ vaultFolder: was });
});

test("a note Tasks that does not read is left as it is", async () => {
  writeFileSync(at("Tasks.noter.html"), "not a note");
  expect(await vaultApi.addTask("lost?")).toBe(false);
  expect(readFileSync(at("Tasks.noter.html"), "utf8")).toBe("not a note");
  expect(toasts().join()).toContain("could not be read");
});

test("shown, its note opens at it", async () => {
  await vaultApi.showTask(find("ship it"));
  expect(activeNote().path).toBe(at("Work/Launch.noter.html"));
});
