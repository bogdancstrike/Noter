/**
 * The graph view's bar and Display panel, over the open note: opening it
 * (keys, View menu, commands), the layouts, All / Local, the filters,
 * groups, sliders, the list, the key, and Escape / Tab.
 */
import { afterEach, beforeAll, expect, test } from "bun:test";
import { $, $$, boot, byText, click, key, settle, type } from "../../test/app";
import { canvasState, ctx, drawnNodes, idle, installCanvas, sampleDoc } from "../../test/helpers/graph";
import { runCommand } from "./commands";
import { closeGraph, graphOpen, openGraph } from "./graphview";
import { activeNote, paint, state } from "./state";

beforeAll(async () => {
  installCanvas();
  await boot();
  state.doc = sampleDoc();
  state.pageId = "pgA";
  activeNote().revision += 1;
  paint();
  await settle();
});

afterEach(async () => {
  closeGraph();
  await settle();
});

const graph = () => $(".graph");
const count = () => $$(".graph__count", graph())[1]!.textContent ?? "";
const findOut = () => $$(".graph__count", graph())[0]!.textContent ?? "";
const seg = (label: string, text: string) => byText(text, "button", $(`.graph__seg[aria-label="${label}"]`));
const labels = () => [...drawnNodes().keys()].sort();
const field = (label: string) => byText(label, "label.graph__field", graph()).querySelector("input, select") as HTMLInputElement;
const stored = () => JSON.parse(localStorage.getItem("noter.graph.prefs") ?? "{}");

async function open(options: Parameters<typeof openGraph>[0] = {}): Promise<void> {
  openGraph({ local: false, scope: "note", ...options });
  await idle();
}

test("Ctrl+G opens the whole note's graph; Escape closes it and gives the focus back", async () => {
  const before = document.activeElement;
  key("g", { ctrl: true }, document.body);
  await idle();
  expect(graphOpen()).toBe(true);
  expect(graph().getAttribute("role")).toBe("region");
  expect(seg("Which pages", "All").getAttribute("aria-pressed")).toBe("true");
  // Five pages, Alpha → Beta, Beta → Alpha, the card's [[Alpha]] is Beta's link too, Beta embeds Gamma; Alpha mentions Gamma.
  expect(count()).toContain("5 pages");
  expect(count()).toContain("1 mention");
  expect(labels()).toEqual(["Alpha", "Beta", "Delta", "Gamma", "Untitled page"]);
  expect($("canvas.graph__canvas").getAttribute("aria-label")).toContain("A links graph of 5 pages");
  key("Escape", {}, document.activeElement);
  expect(graphOpen()).toBe(false);
  expect(document.querySelector(".graph")).toBeNull();
  expect(document.activeElement === before || document.activeElement === document.body).toBe(true);
});

test("Ctrl+Shift+G and View › Local graph show the open page and its neighbours", async () => {
  state.pageId = "pgD";
  key("G", { ctrl: true, shift: true, code: "KeyG" }, document.body);
  await idle();
  expect(graphOpen()).toBe(true);
  expect(seg("Which pages", "Local").getAttribute("aria-pressed")).toBe("true");
  // Delta has no links: only itself.
  expect(labels()).toEqual(["Delta"]);
  closeGraph();
  state.pageId = "pgA";
  runCommand("menu.view.local-graph");
  await idle();
  expect(labels()).toContain("Alpha");
  expect(labels()).toContain("Beta");
  expect(labels()).not.toContain("Delta");
  // The depth slider shows in Local only.
  const depth = $('input[aria-label="Depth"]') as HTMLInputElement;
  expect(depth.closest("label")!.hidden).toBe(false);
  type(depth, "2");
  await idle();
  expect(stored().depth).toBe(2);
  expect(depth.closest("label")!.querySelector("output")!.textContent).toBe("2");
  // Back to All.
  click(seg("Which pages", "All"));
  await idle();
  expect(labels()).toContain("Delta");
  expect(depth.closest("label")!.hidden).toBe(true);
  runCommand("menu.view.graph-view");
  await idle();
  expect(graphOpen()).toBe(true);
  // Opening again replaces the open graph.
  openGraph({ local: true, centre: "pgC" });
  await idle();
  expect($$(".graph").length).toBe(1);
  expect(labels()).toContain("Gamma");
  expect(labels()).not.toContain("Delta");
});

