import { afterEach, beforeAll, expect, test } from "bun:test";
import { $, $$, backend, boot, click, key, settle, type } from "../../test/app";
import { blockEl, chooseMenu, dialogButton, menuItem, openPages, topDialog } from "../../test/helpers/blockviews";
import { baseBlock, findBlock, newPage, pageById, paragraph } from "../shared/document";
import { propertyOf } from "../shared/properties";
import type { BaseBlock, DocPage, PageProperty } from "../shared/types";
import { insertBase } from "./baseview";
import { runCommand } from "./commands";
import { activeNote, canUndo, paint, state, undo } from "./state";

beforeAll(boot);

afterEach(() => {
  for (const pop of $$(".pop")) pop.remove();
  for (let i = 0; i < 6 && topDialog(); i++) key("Escape", {}, document.body);
  backend.reset();
});

function child(title: string, properties: PageProperty[] = [], level = 1): DocPage {
  const page = newPage(title, undefined, "content", level);
  page.properties = properties;
  return page;
}

function live(id: string): BaseBlock {
  const site = findBlock(state.doc, id);
  if (!site || site.block.kind !== "base") throw new Error("base gone");
  return site.block;
}

async function baseOver(children: DocPage[], patch: Partial<BaseBlock> = {}, hostTitle = "Host"): Promise<{ base: BaseBlock; host: DocPage }> {
  const base = baseBlock({ title: "Index", ...patch });
  const host = newPage(hostTitle, [base]);
  await openPages([host, ...children]);
  return { base, host };
}

const el = (base: BaseBlock) => blockEl(base.id);
const tool = (base: BaseBlock, label: string | RegExp) =>
  $$(".base__tool", el(base)).find((b) => (typeof label === "string" ? b.textContent?.trim().startsWith(label) : label.test(b.textContent ?? "")))!;
const rowTitles = (base: BaseBlock) => $$(".base__open", el(base)).map((b) => b.textContent);
const headers = (base: BaseBlock) => $$("th[scope=col] .base__th", el(base)).map((b) => b.textContent);
const count = (base: BaseBlock) => $(".base__count", el(base)).textContent;
const page = (id: string) => pageById(state.doc, id)!;

test("Insert › Base puts a base after the block in hand, named after the page", async () => {
  const first = paragraph("one");
  const last = paragraph("two");
  const host = newPage("Projects", [first, last]);
  await openPages([host]);
  state.blockId = first.id;
  runCommand("menu.insert.base");
  await settle();
  const blocks = page(host.id).blocks;
  expect(blocks.map((b) => b.kind)).toEqual(["paragraph", "base", "paragraph"]);
  expect((blocks[1] as BaseBlock).title).toBe("Projects — index");
  expect(state.blockId).toBe(blocks[1]!.id);
  // With no block in hand, at the end; an unnamed page makes "Pages — index".
  page(host.id).title = "";
  const id = insertBase(null);
  expect(page(host.id).blocks.at(-1)!.id).toBe(id);
  expect((page(host.id).blocks.at(-1) as BaseBlock).title).toBe("Pages — index");
  // An id that is not on the page: at the end too.
  insertBase("nope");
  expect(page(host.id).blocks.length).toBe(5);
});

test("a base under a page with no sub-pages offers the whole note", async () => {
  const { base } = await baseOver([]);
  expect(el(base).textContent).toContain("There are no pages under this one yet.");
  expect(count(base)).toBe("0 of 0 pages");
  expect(tool(base, "Under this page")).toBeDefined();
  click($$("button", el(base)).find((b) => b.textContent === "Look at the whole note")!);
  await settle();
  expect(live(base.id).source).toEqual({ scope: "note", pageId: null });
  expect(tool(base, "Whole note")).toBeDefined();
  expect(rowTitles(base).length).toBe(state.doc.pages.length);
});

