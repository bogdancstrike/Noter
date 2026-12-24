/**
 * The template gallery (templategallery.ts): the dialog for a new note
 * and for a new page (filter, categories, arrows, Enter, the preview, a
 * card's right-click menu, removing a template of yours), templates
 * saved in ~/Noter/templates read by the real (Rust) back end, a
 * customised built-in, and "Apply template…" on pages that exist.
 */
import { afterEach, beforeAll, expect, test } from "bun:test";
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { $, $$, backend, boot, click, contextMenu, key, settle, type, until } from "../../test/app";
import { closeAllDialogs, openPageWith, toasts } from "../../test/helpers/blockviews";
import { emptyDoc, heading, newFolder, newPage, paragraph } from "../shared/document";
import { allTemplates } from "../shared/notetemplates";
import { toHtml } from "../shared/serialize";
import type { DocPage } from "../shared/types";
import { changeSettings } from "./settings";
import { currentPage, state, undo } from "./state";
import {
  applyTemplateTo,
  cardMenu,
  defaultNoteChoice,
  docFor,
  pagesFor,
  templateGallery,
  templateRef,
  type TemplateChoice,
} from "./templategallery";

const DIR = join(homedir(), "Noter", "templates");
const MINE = join(DIR, "My checklist.noter.html");
const BIG = join(DIR, "Big handbook.noter.html");
const CUSTOM = join(DIR, "builtin-meeting.noter.html");

function saveTemplate(path: string, title: string, pages: DocPage[]): void {
  const doc = emptyDoc(title);
  doc.pages = pages;
  mkdirSync(DIR, { recursive: true });
  writeFileSync(path, toHtml(doc));
}

beforeAll(async () => {
  const first = newPage("Checklist", [heading("Before"), paragraph("Item"), heading("After")]);
  first.properties = [{ key: "status", type: "text", value: "draft" }];
  saveTemplate(MINE, "My checklist", [first]);
  const folder = newFolder("Chapters", "module");
  const many = Array.from({ length: 15 }, (_, i) => ({ ...newPage(`Chapter ${i + 1}`, [paragraph("text")]), level: 1 }));
  saveTemplate(BIG, "Big handbook", [folder, ...many]);
  saveTemplate(CUSTOM, "Meeting notes", [newPage("Our meeting", [heading("Agenda")])]);
  await boot();
});

afterEach(async () => {
  closeAllDialogs();
  for (const el of $$("#toasts .toast")) el.remove();
  for (const el of $$(".cmdp-backdrop")) el.remove();
  backend.reset();
  await settle(1);
});

interface Chosen {
  choice: TemplateChoice;
  name: string;
  makeDefault: boolean;
}

/** Opens the gallery; resolves with what was chosen. */
function open(mode: "note" | "page", extra: { defaultName?: string; selectedId?: string } = {}): { chosen: Promise<Chosen> } {
  let done: (value: Chosen) => void = () => {};
  const chosen = new Promise<Chosen>((resolve) => (done = resolve));
  templateGallery({ mode, title: mode === "note" ? "New note" : "New page", ...extra, onChoose: (choice, name, makeDefault) => done({ choice, name, makeDefault }) });
  return { chosen };
}

const cards = () => $$(".tg__card");
const selected = () => $(".tg__card.is-on");
const cardNamed = (name: string) => cards().find((card) => $(".tg__card-name", card).textContent!.startsWith(name))!;
const keyOf = (choice: TemplateChoice) => (choice.kind === "builtin" ? choice.template.id : choice.base?.id ?? choice.info.path);

async function loaded(): Promise<void> {
  await until(() => cards().some((card) => card.textContent!.includes("My checklist")), 3000, "the saved templates");
  await settle(2);
}