test("the four layouts: tags, tree by tags (with Untagged), tree by directories; the choice is kept", async () => {
  await open({ mode: "links" });
  click(seg("Layout", "Tags"));
  await idle();
  expect(localStorage.getItem("noter.graph.mode")).toBe("tags");
  expect(seg("Layout", "Tags").getAttribute("aria-pressed")).toBe("true");
  expect(labels()).toEqual(expect.arrayContaining(["#red", "#red/dark", "#blue", "Alpha", "Gamma"]));
  expect(count()).toMatch(/tags?/);
  // Tags and Tree edges are Links-only options.
  expect(field("Tags as nodes").closest("label")!.hidden).toBe(true);
  // Same button again: nothing changes.
  click(seg("Layout", "Tags"));
  click(seg("Layout", "Tree by tags"));
  await idle();
  expect(labels()).toEqual(expect.arrayContaining(["#red", "#dark", "#blue", "Untagged", "Delta"]));
  // Orphans in a tag layout are untagged pages.
  expect(field("Orphans").closest("label")!.title).toContain("no tag");
  click(seg("Layout", "Tree by directories"));
  await idle();
  expect(labels()).toEqual(expect.arrayContaining(["Alpha", "Beta", "Gamma"]));
  // Filtering keeps the directories above a match.
  type($('input[aria-label="Filter pages by title"]') as HTMLInputElement, "beta");
  await idle();
  expect(labels()).toEqual(["Alpha", "Beta"]);
  type($('input[aria-label="Filter pages by title"]') as HTMLInputElement, "");
  click(seg("Layout", "Links"));
  await idle();
  expect(localStorage.getItem("noter.graph.mode")).toBe("links");
  // A mode given to openGraph is for this time only.
  closeGraph();
  await open({ mode: "tagtree" });
  expect(seg("Layout", "Tree by tags").getAttribute("aria-pressed")).toBe("true");
  expect(localStorage.getItem("noter.graph.mode")).toBe("links");
  click(seg("Layout", "Links"));
  await idle();
});

test("Filters: title filter, links, mentions, tags, tree edges, orphans; Escape clears the filter first", async () => {
  await open({ mode: "links" });
  const display = $('button[aria-controls="graph-display"]');
  click(display);
  expect(display.getAttribute("aria-expanded")).toBe("true");
  expect($("#graph-display").hidden).toBe(false);
  const filter = $('input[aria-label="Filter pages by title"]') as HTMLInputElement;
  filter.focus();
  type(filter, "zzz");
  await idle();
  expect($(".graph__empty").hidden).toBe(false);
  expect($(".graph__empty").textContent).toBeTruthy();
  type(filter, "al");
  await idle();
  expect(labels()).toEqual(["Alpha"]);
  // A layout with something left but nothing linked hints how to fix it.
  key("Escape", {}, filter);
  expect(filter.value).toBe("");
  await idle();
  expect(labels().length).toBe(5);
  expect(graphOpen()).toBe(true);

  const links = field("Links");
  click(links);
  await idle();
  expect(stored().links).toBe(false);
  expect(count()).toContain("0 links");
  click(links);
  const mentions = field("Mentions");
  click(mentions);
  await idle();
  expect(count()).not.toContain("mention");
  click(mentions);
  await idle();
  expect(count()).toContain("1 mention");

  const tags = field("Tags as nodes");
  click(tags);
  await idle();
  expect(labels()).toEqual(expect.arrayContaining(["#red", "#blue"]));
  expect(stored().tags).toBe(true);
  // A tag kept for its name keeps its parent.
  type(filter, "dark");
  await idle();
  expect(labels()).toEqual(expect.arrayContaining(["#red/dark", "#red"]));
  type(filter, "");
  click(tags);
  await idle();
  expect(labels()).not.toContain("#red");

  const tree = field("Tree edges");
  click(tree);
  await idle();
  expect(stored().tree).toBe(false);
  click(tree);

  const orphans = field("Orphans") as unknown as HTMLSelectElement;
  type(orphans, "hide");
  await idle();
  expect(labels()).not.toContain("Delta");
  type(orphans, "only");
  await idle();
  expect(labels()).toEqual(["Delta", "Untitled page"]);
  click(seg("Layout", "Tags"));
  await idle();
  // Every page but Delta has a tag.
  expect(labels()).toEqual(["Delta"]);
  type(filter, "nothing-like-it");
  await idle();
  expect($(".graph__empty").textContent).toBeTruthy();
  type(filter, "");
  click(seg("Layout", "Tree by directories"));
  await idle();
  type(orphans, "show");
  click(seg("Layout", "Links"));
  await idle();
  expect(labels().length).toBe(5);

  // Escape in the panel closes the panel, back to its button.
  $("#graph-display summary").focus();
  key("Escape", {}, document.activeElement);
  expect($("#graph-display").hidden).toBe(true);
  expect(document.activeElement).toBe(display);
});