test("the table: a row per sub-page, a column per property, sorting from the header", async () => {
  const a = child("Alpha", [{ key: "bvPrio", type: "number", value: 2 }, { key: "bvOwner", type: "text", value: "Zed" }]);
  const b = child("Beta", [{ key: "bvPrio", type: "number", value: 1 }]);
  const { base } = await baseOver([a, b]);
  expect(headers(base)).toEqual(["Title", "bvPrio", "bvOwner"]);
  expect(rowTitles(base)).toEqual(["Alpha", "Beta"]);
  expect(count(base)).toBe("2 of 2 pages");

  const sortBy = (label: string) => click($$("th[scope=col] .base__th", el(base)).find((b) => b.textContent?.startsWith(label))!);
  sortBy("bvPrio");
  await settle();
  expect(live(base.id).sort).toEqual([{ key: "bvPrio", dir: "asc" }]);
  expect(rowTitles(base)).toEqual(["Beta", "Alpha"]);
  expect($$("th[scope=col]", el(base))[1]!.getAttribute("aria-sort")).toBe("ascending");
  expect(headers(base)[1]).toBe("bvPrio ↑");
  sortBy("bvPrio");
  await settle();
  expect(live(base.id).sort).toEqual([{ key: "bvPrio", dir: "desc" }]);
  expect($$("th[scope=col]", el(base))[1]!.getAttribute("aria-sort")).toBe("descending");
  expect(tool(base, "Sort · 1")).toBeDefined();
  sortBy("bvPrio");
  await settle();
  expect(live(base.id).sort).toEqual([]);

  // Clicking a row's title opens the page.
  click($$(".base__open", el(base))[0]!);
  await settle();
  expect(state.pageId).toBe(a.id);
});

test("cells are edited in place: text, number, date, list and checkbox", async () => {
  const a = child("Alpha", [
    { key: "bvText", type: "text", value: "old" },
    { key: "bvNum", type: "number", value: 3 },
    { key: "bvDate", type: "date", value: "2020-01-02" },
    { key: "bvList", type: "list", value: ["a"] },
    { key: "bvDone", type: "checkbox", value: false },
  ]);
  const b = child("Beta", []);
  const { base } = await baseOver([a, b]);
  const cell = (row: number, label: string) => {
    const at = headers(base).indexOf(label);
    return $$("tbody tr", el(base))[row]!.children[at] as HTMLElement;
  };
  const dbl = (target: HTMLElement) => target.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));

  // Built-in columns are not editable.
  expect(cell(0, "Title").classList.contains("base__editable")).toBe(false);
  expect(cell(0, "bvText").title).toBe("Double-click to edit");

  dbl(cell(0, "bvText"));
  let input = $(".base__cellinput", el(base)) as HTMLInputElement;
  expect(input.type).toBe("text");
  expect(input.getAttribute("aria-label")).toBe("bvText of Alpha");
  input.value = "new";
  key("Enter", {}, input);
  await settle();
  expect(propertyOf(page(a.id), "bvText")!.value).toBe("new");

  // Escape puts the text back unchanged; the blur after it saves nothing.
  dbl(cell(0, "bvText"));
  input = $(".base__cellinput", el(base)) as HTMLInputElement;
  input.value = "nope";
  key("Escape", {}, input);
  expect(cell(0, "bvText").textContent).toBe("new");
  input.dispatchEvent(new FocusEvent("blur"));
  expect(propertyOf(page(a.id), "bvText")!.value).toBe("new");

  dbl(cell(0, "bvNum"));
  input = $(".base__cellinput", el(base)) as HTMLInputElement;
  expect(input.type).toBe("number");
  input.value = "42";
  input.dispatchEvent(new FocusEvent("blur")); // leaving saves
  await settle();
  expect(propertyOf(page(a.id), "bvNum")!.value).toBe(42);

  dbl(cell(0, "bvDate"));
  input = $(".base__cellinput", el(base)) as HTMLInputElement;
  expect(input.type).toBe("date");
  expect(input.value).toBe("2020-01-02");
  input.value = "2021-03-04";
  key("Enter", {}, input);
  await settle();
  expect(propertyOf(page(a.id), "bvDate")!.value).toBe("2021-03-04");

  dbl(cell(0, "bvList"));
  input = $(".base__cellinput", el(base)) as HTMLInputElement;
  expect(input.placeholder).toBe("a, b, c");
  input.value = "x, y";
  key("Enter", {}, input);
  await settle();
  expect(propertyOf(page(a.id), "bvList")!.value).toEqual(["x", "y"]);

  // A checkbox toggles on a double-click.
  dbl(cell(0, "bvDone"));
  await settle();
  expect(propertyOf(page(a.id), "bvDone")!.value).toBe(true);
  dbl(cell(0, "bvDone"));
  await settle();
  expect(propertyOf(page(a.id), "bvDone")!.value).toBe(false);

  // A page without the property gets it, typed as the column is.
  dbl(cell(1, "bvNum"));
  input = $(".base__cellinput", el(base)) as HTMLInputElement;
  input.value = "7";
  key("Enter", {}, input);
  await settle();
  expect(propertyOf(page(b.id), "bvNum")).toEqual({ key: "bvNum", type: "number", value: 7 });
  expect(canUndo()).toBe(true);
});