test("New note: the gallery lists built-ins, customised copies and yours; the preview shows the pages", async () => {
  const { chosen } = open("note");
  await loaded();
  expect($("#modal-root .modal").classList.contains("modal--gallery")).toBe(true);
  expect(selected().textContent).toContain("Blank note");
  // The customised meeting template is offered in the built-in's place.
  const meeting = cardNamed("Meeting notes");
  expect(meeting.querySelector(".tg__custom")).not.toBeNull();
  expect(cards().filter((card) => card.textContent!.includes("Meeting notes")).length).toBe(1);
  // One of yours: a remove button and "Saved by you".
  const mine = cardNamed("My checklist");
  expect($(".tg__card-desc", mine).textContent).toBe("Saved by you");
  expect(mine.querySelector(".tg__card-del")).not.toBeNull();

  click(mine);
  await until(() => $(".tg__preview").textContent!.includes("Checklist"), 2000, "the preview");
  expect($(".tg__preview-desc").textContent).toBe("Your template · 1 page");
  expect($$(".tg__pv-headings li").map((el) => el.textContent)).toEqual(["Before", "After"]);
  expect($$(".tg__pv-props .chip").map((el) => el.textContent)).toEqual(["status"]);

  click(cardNamed("Big handbook"));
  await until(() => $(".tg__preview").textContent!.includes("and 2 more pages"), 2000, "the long preview");
  expect($(".tg__pv-page .chip").textContent).toBe("module");

  click(cardNamed("Meeting notes"));
  await until(() => $(".tg__preview-head .chip"), 2000, "the customised chip");

  // Use for every new note, then Create note.
  ($("#tg-default") as HTMLInputElement).checked = true;
  click($$("#modal-root .modal__foot button").find((el) => el.textContent === "Create note")!);
  const result = await chosen;
  expect(result.makeDefault).toBe(true);
  expect(result.choice.kind).toBe("saved");
  expect(keyOf(result.choice)).toBe("meeting");
  expect($$("#modal-root .modal").length).toBe(0);
});

test("a preview that comes late is not put in another template's", async () => {
  open("note");
  await loaded();
  let answer: ((value: unknown) => void) | null = null;
  backend.on("readTemplate", () => new Promise((resolve) => (answer = resolve)));
  click(cardNamed("My checklist"));
  const reply = await until(() => answer, 2000, "the template asked for");
  const doc = emptyDoc("My checklist");
  doc.pages = [newPage("Late page", [paragraph("x")])];
  click(cardNamed("Blank note"));
  reply({ doc, message: "" });
  await settle(10);
  expect($(".tg__preview").textContent).not.toContain("Late page");
});

test("typing a template's name finds it first, before ones that only mention the words", async () => {
  open("note");
  await loaded();
  const search = $(".tg__search") as HTMLInputElement;
  // "Definition of Done / Ready" and others mention checklists in their descriptions; "My checklist" is named so.
  type(search, "checklist");
  expect(cards().length).toBeGreaterThan(1);
  expect(cards()[0]!.textContent).toContain("My checklist");
  expect(selected().textContent).toContain("My checklist");
  // A name that starts with the words comes before one that only has them.
  type(search, "my check");
  expect(cards()[0]!.textContent).toContain("My checklist");
  // Typed a key at a time: the card picked at "decision" (Decision log)
  // gives way once the words name another template better.
  type(search, "decision");
  expect(selected().textContent).toContain("Decision log");
  type(search, "decision record");
  expect(selected().textContent).toContain("Architecture decision record");
});