test("Display: sliders, arrows, forces and Reset, sections remember being open", async () => {
  await open({ mode: "links" });
  click($('button[aria-controls="graph-display"]'));
  const range = (label: string) => $(`input[aria-label="${label}"]`) as HTMLInputElement;
  type(range("Node size"), "2");
  await idle();
  expect(stored().nodeSize).toBe(2);
  type(range("Line thickness"), "3");
  type(range("Text fade threshold"), "-3");
  await idle();
  expect(stored().lineWidth).toBe(3);
  expect(stored().textFade).toBe(-3);
  const arrows = field("Arrows");
  click(arrows);
  await idle();
  expect(stored().arrows).toBe(true);
  // Arrowheads: closed paths in the link colour.
  expect(ctx().calls.some((call) => call.name === "closePath")).toBe(true);
  type(range("Repel force"), "5");
  await idle();
  expect(stored().forces.repel).toBe(5);
  click(byText("Reset", "button", graph()));
  await idle();
  expect(stored().forces.repel).not.toBe(5);
  expect(range("Repel force").value).toBe(String(stored().forces.repel));
  click(arrows);
  type(range("Node size"), "1");
  type(range("Line thickness"), "1");
  type(range("Text fade threshold"), "0");
  await idle();

  const forces = byText("Forces", "summary", graph()).parentElement as HTMLDetailsElement;
  forces.open = true;
  forces.dispatchEvent(new Event("toggle"));
  expect(stored().open).toContain("forces");
  forces.open = false;
  forces.dispatchEvent(new Event("toggle"));
  expect(stored().open).not.toContain("forces");
});

test("Groups colour pages by query, with a key; the key folds away", async () => {
  await open({ mode: "links" });
  click($('button[aria-controls="graph-display"]'));
  click(byText("New group", "button", graph()));
  await idle();
  const query = $('input[aria-label="Query of group 1"]') as HTMLInputElement;
  expect(document.activeElement).toBe(query);
  type(query, "tag:#blue");
  await idle();
  expect(stored().groups[0].query).toBe("tag:#blue");
  const colour = $('input[aria-label="Colour of group 1"]') as HTMLInputElement;
  type(colour, "#ff0000");
  await idle();
  expect(stored().groups[0].color).toBe("#ff0000");
  // Gamma takes the group's colour.
  const fills = ctx().calls.filter((call) => call.name === "arc");
  expect(fills.length).toBeGreaterThan(0);
  const keyBox = $(".graph__key");
  expect(keyBox.hidden).toBe(false);
  expect($("#graph-key-list").textContent).toContain("tag:#blue");
  const toggle = $(".graph__keytoggle");
  click(toggle);
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  expect(localStorage.getItem("noter.graph.keyFolded")).toBe("1");
  click(toggle);
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  // In the list too, then removed.
  click(byText("List", "button", graph()));
  await idle();
  click($('button[aria-label="Remove group 1"]'));
  await idle();
  expect(stored().groups).toEqual([]);
  expect($$(".graph__group").length).toBe(0);
  click(byText("List", "button", graph()));
  await idle();
});

