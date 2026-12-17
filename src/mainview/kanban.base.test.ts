import { afterEach, beforeAll, expect, test } from "bun:test";
import { $, $$, backend, boot, click, contextMenu, key, settle, type, until } from "../../test/app";
import { blockEl, chooseMenu, dialogButton, openPages, topDialog, toasts } from "../../test/helpers/blockviews";
import { baseBlock, findBlock, image, list, newPage, pageById } from "../shared/document";
import { propertyOf } from "../shared/properties";
import type { BaseBlock, DocPage } from "../shared/types";
import { prepareBaseBoard } from "./kanban";
import { edit, state } from "./state";

beforeAll(boot);

afterEach(() => {
  for (const pop of $$(".pop")) pop.remove();
  for (let i = 0; i < 6 && topDialog(); i++) key("Escape", {}, document.body);
  backend.reset();
});

function child(title: string, status: string | null, extra: Partial<DocPage> = {}): DocPage {
  const page = newPage(title, undefined, "content", 1);
  if (status !== null) page.properties.push({ key: "status", type: "text", value: status });
  return Object.assign(page, extra);
}

function liveBase(id: string): BaseBlock {
  const site = findBlock(state.doc, id);
  if (!site || site.block.kind !== "base") throw new Error("base gone");
  return site.block;
}

const page = (id: string) => pageById(state.doc, id)!;
/** The page's status; taken off is "" or no property at all. */
const status = (id: string) => propertyOf(page(id), "status")?.value || null;
const columnTitles = (base: BaseBlock) => $$(".kb-col__title", blockEl(base.id)).map((el) => el.textContent);
const col = (base: BaseBlock, title: string) => $$(".kb-col", blockEl(base.id)).find((el) => el.querySelector(".kb-col__title")?.textContent === title)!;
const card = (title: string) => $$(".kb-card").find((el) => el.querySelector(".kb-card__title")?.textContent === title)!;

/** A host page with a base as a board over its sub-pages. */
async function boardOf(children: DocPage[], patch: Partial<BaseBlock> = {}): Promise<{ base: BaseBlock; host: DocPage }> {
  const base = baseBlock({ title: "Tasks", view: "board", groupBy: "status", ...patch });
  const host = newPage("Host", [base]);
  await openPages([host, ...children]);
  return { base, host };
}

test("switching a base to its board groups by status and starts with TO DO, IN PROGRESS, DONE", async () => {
  const base = baseBlock({ title: "Tasks" });
  const host = newPage("Host", [base]);
  await openPages([host]);
  click($$(".base__seg button", blockEl(base.id)).find((b) => b.textContent === "Board")!);
  await settle();
  expect(liveBase(base.id).groupBy).toBe("status");
  expect(liveBase(base.id).boardColumns).toEqual(["TO DO", "IN PROGRESS", "DONE"]);
  expect(columnTitles(base)).toEqual(["TO DO", "IN PROGRESS", "DONE"]);
  // A board that already has columns keeps them.
  const again = liveBase(base.id);
  prepareBaseBoard(again, host.id);
  expect(again.boardColumns).toEqual(["TO DO", "IN PROGRESS", "DONE"]);
});

test("a page's card shows its deadline, tags, to-dos, pictures and comments", async () => {
  const todo = list("todo", ["one", "two", " "]);
  todo.items[0]!.done = true;
  const rich = child("Rich", "Doing", {
    blocks: [todo, image("data:image/png;base64,AA", "pic"), image("", "")],
    comments: [{ id: "c", text: "hey", at: "2020-01-01T00:00:00Z" }],
  });
  rich.properties.push({ key: "due", type: "date", value: "2001-01-01" }, { key: "labels", type: "text", value: "red, blue" });
  const { base } = await boardOf([rich, child("Plain", null), child("", "Doing")]);
  expect(columnTitles(base)).toEqual(["No status", "Doing"]);
  const fixed = col(base, "No status");
  expect(fixed.classList.contains("kb-col--fixed")).toBe(true);
  expect(fixed.querySelector(".kb-col__menu")).toBeNull();
  expect(fixed.querySelector(".kb-col__addbtn")).toBeNull();
  expect(card("Rich").getAttribute("aria-label")).toBe(
    "Rich, overdue, due 2001-01-01, 1 of 2 subtasks done, 1 comment, 1 attachment, labels red, blue",
  );
  expect(card("Rich").getAttribute("aria-roledescription")).toBe("page");
  expect(card("Untitled page")).toBeDefined();
  expect($(".kb__field select", blockEl(base.id)).getAttribute("aria-label")).toBe("Columns by property");
});

