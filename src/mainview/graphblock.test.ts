import { afterEach, beforeAll, expect, test } from "bun:test";
import { $, $$, backend, boot, click, key, settle, type, until } from "../../test/app";
import { blockEl, dialogButton, openPages, topDialog } from "../../test/helpers/blockviews";
import { findBlock, graphBlock, newPage, paragraph } from "../shared/document";
import type { DocPage, GraphBlock } from "../shared/types";
import { runCommand } from "./commands";
import { closeGraph } from "./graphview";
import { edit, state } from "./state";

beforeAll(boot);

afterEach(() => {
  closeGraph();
  for (const pop of $$(".pop")) pop.remove();
  for (let i = 0; i < 6 && topDialog(); i++) key("Escape", {}, document.body);
  backend.reset();
});

const live = (id: string) => findBlock(state.doc, id)!.block as GraphBlock;
const el = (block: GraphBlock) => blockEl(block.id);
const barButton = (block: GraphBlock, text: string | RegExp) =>
  $$(".gblock__bar button", el(block)).find((b) => (typeof text === "string" ? b.textContent === text : text.test(b.textContent ?? "")))!;

let a: DocPage;
let b: DocPage;
let c: DocPage;

beforeAll(async () => {
  await boot();
  a = newPage("Graph alpha", [paragraph("x")]);
  b = newPage("Graph beta", [paragraph("y")], "content", 1);
  c = newPage("Graph gamma", [paragraph("z")]);
  a.blocks = [paragraph(`to <a href="#${b.id}">beta</a>`)];
  await openPages([a, b, c]);
});

async function hostWith(block: GraphBlock): Promise<GraphBlock> {
  const host = newPage("Graph host", [paragraph("p"), block]);
  await openPages([host]);
  return block;
}

test("Insert › Graph draws every page of the note and the links between them", async () => {
  await openPages([newPage("Graph insert", [paragraph("p")])]);
  runCommand("menu.insert.graph");
  await settle();
  const block = state.doc.pages.find((p) => p.id === state.pageId)!.blocks.find((x) => x.kind === "graph") as GraphBlock;
  expect(block.pageIds).toBeNull();
  expect(barButton(block, /^All \d+ pages…$/).textContent).toBe(`All ${state.doc.pages.length} pages…`);
  expect($(".gblock__pic svg", el(block))).toBeDefined();
  const modes = $$(".gblock__seg button", el(block));
  expect(modes.map((x) => x.textContent)).toEqual(["Links", "Tags", "Tree by tags", expect.any(String)]);
  expect(modes.map((x) => x.getAttribute("aria-pressed"))).toEqual(["true", "false", "false", "false"]);
});

test("the layout buttons switch the mode; the current one does nothing", async () => {
  const block = await hostWith(graphBlock([a.id, b.id]));
  const mode = (label: string) => $$(".gblock__seg button", el(block)).find((x) => x.textContent === label)!;
  click(mode("Links"));
  await settle();
  expect(live(block.id).mode).toBe("links");
  click(mode("Tags"));
  await settle();
  expect(live(block.id).mode).toBe("tags");
  expect(mode("Tags").classList.contains("btn--on")).toBe(true);
  expect(barButton(block, /pages…$/).textContent).toBe("2 pages…");
});

test("a page's dot opens the page; the caption is kept; Open in graph view shows the full graph", async () => {
  const block = await hostWith(graphBlock([a.id, b.id]));
  const pic = $(".gblock__pic", el(block));
  click(pic); // not on a dot: nothing
  const dot = $(`[data-page="${b.id}"]`, pic);
  const event = new MouseEvent("click", { bubbles: true, cancelable: true });
  dot.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
  await settle();
  expect(state.pageId).toBe(b.id);

  await hostWith(block);
  type($(".gblock__caption", el(block)) as HTMLInputElement, "Map of things");
  expect(live(block.id).caption).toBe("Map of things");
  expect($(".gblock__pic", el(block)).innerHTML).toContain("Map of things");

  click(barButton(block, "Open in graph view"));
  await settle();
  expect(document.querySelector(".graph")).not.toBeNull();
});