test("typing filters, categories narrow, arrows move and Enter creates; nothing found says so", async () => {
  const { chosen } = open("note");
  await loaded();
  const search = $(".tg__search") as HTMLInputElement;
  type(search, "zzz nothing matches");
  expect($(".tg__empty").textContent).toContain("No template matches");
  type(search, "meeting");
  expect(cards().length).toBeGreaterThan(0);
  expect(selected().textContent).toContain("eeting");
  type(search, "");

  const tabs = $$(".tg__cat");
  expect(tabs.map((el) => el.textContent)).toContain("Yours");
  click(tabs.find((el) => el.textContent === "Yours")!);
  expect(cards().every((card) => $(".tg__card-desc", card).textContent === "Saved by you")).toBe(true);
  click($$(".tg__cat").find((el) => el.textContent === "Meetings")!);
  expect($$(".tg__cat.is-on").map((el) => el.textContent)).toEqual(["Meetings"]);
  expect(cards().some((card) => card.textContent!.includes("My checklist"))).toBe(false);
  click($$(".tg__cat").find((el) => el.textContent === "All")!);

  // Arrows: right and left step one card, down and up a row (one column when nothing is laid out).
  const first = selected().id;
  key("ArrowRight", {}, $(".tg__grid"));
  const second = selected().id;
  expect(second).not.toBe(first);
  key("ArrowLeft", {}, $(".tg__grid"));
  expect(selected().id).toBe(first);
  // Down and up go a row: three 200 px cards to a 600 px grid.
  const order = () => cards().map((card) => card.id);
  const offset = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetWidth");
  Object.defineProperty($(".tg__grid"), "clientWidth", { configurable: true, get: () => 600 });
  Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
    configurable: true,
    get(this: HTMLElement) {
      return this.classList.contains("tg__card") ? 200 : 0;
    },
  });
  try {
    const at = order().indexOf(first);
    key("ArrowDown", {}, search);
    expect(selected().id).toBe(order()[at + 3]!);
    key("ArrowUp", {}, search);
    expect(selected().id).toBe(first);
  } finally {
    if (offset) Object.defineProperty(HTMLElement.prototype, "offsetWidth", offset);
  }
  // Left and right in the search box move its caret, not the cards.
  key("ArrowRight", {}, search);
  expect(selected().id).toBe(first);
  key("ArrowUp", {}, search);
  key("x", {}, $(".tg__grid"));
  key("Enter", {}, search);
  const result = await chosen;
  expect(result.choice.kind).toBe("builtin");
  expect(result.makeDefault).toBe(false);
});

test("New page: a name field first; Enter there makes the page; a double-click creates", async () => {
  const one = open("page", { defaultName: "Draft" });
  await loaded();
  const name = $(".tg__name") as HTMLInputElement;
  expect(name.value).toBe("Draft");
  await until(() => document.activeElement === name, 2000, "the name to take focus");
  expect($(".tg__tip").textContent).toContain("Enter creates");
  type(name, "  Release notes  ");
  key("ArrowRight", {}, name);
  key("Enter", {}, name);
  const page = await one.chosen;
  expect(page.name).toBe("Release notes");
  expect(keyOf(page.choice)).toBe("blank");

  const two = open("page", { selectedId: "kanban" });
  await loaded();
  expect(selected().textContent).toContain(allTemplates().find((entry) => entry.id === "kanban")!.name);
  click(cardNamed("My checklist"));
  cardNamed("My checklist").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  const picked = await two.chosen;
  expect(picked.choice.kind).toBe("saved");
});

test("a card's menu: create from it, make it the default, the file's shared actions, remove", async () => {
  const one = open("note");
  await loaded();
  contextMenu(cardNamed("My checklist"));
  await settle(1);
  const labels = $$(".pop .pop__label").map((el) => el.textContent);
  expect(labels[0]).toBe("Create a note from it");
  expect(labels).toContain("Use for every new note");
  expect(labels).toContain("Remove this template");
  expect(selected().textContent).toContain("My checklist");
  click($$(".pop [role^=menuitem]").find((el) => el.textContent!.includes("Use for every new note"))!);
  const made = await one.chosen;
  expect(made.makeDefault).toBe(true);

  const two = open("note");
  await loaded();
  contextMenu(cardNamed("Meeting notes"));
  await settle(1);
  const builtin = $$(".pop .pop__label").map((el) => el.textContent);
  expect(builtin).not.toContain("Remove this template");
  click($$(".pop [role^=menuitem]").find((el) => el.textContent!.includes("Create a note from it"))!);
  expect(keyOf((await two.chosen).choice)).toBe("meeting");

  // A shared action closes the gallery first.
  open("note");
  await loaded();
  contextMenu(cardNamed("Big handbook"));
  await settle(1);
  const shared = $$(".pop [role^=menuitem]").find((el) => {
    const label = el.querySelector(".pop__label")?.textContent ?? "";
    return !/Create a note|Use for every|Remove this/.test(label) && !el.getAttribute("aria-haspopup") && !(el as HTMLButtonElement).disabled;
  });
  if (shared) {
    backend.on("reveal", () => ({ ok: true }));
    click(shared);
    await settle(2);
    expect($$("#modal-root .modal--gallery").length).toBe(0);
  }
});