test("grouping: the group menu, group rows in the table and heads over cards", async () => {
  const a = child("Alpha", [{ key: "bvKind", type: "text", value: "Fruit" }, { key: "bvColour", type: "text", value: "red" }]);
  const b = child("Beta", [{ key: "bvKind", type: "text", value: "Veg" }]);
  const { base } = await baseOver([a, b]);
  click(tool(base, "Group"));
  expect(menuItem("No grouping")!.className).toContain("on");
  expect(menuItem("Title")).toBeNull();
  expect(menuItem("Path")).toBeNull();
  chooseMenu("bvKind");
  await settle();
  expect(live(base.id).groupBy).toBe("bvKind");
  expect(tool(base, "Group: bvKind")).toBeDefined();
  expect($$(".base__grouprow strong", el(base)).map((s) => s.textContent)).toEqual(["Fruit", "Veg"]);

  click($$(".base__seg button", el(base)).find((b) => b.textContent === "Cards")!);
  await settle();
  expect(live(base.id).view).toBe("cards");
  expect($$(".base__group", el(base)).map((g) => g.getAttribute("aria-label"))).toEqual(["bvKind: Fruit", "bvKind: Veg"]);
  const fields = $$(".base__card", el(base))[0]!;
  expect($$("dt", fields).map((d) => d.textContent)).toEqual(["bvKind", "bvColour"]);
  // Beta has no colour: no empty pair.
  expect($$("dt", $$(".base__card", el(base))[1]!).map((d) => d.textContent)).toEqual(["bvKind"]);

  click(tool(base, "Group: bvKind"));
  expect(menuItem("bvKind")!.className).toContain("on");
  chooseMenu("No grouping");
  await settle();
  expect(live(base.id).groupBy).toBeNull();
  // Cards with no grouping have no heads.
  expect($$(".base__group", el(base)).length).toBe(0);
  expect($$(".base__card", el(base)).length).toBe(2);
});

test("a board with no grouping offers properties to make columns of", async () => {
  const a = child("Alpha", [{ key: "bvStage", type: "text", value: "One" }]);
  const { base } = await baseOver([a], { view: "board" });
  expect(el(base).textContent).toContain("A board has a column per value of a property.");
  // At most eight choices, properties only: a card cannot be dragged to another level or number of words.
  const choices = $$(".base__fix button", el(base));
  expect(choices.length).toBeLessThanOrEqual(8);
  expect(choices.slice(0, 3).map((b) => b.textContent)).toEqual(["bvPrio", "bvOwner", "bvText"]);
  click(choices[0]!);
  await settle();
  expect(live(base.id).groupBy).toBe("bvPrio");
  expect($$(".kb-col__title", el(base)).map((t) => t.textContent)).toEqual(["No bvPrio"]);
});