test("moving a card writes the page's status; into No status takes it off", async () => {
  const a = child("A", null);
  const b = child("B", "Doing");
  const { base } = await boardOf([a, b, child("C", null)]);
  card("A").focus();
  key("ArrowRight", { ctrl: true }, card("A"));
  await settle();
  expect(status(a.id)).toBe("Doing");
  key("ArrowLeft", { ctrl: true }, card("B"));
  await settle();
  expect(status(b.id)).toBeNull();
  // A base's order is its sort: Ctrl ↓ does nothing, and the menu offers no Move up.
  key("ArrowDown", { ctrl: true }, card("A"));
  contextMenu(card("A"));
  expect($$(".pop .pop__label").some((el) => el.textContent === "Move up")).toBe(false);
  // The right-click menu can move a card back to "No status" too (its column id is "").
  chooseMenu("Move to No status");
  await settle();
  expect(status(a.id)).toBeNull();
  void base;
});

test("a drop in its own column changes nothing", async () => {
  const a = child("A", "Doing");
  const { base } = await boardOf([a, child("B", "Doing")]);
  const original = document.elementFromPoint;
  document.elementFromPoint = () => col(base, "Doing");
  try {
    const before = JSON.stringify(state.doc);
    card("A").dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: 0, clientY: 0 }));
    window.dispatchEvent(new MouseEvent("pointermove", { clientX: 40, clientY: 40 }));
    window.dispatchEvent(new MouseEvent("pointerup", { clientX: 40, clientY: 40 }));
    await settle();
    expect(JSON.stringify(state.doc)).toBe(before);
  } finally {
    document.elementFromPoint = original;
  }
});

test("New page in a column adds a sub-page with that status", async () => {
  const { base, host } = await boardOf([child("A", "Doing"), child("Deep", "Doing", { level: 2 })]);
  click($(".kb-col__addbtn", col(base, "Doing")));
  const input = $(".kb-col__addinput", col(base, "Doing")) as HTMLInputElement;
  expect(input.placeholder).toBe("Page title…");
  input.value = "Fresh";
  key("Enter", {}, input);
  await settle();
  const at = state.doc.pages.findIndex((p) => p.title === "Fresh");
  const made = state.doc.pages[at]!;
  expect(made.level).toBe(host.level + 1);
  expect(state.doc.pages[at - 1]!.title).toBe("Deep"); // after the whole branch
  expect(status(made.id)).toBe("Doing");
});

test("with the whole note in scope, a new page goes at the end of the note", async () => {
  const { base } = await boardOf([child("A", "Doing")], { source: { scope: "note", pageId: null } });
  click($(".kb-col__addbtn", col(base, "Doing")));
  const input = $(".kb-col__addinput", col(base, "Doing")) as HTMLInputElement;
  input.value = "Last one";
  key("Enter", {}, input);
  await settle();
  expect(state.doc.pages.at(-1)!.title).toBe("Last one");
  expect(state.doc.pages.at(-1)!.level).toBe(0);
});

test("columns of a base: add (not twice), rename, move and delete, asking when pages have the value", async () => {
  const a = child("A", "Doing");
  const { base } = await boardOf([a]);
  const ask = (name: string) => {
    const input = $(".kb-ask", topDialog()!) as HTMLInputElement;
    input.value = name;
    click(dialogButton(/^(Add|Rename)$/));
  };

  click($(".kb__addcol button", blockEl(base.id)));
  ask("Review");
  await settle();
  expect(liveBase(base.id).boardColumns).toEqual(["Doing", "Review"]);
  click($(".kb__addcol button", blockEl(base.id)));
  ask("review");
  await settle();
  expect(liveBase(base.id).boardColumns).toEqual(["Doing", "Review"]);

  // Renaming an empty column: at once.
  click($(".kb-col__menu", col(base, "Review")));
  chooseMenu("Rename…");
  ask("Checked");
  await settle();
  expect(liveBase(base.id).boardColumns).toEqual(["Doing", "Checked"]);

  // Renaming one with pages asks, then renames the value on them.
  click($(".kb-col__menu", col(base, "Doing")));
  chooseMenu("Rename…");
  ask("Active");
  expect(topDialog()!.textContent).toContain("Rename “Doing” to “Active”? This changes status on 1 page.");
  click(dialogButton("Rename"));
  await settle();
  expect(status(a.id)).toBe("Active");
  expect(liveBase(base.id).boardColumns).toEqual(["Active", "Checked"]);

  // Move right, then to the front again by Move left.
  click($(".kb-col__menu", col(base, "Active")));
  chooseMenu("Move right");
  await settle();
  expect(liveBase(base.id).boardColumns).toEqual(["Checked", "Active"]);
  click($(".kb-col__menu", col(base, "Active")));
  chooseMenu("Move left");
  await settle();
  expect(liveBase(base.id).boardColumns).toEqual(["Active", "Checked"]);

  // Delete an empty column: at once.
  click($(".kb-col__menu", col(base, "Checked")));
  chooseMenu("Delete column…");
  await settle();
  expect(liveBase(base.id).boardColumns).toEqual(["Active"]);

  // Delete one with pages: asks, then the pages lose the value.
  click($(".kb-col__menu", col(base, "Active")));
  chooseMenu("Delete column…");
  expect(topDialog()!.textContent).toContain("Its 1 page lose their status and move to “No status”");
  click(dialogButton("Delete column"));
  await settle();
  expect(status(a.id)).toBeNull();
  expect(liveBase(base.id).boardColumns).toEqual([]);
});