test("removing a template of yours: its card goes, the file with it", async () => {
  const gone = join(DIR, "Throwaway.noter.html");
  saveTemplate(gone, "Throwaway", [newPage("x")]);
  open("note");
  await until(() => cards().some((card) => card.textContent!.includes("Throwaway")), 3000, "the template");
  click($(".tg__card-del", cardNamed("Throwaway")));
  await until(() => !cards().some((card) => card.textContent!.includes("Throwaway")), 2000, "the card to go");
  expect(existsSync(gone)).toBe(false);
  expect(toasts().length).toBeGreaterThan(0);

  // Through the menu, with the back end refusing.
  backend.on("deleteTemplate", () => ({ ok: false, message: "Could not remove it" }));
  contextMenu(cardNamed("My checklist"));
  await settle(1);
  click($$(".pop [role^=menuitem]").find((el) => el.textContent!.includes("Remove this template"))!);
  await until(() => toasts().some((text) => text.includes("Could not remove it")), 2000, "the refusal");
});

test("the default template from Settings: a saved one, a customised built-in, a missing one", async () => {
  await changeSettings({ defaultTemplate: MINE });
  let choice = await defaultNoteChoice();
  expect(choice.kind === "saved" && choice.info.path).toBe(MINE);
  const doc = await docFor(choice);
  expect(doc!.title).toBe("My checklist");
  expect(doc!.pages[0]!.title).toBe("Checklist");
  // The gallery opens on it once the saved templates are in.
  open("note");
  await until(() => selected().textContent!.includes("My checklist"), 3000, "the default selected");
  closeAllDialogs();

  await changeSettings({ defaultTemplate: "meeting" });
  choice = await defaultNoteChoice();
  expect(choice.kind === "saved" && choice.base?.id).toBe("meeting");
  await changeSettings({ defaultTemplate: "/nowhere.noter.html" });
  choice = await defaultNoteChoice();
  expect(choice.kind === "builtin" && choice.template.id).toBe("blank");
  expect((await docFor(choice))!.pages.length).toBe(1);
  await changeSettings({ defaultTemplate: "blank" });

  // A saved template that cannot be read.
  const broken: TemplateChoice = { kind: "saved", info: { path: join(DIR, "missing.noter.html"), name: "Missing", pages: 1, overrides: "" } };
  expect(await pagesFor(broken, null)).toBeNull();
  expect(await docFor(broken)).toBeNull();
  await until(() => toasts().length >= 1, 2000, "the error");
  backend.on("readTemplate", () => ({ doc: null, message: "" }));
  expect(await pagesFor(broken, null)).toBeNull();
  await until(() => toasts().some((text) => text.includes("That template could not be read")), 2000, "the fallback message");

  expect(templateRef(broken)).toEqual({ kind: "note", note: { path: broken.info.path, noteId: "" } });
  expect(templateRef({ kind: "builtin", template: allTemplates()[0]! })).toBeNull();
  // The page-mode wording of a card menu.
  const entries = cardMenu({ kind: "builtin", template: allTemplates()[0]! }, "page", { create() {}, makeDefault() {}, remove() {}, close() {} });
  expect(entries.map((entry) => entry.label)).toContain("Create a page from it");
  expect(entries.map((entry) => entry.label)).toContain("Use for every new page");
});