test("search filters as you type, one undo step a spell; Escape clears it", async () => {
  const { base } = await baseOver([child("Apple"), child("Banana"), child("Cherry")]);
  const button = $("button[aria-label=Search]", el(base));
  expect(button.getAttribute("aria-expanded")).toBe("false");
  click(button);
  expect(button.getAttribute("aria-expanded")).toBe("true");
  const search = $(".base__search", el(base)) as HTMLInputElement;
  expect(document.activeElement).toBe(search);
  search.value = "an";
  search.dispatchEvent(new Event("input"));
  expect(rowTitles(base)).toEqual(["Banana"]);
  expect(count(base)).toBe("1 of 3 pages");
  search.value = "zzz";
  search.dispatchEvent(new Event("input"));
  expect(el(base).textContent).toContain("No pages match the filters and search.");
  search.value = "err";
  search.dispatchEvent(new Event("input"));
  search.dispatchEvent(new FocusEvent("blur"));
  await settle();
  expect(live(base.id).search).toBe("err");
  // Drawn again open, with the search in it.
  const again = $(".base__search", el(base)) as HTMLInputElement;
  expect(again.value).toBe("err");
  expect($(".base__searchwrap", el(base)).classList.contains("base__searchwrap--open")).toBe(true);
  undo();
  await settle();
  expect(live(base.id).search).toBe("");

  // Escape with words clears them; Escape in an empty box just leaves it.
  let box = $(".base__search", el(base)) as HTMLInputElement;
  box.value = "ch";
  box.dispatchEvent(new Event("input"));
  key("Escape", {}, box);
  expect(box.value).toBe("");
  expect(rowTitles(base).length).toBe(3);
  box = $(".base__search", el(base)) as HTMLInputElement;
  key("Escape", {}, box);
  key("Enter", {}, box);

  // Closing the box with a search in it clears the search.
  box = $(".base__search", el(base)) as HTMLInputElement;
  box.value = "ban";
  box.dispatchEvent(new Event("input"));
  box.dispatchEvent(new FocusEvent("blur"));
  await settle();
  expect(live(base.id).search).toBe("ban");
  // The next paint draws the box open, holding the search.
  paint("doc");
  expect($(".base__searchwrap", el(base)).classList.contains("base__searchwrap--open")).toBe(true);
  click($("button[aria-label=Search]", el(base)));
  await settle();
  expect(live(base.id).search).toBe("");
  // Opening and closing an empty box changes nothing.
  click($("button[aria-label=Search]", el(base)));
  click($("button[aria-label=Search]", el(base)));
  expect(live(base.id).search).toBe("");
});

test("the title renames the base", async () => {
  const { base } = await baseOver([child("One")]);
  type($(".base__name", el(base)) as HTMLInputElement, "Reading list");
  expect(live(base.id).title).toBe("Reading list");
});

test("scope: under this page, under another page (picked), or the whole note", async () => {
  const other = child("Elsewhere", [], 0);
  const under = child("Under elsewhere", [], 1);
  const { base, host } = await baseOver([child("Mine")]);
  await openPages([other, under]);
  state.pageId = host.id;
  paint();
  await settle();

  click(tool(base, "Under this page"));
  expect(menuItem("Pages under this page")!.className).toContain("on");
  chooseMenu("Pages under another page…");
  const dialog = topDialog()!;
  expect(dialog.textContent).toContain("Look at the pages under…");
  const search = $(".epick__search", dialog) as HTMLInputElement;
  search.value = "Elsewhere";
  search.dispatchEvent(new Event("input"));
  click($$(".epick__row", dialog).find((r) => r.textContent?.includes("Elsewhere") && !r.textContent.includes("Under"))!);
  await settle();
  expect(live(base.id).source).toEqual({ scope: "subtree", pageId: other.id });
  expect(tool(base, "Under “Elsewhere”")).toBeDefined();
  expect(rowTitles(base)).toEqual(["Under elsewhere"]);

  click(tool(base, "Under “Elsewhere”"));
  expect(menuItem("Pages under another page…")!.className).toContain("on");
  chooseMenu("Every page of the note");
  await settle();
  expect(live(base.id).source.scope).toBe("note");
  click(tool(base, "Whole note"));
  expect(menuItem("Every page of the note")!.className).toContain("on");
  chooseMenu("Pages under this page");
  await settle();
  expect(live(base.id).source).toEqual({ scope: "subtree", pageId: null });

  // The page it looked under is deleted.
  const { edit } = await import("./state");
  edit(() => {
    live(base.id).source = { scope: "subtree", pageId: "gone" };
  }, "doc");
  expect(tool(base, "Under a missing page")).toBeDefined();
  // An untitled page it looks under.
  edit(() => {
    page(other.id).title = "";
    live(base.id).source = { scope: "subtree", pageId: other.id };
  }, "doc");
  expect(tool(base, "Under “Untitled page”")).toBeDefined();
});