test("dragging a base's column moves it, and a missing column to move before puts it last", async () => {
  const { base } = await boardOf([child("A", "One"), child("B", "Two"), child("C", "Three")]);
  edit(() => void (liveBase(base.id).boardColumns = ["One", "Two", "Three"]), "doc");
  const rect = (left: number) => ({ left, top: 0, width: 180, height: 300, right: left + 180, bottom: 300, x: left, y: 0, toJSON() {} }) as DOMRect;
  $$(".kb-col", blockEl(base.id)).forEach((el, at) => (el.getBoundingClientRect = () => rect(at * 200)));
  const head = $(".kb-col__head", col(base, "Three"));
  head.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: 450 }));
  window.dispatchEvent(new MouseEvent("pointermove", { clientX: 20 }));
  window.dispatchEvent(new MouseEvent("pointerup", { clientX: 20 }));
  await settle();
  expect(liveBase(base.id).boardColumns).toEqual(["Three", "One", "Two"]);
});

test("Columns by picks another property and starts its columns afresh", async () => {
  const a = child("A", "Doing");
  a.properties.push({ key: "owner", type: "text", value: "Ann" }, { key: "tags", type: "list", value: ["x"] });
  const b = child("B", "Done");
  const { base } = await boardOf([a, b]);
  const pick = $(".kb__field select", blockEl(base.id)) as HTMLSelectElement;
  expect([...pick.options].map((o) => o.value)).toEqual(expect.arrayContaining(["status", "owner", "tags"]));
  type(pick, "owner");
  await settle();
  expect(liveBase(base.id).groupBy).toBe("owner");
  expect(columnTitles(base)).toEqual(["No owner", "Ann"]);

  // A list property: moving a card adds the value to the page's list.
  type($(".kb__field select", blockEl(base.id)) as HTMLSelectElement, "tags");
  await settle();
  expect(columnTitles(base)).toEqual(["No tags", "x"]);
  key("ArrowRight", { ctrl: true }, card("B"));
  await settle();
  expect(propertyOf(page(b.id), "tags")!.value).toEqual(["x"]);
});

/* ---- a page's card ---- */

async function openPageCard(target: DocPage, others: DocPage[] = []): Promise<{ base: BaseBlock; dialog: HTMLElement }> {
  const { base } = await boardOf([target, ...others]);
  click(card(target.title));
  const dialog = await until(() => topDialog());
  expect(dialog.querySelector(".modal__head")!.textContent).toBe("Page");
  return { base, dialog };
}

const dlg = () => topDialog()!;

test("a page's card: title, column, deadline and tags write the page's properties", async () => {
  const a = child("A", "Doing");
  await openPageCard(a, [child("B", "Done")]);
  const title = $(".kbd__title", dlg()) as HTMLInputElement;
  type(title, "  ");
  expect(page(a.id).title).toBe("A");
  type(title, "Alpha");
  expect(page(a.id).title).toBe("Alpha");

  const column = $("select[aria-label=status]", dlg()) as HTMLSelectElement;
  expect(column.value).toBe("Doing");
  type(column, "Done");
  expect(status(a.id)).toBe("Done");
  type($("select[aria-label=status]", dlg()) as HTMLSelectElement, "");
  expect(status(a.id)).toBeNull();
  // "Doing" had only this page, so it is gone from the choices: Done is left.
  type($("select[aria-label=status]", dlg()) as HTMLSelectElement, "Done");
  expect(status(a.id)).toBe("Done");

  // No deadline property yet: one is made; then it is changed in place.
  type($(".kbd__date", dlg()) as HTMLInputElement, "");
  expect(propertyOf(page(a.id), "deadline")).toBeUndefined();
  type($(".kbd__date", dlg()) as HTMLInputElement, "2030-05-06");
  expect(propertyOf(page(a.id), "deadline")).toMatchObject({ type: "date", value: "2030-05-06" });
  type($(".kbd__date", dlg()) as HTMLInputElement, "2031-01-01");
  expect(propertyOf(page(a.id), "deadline")!.value).toBe("2031-01-01");

  type($(".kbd__labels", dlg()) as HTMLInputElement, "");
  expect(propertyOf(page(a.id), "tags")).toBeUndefined();
  type($(".kbd__labels", dlg()) as HTMLInputElement, "one, two");
  expect(propertyOf(page(a.id), "tags")).toMatchObject({ type: "list", value: ["one", "two"] });
  type($(".kbd__labels", dlg()) as HTMLInputElement, "three");
  expect(propertyOf(page(a.id), "tags")!.value).toEqual(["three"]);

  click(dialogButton(/Open page/));
  await settle();
  expect(topDialog()).toBeNull();
  expect(state.pageId).toBe(a.id);
});