/* ------------------------------------------------------------------ *
 * Apply template…
 * ------------------------------------------------------------------ */

async function pickRow(text: string): Promise<void> {
  const input = (await until(() => document.querySelector<HTMLInputElement>(".cmdp__input"), 2000, "the quick pick")) as HTMLInputElement;
  type(input, text);
  await settle(1);
  key("Enter", {}, input);
  await until(() => !document.querySelector(".cmdp__input") || document.querySelector<HTMLInputElement>(".cmdp__input") !== input, 2000, "the pick");
}

test("Apply template… pours a template into the page, at the end or the start, as one undo step", async () => {
  const page = await openPageWith([paragraph("Existing words")], "Target");
  const running = applyTemplateTo([page.id, "missing-page"]);
  await pickRow("My checklist");
  await pickRow("At the start");
  await running;
  const blocks = currentPage().blocks;
  expect(blocks[0]!.kind).toBe("heading");
  expect(JSON.stringify(blocks.at(-1))).toContain("Existing words");
  expect(currentPage().properties.some((property) => property.key === "status")).toBe(true);
  expect(toasts().at(-1)).toMatch(/^Applied “My checklist” to the page: 3 blocks and 1 property\. Ctrl Z undoes it\.$/);
  undo();
  expect(currentPage().blocks.length).toBe(1);

  // Two pages, at the end.
  const other = await openPageWith([paragraph("Second")], "Target two");
  const both = applyTemplateTo([page.id, other.id]);
  const input = (await until(() => document.querySelector<HTMLInputElement>(".cmdp__input"), 2000, "the pick")) as HTMLInputElement;
  expect(input.placeholder).toBe("Apply which template…");
  await pickRow("My checklist");
  await pickRow("At the end");
  await both;
  expect(state.doc.pages.find((entry) => entry.id === other.id)!.blocks[0]!.kind).toBe("paragraph");
  expect(toasts().at(-1)).toContain("to 2 pages");
});

test("Apply template… backs out on Escape at either question, and for no pages", async () => {
  const page = await openPageWith([paragraph("Kept")], "Untouched");
  await applyTemplateTo(["nope"]);
  expect(document.querySelector(".cmdp__input")).toBeNull();

  const first = applyTemplateTo([page.id]);
  const input = (await until(() => document.querySelector<HTMLInputElement>(".cmdp__input"), 2000, "the pick")) as HTMLInputElement;
  key("Escape", {}, input);
  await first;
  const second = applyTemplateTo([page.id]);
  await pickRow("My checklist");
  const where = (await until(() => document.querySelector<HTMLInputElement>(".cmdp__input"), 2000, "the place pick")) as HTMLInputElement;
  key("Escape", {}, where);
  await second;
  expect(currentPage().blocks.length).toBe(1);

  // A template that cannot be read: nothing applied.
  backend.on("readTemplate", () => ({ doc: null, message: "Unreadable" }));
  const third = applyTemplateTo([page.id]);
  await pickRow("My checklist");
  await pickRow("At the end");
  await third;
  expect(currentPage().blocks.length).toBe(1);
  // The list of templates failing: only the built-ins.
  backend.on("listTemplates", () => {
    throw new Error("no folder");
  });
  const fourth = applyTemplateTo([page.id]);
  const list = (await until(() => document.querySelector<HTMLInputElement>(".cmdp__input"), 2000, "the pick")) as HTMLInputElement;
  type(list, "My checklist");
  await settle(1);
  expect($$(".cmdp__row").some((row) => row.textContent!.includes("My checklist"))).toBe(false);
  key("Escape", {}, list);
  await fourth;
});