test("the filter editor: rows of field, condition and value, applied as one step", async () => {
  const a = child("Alpha", [
    { key: "bvfText", type: "text", value: "hello" },
    { key: "bvfNum", type: "number", value: 5 },
    { key: "bvfDate", type: "date", value: "2020-01-01" },
    { key: "bvfOk", type: "checkbox", value: true },
  ]);
  const { base } = await baseOver([a, child("Beta")]);
  click(tool(base, "Filter"));
  let dialog = topDialog()!;
  expect(dialog.querySelector(".modal__head")!.textContent).toBe("Filter the pages");
  click(dialogButton("+ Add a filter"));
  let row = () => $$(".bfil__row", topDialog()!).at(-1)!;
  const field = () => $("select[aria-label=Field]", row()) as HTMLSelectElement;
  const op = () => $("select[aria-label=Condition]", row()) as HTMLSelectElement;
  const value = () => $(".bfil__value", row()) as HTMLInputElement;
  expect(field().options[0]!.textContent).toBe("Pick a field…");

  type(field(), "bvfNum");
  expect([...op().options].map((o) => o.value)).toEqual(["is", "is-not", "gt", "lt", "empty", "not-empty"]);
  expect(value().type).toBe("number");
  type(op(), "gt");
  value().value = "3";
  value().dispatchEvent(new Event("input"));

  type(field(), "bvfDate"); // "gt" is not a date condition: it becomes the first one
  expect(op().value).toBe("is");
  expect(value().placeholder).toBe("YYYY-MM-DD or today");
  type(field(), "bvfNum");
  type(op(), "gt");
  value().value = "3";
  value().dispatchEvent(new Event("input"));

  // A second row, removed again.
  click(dialogButton("+ Add a filter"));
  type(field(), "bvfOk");
  expect(op().value).toBe("checked");
  expect(value().disabled).toBe(true);
  click($("button[aria-label='Remove this filter']", row()));
  expect($$(".bfil__row", topDialog()!).length).toBe(1);

  // A row with no field is dropped on Apply.
  click(dialogButton("+ Add a filter"));
  type($(".bfil__match select", topDialog()!) as HTMLSelectElement, "any");
  click(dialogButton("Apply"));
  await settle();
  expect(live(base.id).filters).toEqual([{ key: "bvfNum", op: "gt", value: "3" }]);
  expect(live(base.id).match).toBe("any");
  expect(rowTitles(base)).toEqual(["Alpha"]);
  expect(tool(base, "Filter · 1")).toBeDefined();

  // Cancel keeps it; Clear all then Apply drops every filter.
  click(tool(base, "Filter · 1"));
  dialog = topDialog()!;
  expect(($("select[aria-label=Field]", dialog) as HTMLSelectElement).value).toBe("bvfNum");
  click(dialogButton("Cancel"));
  expect(live(base.id).filters.length).toBe(1);
  click(tool(base, "Filter · 1"));
  click(dialogButton("Clear all"));
  expect($$(".bfil__row", topDialog()!).length).toBe(0);
  click(dialogButton("Apply"));
  await settle();
  expect(live(base.id).filters).toEqual([]);
  row = () => document.body;
});

test("a filter on a field no page has, with a condition its type does not offer, still shows", async () => {
  const { base } = await baseOver([child("Alpha")], { filters: [{ key: "bvGhost", op: "gt", value: "1" }] });
  click(tool(base, "Filter · 1"));
  const field = $("select[aria-label=Field]", topDialog()!) as HTMLSelectElement;
  expect(field.value).toBe("bvGhost");
  const op = $("select[aria-label=Condition]", topDialog()!) as HTMLSelectElement;
  expect(op.value).toBe("gt");
  expect([...op.options].map((o) => o.value)).toEqual(["is", "is-not", "contains", "empty", "not-empty", "gt"]);
});

test("the sort editor: fields and directions, applied as one step", async () => {
  const a = child("Alpha", [{ key: "bvsN", type: "number", value: 1 }]);
  const b = child("Beta", [{ key: "bvsN", type: "number", value: 2 }]);
  const { base } = await baseOver([a, b]);
  click(tool(base, "Sort"));
  expect(topDialog()!.querySelector(".modal__head")!.textContent).toBe("Sort the pages");
  click(dialogButton("+ Add a sort"));
  click(dialogButton("+ Add a sort"));
  const rows = () => $$(".bfil__row", topDialog()!);
  expect(rows().map((r) => $(".bfil__lead", r).textContent)).toEqual(["Sort by", "then by"]);
  type($("select[aria-label=Field]", rows()[0]!) as HTMLSelectElement, "bvsN");
  type($$("select", rows()[0]!)[1] as HTMLSelectElement, "desc");
  click($("button[aria-label='Remove this sort']", rows()[1]!));
  expect(rows().length).toBe(1);
  click(dialogButton("+ Add a sort")); // no field: dropped
  click(dialogButton("Apply"));
  await settle();
  expect(live(base.id).sort).toEqual([{ key: "bvsN", dir: "desc" }]);
  expect(rowTitles(base)).toEqual(["Beta", "Alpha"]);

  click(tool(base, "Sort · 1"));
  click(dialogButton("Cancel"));
  expect(live(base.id).sort.length).toBe(1);
});