test("a page's subtasks are its first to-do list: made when the first is added, dropped with the last", async () => {
  const a = child("A", "Doing");
  await openPageCard(a);
  const todos = () => page(a.id).blocks.filter((b) => b.kind === "list" && b.style === "todo");
  expect(todos().length).toBe(0);
  // Removing from an empty tree adds no list.
  click(dialogButton(/Add a subtask/));
  expect(todos().length).toBe(1);
  let input = $(".kbd__subtitle", dlg()) as HTMLInputElement;
  input.value = "<step>";
  input.dispatchEvent(new Event("input"));
  expect((todos()[0] as any).items[0].html).toBe("&lt;step&gt;");
  input.dispatchEvent(new FocusEvent("blur"));

  // Nesting stops at the to-do list's depth.
  for (let depth = 0; depth < 4; depth++) {
    const inputs = $$(".kbd__subtitle", dlg());
    key("Enter", {}, inputs[inputs.length - 1]);
    const again = $$(".kbd__subtitle", dlg());
    key("Tab", {}, again[again.length - 1]);
  }
  await until(() => toasts().some((t) => t.includes("Subtasks here nest 4 levels deep at most.")));
  expect(Math.max(...(todos()[0] as any).items.map((i: any) => i.indent))).toBe(3);

  // Delete them all: the list goes, and the page keeps a paragraph.
  edit(() => void (page(a.id).blocks = page(a.id).blocks.filter((b) => b.kind === "list")), "doc");
  click(dialogButton(/Add a subtask/)); // redraw with the new blocks
  while ($$("button[aria-label^='Delete']", $(".kbd__subs", dlg())).length) {
    click($$("button[aria-label^='Delete']", $(".kbd__subs", dlg()))[0]!);
  }
  expect(todos().length).toBe(0);
  expect(page(a.id).blocks.map((b) => b.kind)).toEqual(["paragraph"]);
  input = undefined as never;
});

test("a page's comments and pictures are the page's own", async () => {
  const a = child("A", "Doing", { blocks: [image("data:image/png;base64,AA", "")] });
  await openPageCard(a);
  expect(dlg().textContent).toContain("Attachments · 1");
  expect($(".kbd__filecaption", dlg()).textContent).toBe("Picture");

  const box = $(".kbd__comment", dlg()) as HTMLTextAreaElement;
  box.value = "First";
  key("Enter", { ctrl: true }, box);
  expect(page(a.id).comments!.map((c) => c.text)).toEqual(["First"]);
  click($("button[aria-label='Delete this comment']", dlg()));
  expect(page(a.id).comments).toBeUndefined();

  backend.on("pickImage", () => ({ cancelled: false, src: "data:image/jpeg;base64,/9j/", name: "photo.jpg", message: "" }));
  click(dialogButton(/Add a picture/));
  await until(() => page(a.id).blocks.filter((b) => b.kind === "image").length === 2);
  const added = page(a.id).blocks.at(-1) as any;
  expect(added.alt).toBe("photo");
  click($$("button.kbd__fileremove", dlg())[0]!);
  expect(page(a.id).blocks.filter((b) => b.kind === "image").length).toBe(1);
});

test("a page deleted while its card is open says so", async () => {
  const a = child("A", "Doing");
  await openPageCard(a);
  edit((doc) => void (doc.pages = doc.pages.filter((p) => p.id !== a.id)), "doc");
  click(dialogButton(/Add a subtask/));
  expect(dlg().textContent).toContain("This page is gone (undone or deleted).");
});