test("List shows pages, tags and their links as buttons; a page button shows it beside the graph", async () => {
  await open({ mode: "links" });
  click(field("Tags as nodes"));
  click(byText("List", "button", graph()));
  await idle();
  const list = $(".graph__list");
  expect(list.hidden).toBe(false);
  expect($(".graph__stage").hidden).toBe(true);
  expect($(".graph__find").hidden).toBe(true);
  expect(list.textContent).toContain("Links to: Beta");
  expect(list.textContent).toContain("Linked from:");
  expect(list.textContent).toContain("Mentions: Gamma");
  expect(list.textContent).toContain("Mentioned by: Alpha");
  expect(list.textContent).toContain("Tags: #red");
  expect(list.textContent).toContain("#blue");
  expect(list.textContent).toContain("Pages: ");
  click(byText("Beta", "button.graph__pagebtn--main", list));
  await idle();
  expect(graph().classList.contains("graph--docked")).toBe(true);
  expect(state.pageId).toBe("pgB");
  click(field("Tags as nodes"));
  click(byText("List", "button", graph()));
  await idle();
  expect($(".graph__stage").hidden).toBe(false);
  // Full width undocks.
  click(byText("Full width", "button", graph()));
  expect(graph().classList.contains("graph--docked")).toBe(false);
  state.pageId = "pgA";
});

test("Fit, the close button, and Tab keeps the focus inside the graph", async () => {
  await open();
  click(byText("Fit", "button", graph()));
  await idle();
  const buttons = $$("button, input, select, summary, canvas", graph()).filter((el) => !el.closest("[hidden]") && !el.hasAttribute("disabled"));
  const last = buttons[buttons.length - 1]!;
  const first = buttons[0]!;
  last.focus();
  expect(key("Tab", {}, last)).toBe(false);
  expect(document.activeElement).toBe(first);
  expect(key("Tab", { shift: true }, first)).toBe(false);
  expect(document.activeElement).toBe(last);
  // A middle element: Tab is left to the browser.
  buttons[1]!.focus();
  expect(key("Tab", {}, buttons[1]!)).toBe(true);
  // Keys typed in the graph do not reach the note behind.
  let reached = false;
  const spy = () => (reached = true);
  document.addEventListener("keydown", spy);
  key("x", {}, $("canvas.graph__canvas"));
  document.removeEventListener("keydown", spy);
  expect(reached).toBe(false);
  click($('button[aria-label="Close the graph"]'));
  expect(graphOpen()).toBe(false);
});

test("Show only some pages, then every page again from the chip", async () => {
  await open({ pageIds: ["pgA", "pgB", "nope"] });
  const chip = $(".graph__chip");
  expect(chip.hidden).toBe(false);
  expect(chip.textContent).toContain("Showing 2 chosen pages");
  expect(labels()).toEqual(["Alpha", "Beta"]);
  click(chip);
  await idle();
  expect(chip.hidden).toBe(true);
  expect(labels().length).toBe(5);
  closeGraph();
  await open({ pageIds: ["pgD"] });
  expect($(".graph__chip").textContent).toContain("Showing 1 chosen page");
});

test("a theme change re-reads the colours; a canvas without roundRect draws tags as rects", async () => {
  canvasState.roundRect = false;
  await open({ mode: "tags" });
  expect(ctx().calls.some((call) => call.name === "rect")).toBe(true);
  expect(ctx().calls.some((call) => call.name === "roundRect")).toBe(false);
  const before = ctx().calls.length;
  document.documentElement.setAttribute("data-theme", "light");
  await idle();
  expect(ctx().calls.length).toBeGreaterThan(before);
  canvasState.roundRect = true;
  click(seg("Layout", "Links"));
  await idle();
});