test("Pages…: every page, or a checklist filtered by title, applied as one step", async () => {
  const block = await hostWith(graphBlock(null));
  click(barButton(block, /^All \d+ pages…$/));
  const dialog = await until(() => topDialog());
  expect(dialog.querySelector(".modal__head")!.textContent).toBe("Pages in the graph");
  const every = $(".gpick__every input", dialog) as HTMLInputElement;
  const boxes = () => $$(".gpick__row input", topDialog()!) as HTMLInputElement[];
  const count = () => $(".gpick__count", topDialog()!).textContent;
  const total = state.doc.pages.length;
  expect(every.checked).toBe(true);
  expect(boxes().every((x) => x.checked && x.disabled)).toBe(true);
  expect(count()).toBe(`${total} of ${total} chosen`);
  // With every page on, Check / Clear shown do nothing.
  click(dialogButton("Clear shown"));
  expect(count()).toBe(`${total} of ${total} chosen`);

  every.checked = false;
  every.dispatchEvent(new Event("change"));
  expect(boxes().every((x) => !x.disabled)).toBe(true);

  const filter = $(".gpick__filter", topDialog()!) as HTMLInputElement;
  filter.value = "graph";
  filter.dispatchEvent(new Event("input"));
  const shown = () => $$(".gpick__row span", topDialog()!).map((s) => s.textContent);
  expect(shown()).toEqual(expect.arrayContaining(["Graph alpha", "Graph beta", "Graph gamma", "Graph host"]));
  expect($$(".gpick__row", topDialog()!).every((r) => r.style.paddingLeft === "4px")).toBe(true);
  click(dialogButton("Clear shown"));
  expect(count()).toBe(`${total - shown().length} of ${total} chosen`);
  filter.value = "zzzz none";
  filter.dispatchEvent(new Event("input"));
  expect($(".gpick__none", topDialog()!).textContent).toBe("No page matches.");
  filter.value = "";
  filter.dispatchEvent(new Event("input"));
  click(dialogButton("Clear shown"));
  expect(count()).toBe(`0 of ${total} chosen`);
  filter.value = "graph";
  filter.dispatchEvent(new Event("input"));
  click(dialogButton("Check shown"));
  // Untick gamma by hand, tick it, untick it again.
  const gamma = $$(".gpick__row", topDialog()!).find((r) => r.textContent === "Graph gamma")!.querySelector("input") as HTMLInputElement;
  gamma.checked = false;
  gamma.dispatchEvent(new Event("change"));
  gamma.checked = true;
  gamma.dispatchEvent(new Event("change"));
  gamma.checked = false;
  gamma.dispatchEvent(new Event("change"));
  click(dialogButton("Apply"));
  await settle();
  const ids = live(block.id).pageIds!;
  expect(ids).toContain(a.id);
  expect(ids).toContain(b.id);
  expect(ids).not.toContain(c.id);
  // In note order.
  expect(ids.map((id) => state.doc.pages.findIndex((p) => p.id === id))).toEqual([...ids.map((id) => state.doc.pages.findIndex((p) => p.id === id))].sort((x, y) => x - y));

  // Cancel changes nothing; ticking Every page again and applying stores null.
  click(barButton(block, /pages…$/));
  await until(() => topDialog());
  click(dialogButton("Cancel"));
  expect(live(block.id).pageIds).toEqual(ids);
  click(barButton(block, /pages…$/));
  await until(() => topDialog());
  const again = $(".gpick__every input", topDialog()!) as HTMLInputElement;
  expect(again.checked).toBe(false);
  again.checked = true;
  again.dispatchEvent(new Event("change"));
  click(dialogButton("Apply"));
  await settle();
  expect(live(block.id).pageIds).toBeNull();
});

test("one page graph says so; pictures are kept and the oldest are let go", async () => {
  const block = await hostWith(graphBlock([c.id]));
  expect(barButton(block, /pages?…$/).textContent).toBe("1 page…");
  const first = $(".gblock__pic", el(block)).innerHTML;
  // Thirty captions: thirty pictures, more than are kept.
  for (let at = 0; at < 30; at++) {
    edit(() => void (live(block.id).caption = `caption ${at}`), "doc");
  }
  edit(() => void (live(block.id).caption = ""), "doc");
  expect($(".gblock__pic", el(block)).innerHTML).toBe(first);
  // A block deleted under the view: its controls change nothing.
  const caption = $(".gblock__caption", el(block)) as HTMLInputElement;
  edit((doc) => void (doc.pages.find((p) => p.id === state.pageId)!.blocks = [paragraph()]));
  type(caption, "late");
  expect(findBlock(state.doc, block.id)).toBeNull();
});

test("a note of one page: the pages button says \"1 page…\", not \"All 1 pages…\"", async () => {
  const before = [...state.doc.pages];
  const only = newPage("Only page", [paragraph("p")]);
  edit((doc) => void doc.pages.splice(0, doc.pages.length, only), "sidebar");
  state.pageId = only.id;
  await settle();
  runCommand("menu.insert.graph");
  await settle();
  const block = only.blocks.find((x) => x.kind === "graph") as GraphBlock;
  expect(block.pageIds).toBeNull();
  expect(barButton(live(block.id), /page/).textContent).toBe("1 page…");
  edit((doc) => void doc.pages.splice(0, doc.pages.length, ...before), "sidebar");
  await settle();
});