test("the columns editor: reorder, hide, show more, show every property", async () => {
  const a = child("Alpha", [{ key: "bvcA", type: "text", value: "1" }, { key: "bvcB", type: "text", value: "2" }]);
  const { base } = await baseOver([a]);
  click(tool(base, "Columns"));
  const names = () => $$(".bcol__name", topDialog()!).map((n) => n.textContent);
  expect(names()).toEqual(["Title", "bvcA", "bvcB"]);
  expect(($("button[aria-label='Move Title up']", topDialog()!) as HTMLButtonElement).disabled).toBe(true);
  expect(($("button[aria-label='Move bvcB down']", topDialog()!) as HTMLButtonElement).disabled).toBe(true);
  click($("button[aria-label='Move bvcB up']", topDialog()!));
  expect(names()).toEqual(["Title", "bvcB", "bvcA"]);
  click($("button[aria-label='Move Title down']", topDialog()!));
  expect(names()).toEqual(["bvcB", "Title", "bvcA"]);
  const hide = (name: string) => click($$(".bcol__row", topDialog()!).find((r) => $(".bcol__name", r).textContent === name)!.querySelector("button:last-child")!);
  hide("bvcA");
  expect(names()).toEqual(["bvcB", "Title"]);
  expect(topDialog()!.textContent).toContain("Hidden:");
  click(dialogButton("+ Words"));
  expect(names()).toEqual(["bvcB", "Title", "Words"]);
  click(dialogButton("Apply"));
  await settle();
  expect(live(base.id).columns).toEqual(["bvcB", "title", "words"]);
  expect(headers(base)).toEqual(["bvcB", "Title", "Words"]);
  expect(tool(base, "Columns").classList.contains("btn--on")).toBe(true);

  click(tool(base, "Columns"));
  click(dialogButton("Cancel"));
  expect(live(base.id).columns).toEqual(["bvcB", "title", "words"]);
  click(tool(base, "Columns"));
  click(dialogButton("Show every property"));
  await settle();
  expect(live(base.id).columns).toEqual([]);
});

test("a base whose block is gone ignores its toolbar", async () => {
  const { base } = await baseOver([child("One")]);
  const name = $(".base__name", el(base)) as HTMLInputElement;
  const { edit } = await import("./state");
  edit(() => {
    const host = state.doc.pages.find((p) => p.id === state.pageId)!;
    host.blocks = [paragraph()];
  });
  const before = JSON.stringify(state.doc);
  type(name, "changed");
  // The edit happened (a step) but changed no block.
  expect(JSON.stringify(state.doc)).toBe(before);
});

test("a cell left as it was is not written: no value read again, no property made, no undo step", async () => {
  const a = child("Alpha", [{ key: "people", type: "list", value: ["Smith, John"] }]);
  const b = child("Beta");
  const { base } = await baseOver([a, b]);
  const pages = JSON.stringify(state.doc.pages);
  const steps = activeNote().past.length;
  for (const row of [0, 1]) {
    for (const leave of [(input: HTMLElement) => input.dispatchEvent(new FocusEvent("blur")), (input: HTMLElement) => void key("Enter", {}, input)]) {
      const cell = $$("tbody tr", el(base))[row]!.children[1] as HTMLElement;
      cell.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
      leave($("input.base__cellinput", el(base)));
      await settle();
    }
  }
  expect(JSON.stringify(state.doc.pages)).toBe(pages);
  expect(activeNote().past.length).toBe(steps);
});

test("a board is not grouped by what no card can take: a base by level turns to status, one saved so offers properties", async () => {
  const a = child("bg one", [{ key: "bgState", type: "text", value: "Open" }]);
  const { base } = await baseOver([a], { groupBy: "level" });
  click($$(".base__seg button", el(base)).find((b) => b.textContent === "Board")!);
  await settle();
  expect(live(base.id).groupBy).toBe("status");

  const { base: saved } = await baseOver([a], { view: "board", groupBy: "words" });
  expect(el(saved).textContent).toContain("Pick one to group by.");
  click(tool(saved, "Group"));
  expect(menuItem("bgState")).not.toBeNull();
  for (const label of ["Level", "Blocks", "Words"]) expect(menuItem(label)).toBeNull();
});
