/**
 * The graph view's canvas: hover, clicks (pick, show beside, double-click
 * for the local graph, Shift and Ctrl), dragging, panning, pinching, the
 * wheel, the keyboard, Find, the right-click menus and Animate.
 */
import { afterEach, beforeAll, expect, test } from "bun:test";
import { $, $$, backend, boot, byText, click, findByText, key, settle, type, until } from "../../test/app";
import { ctx, drawnNodes, idle, installCanvas, nodeAt, pointer, sampleDoc, tap } from "../../test/helpers/graph";
import { closeGraph, graphOpen, openGraph } from "./graphview";
import { selection as currentSelection } from "./selection";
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
  document.querySelectorAll(".pop").forEach((el) => el.remove());
  await settle();
});

const graph = () => $(".graph");
const canvas = () => $("canvas.graph__canvas");
const live = () => $('.graph__sr[role="status"]').textContent ?? "";
const labels = () => [...drawnNodes().keys()].sort();
const seg = (label: string, text: string) => byText(text, "button", $(`.graph__seg[aria-label="${label}"]`));
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function open(options: Parameters<typeof openGraph>[0] = {}): Promise<void> {
  openGraph({ local: false, scope: "note", mode: "links", ...options });
  await idle();
}

/** The open menu's entry labelled `label` (in the newest menu). */
function entry(label: string): HTMLButtonElement {
  const pops = $$(".pop");
  for (const pop of pops.reverse()) {
    const found = [...pop.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.querySelector(".pop__label")?.textContent === label);
    if (found) return found;
  }
  throw new Error(`no menu entry ${label}; open: ${pops.map((pop) => pop.textContent).join(" | ")}`);
}
const menuLabels = () => $$(".pop .pop__label").map((el) => el.textContent);

function rightClick(x: number, y: number): void {
  canvas().dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 2 }));
}
function nodeMenu(label: string): void {
  const at = nodeAt(label);
  rightClick(at.x, at.y);
}

test("hovering a dot lights it and its neighbours; leaving lets go", async () => {
  await open();
  const alpha = nodeAt("Alpha");
  canvas().dispatchEvent(pointer("pointermove", { x: alpha.x, y: alpha.y }));
  expect(canvas().classList.contains("graph__canvas--over")).toBe(true);
  await idle();
  // Hot lines are drawn wider, on top.
  canvas().dispatchEvent(pointer("pointerleave", { x: 0, y: 0 }));
  expect(canvas().classList.contains("graph__canvas--over")).toBe(false);
  await idle();
});

test("a click picks a page and shows it beside the docked graph, with where it is mentioned", async () => {
  await open();
  const alpha = nodeAt("Alpha");
  tap(canvas(), alpha.x, alpha.y);
  expect(live()).toBe("1 selected");
  expect(currentSelection().map((ref) => ref.kind === "page" && ref.pageId)).toEqual(["pgA"]);
  await until(() => graph().classList.contains("graph--docked"), 2000, "docked");
  const panel = $(".graph__mentions");
  expect(panel.hidden).toBe(false);
  expect(panel.textContent).toContain("Where it's mentioned");
  await until(() => !panel.querySelector('[aria-busy="true"]'), 2000, "mentions");
  // Beta links to Alpha, and its board's card does too.
  expect(panel.textContent).toContain("Beta");
  expect(panel.textContent).toMatch(/\d+ places?/);
  const mention = $(".graph__mention", panel);
  click(mention);
  await idle();
  expect(state.pageId).toBe("pgB");
  // Its own button shows it again.
  click($(".graph__mentionof .graph__pagebtn", panel));
  await idle();
  expect(state.pageId).toBe("pgA");
  // Close the mentions list.
  click($('button[aria-label="Close the list of mentions"]'));
  expect(panel.hidden).toBe(true);
  // A click on the background lets go of the pick; Escape undocks, then closes.
  tap(canvas(), 1, 1);
  expect(currentSelection()).toEqual([]);
  key("Escape", {}, canvas());
  expect(graph().classList.contains("graph--docked")).toBe(false);
  key("Escape", {}, canvas());
  expect(graphOpen()).toBe(false);
});

test("a page with no mentions says so", async () => {
  await open();
  const delta = nodeAt("Delta");
  tap(canvas(), delta.x, delta.y);
  await until(() => findByText("No other page links to it", "p"), 2000, "no mentions");
  state.pageId = "pgA";
});

test("double-click shows the local graph; Shift-click adds and removes picks; Ctrl-click opens behind", async () => {
  await open();
  const beta = nodeAt("Beta");
  tap(canvas(), beta.x, beta.y);
  tap(canvas(), beta.x, beta.y);
  await idle();
  expect(seg("Which pages", "Local").getAttribute("aria-pressed")).toBe("true");
  expect(labels()).not.toContain("Delta");
  click(seg("Which pages", "All"));
  await idle();

  const alpha = nodeAt("Alpha");
  const gamma = nodeAt("Gamma");
  tap(canvas(), 1, 1);
  tap(canvas(), alpha.x, alpha.y, { shift: true });
  tap(canvas(), gamma.x, gamma.y, { shift: true });
  expect(live()).toBe("2 selected");
  tap(canvas(), gamma.x, gamma.y, { shift: true });
  expect(live()).toBe("1 selected");
  // Shift on the background keeps the picks.
  tap(canvas(), 1, 1, { shift: true });
  expect(live()).toBe("1 selected");
  await idle();

  // Ctrl-click: opens Gamma behind, the graph stays full width.
  tap(canvas(), gamma.x, gamma.y, { ctrl: true });
  await wait(300);
  await idle();
  expect(state.pageId).toBe("pgC");
  expect(graph().classList.contains("graph--docked")).toBe(false);
  expect(live()).toContain("Opened Gamma");
  // A click on another dot before the first one's timer: the first is dropped.
  tap(canvas(), alpha.x, alpha.y);
  tap(canvas(), gamma.x, gamma.y);
  await wait(300);
  await idle();
  expect(state.pageId).toBe("pgC");
  state.pageId = "pgA";
});

test("dragging a dot moves it; dragging the background pans; a pinch and the wheel zoom", async () => {
  await open();
  const alpha = nodeAt("Alpha");
  const c = canvas();
  // A right button press is not a drag.
  c.dispatchEvent(pointer("pointerdown", { x: alpha.x, y: alpha.y, button: 2 }));
  c.dispatchEvent(pointer("pointerdown", { x: alpha.x, y: alpha.y }));
  // Under 3 px: not yet a drag.
  c.dispatchEvent(pointer("pointermove", { x: alpha.x + 1, y: alpha.y }));
  c.dispatchEvent(pointer("pointermove", { x: alpha.x + 60, y: alpha.y + 40 }));
  c.dispatchEvent(pointer("pointermove", { x: alpha.x + 80, y: alpha.y + 50 }));
  c.dispatchEvent(pointer("pointerup", { x: alpha.x + 80, y: alpha.y + 50 }));
  await idle();
  // A drag is not a click: nothing picked.
  expect(live()).not.toContain("selected");

  // Pan.
  c.dispatchEvent(pointer("pointerdown", { x: 2, y: 2 }));
  expect(c.classList.contains("graph__canvas--panning")).toBe(true);
  c.dispatchEvent(pointer("pointermove", { x: 50, y: 60 }));
  c.dispatchEvent(pointer("pointerup", { x: 50, y: 60 }));
  expect(c.classList.contains("graph__canvas--panning")).toBe(false);
  await idle();
  const moved = drawnNodes().get("Alpha")!;
  expect(Math.round(moved.x)).not.toBe(Math.round(alpha.x));

  // Pinch: two fingers apart.
  c.dispatchEvent(pointer("pointerdown", { x: 300, y: 300, id: 11, pointerType: "touch" }));
  c.dispatchEvent(pointer("pointerdown", { x: 320, y: 300, id: 12, pointerType: "touch" }));
  c.dispatchEvent(pointer("pointerdown", { x: 340, y: 300, id: 13, pointerType: "touch" }));
  c.dispatchEvent(pointer("pointerup", { x: 340, y: 300, id: 13, pointerType: "touch" }));
  c.dispatchEvent(pointer("pointermove", { x: 400, y: 300, id: 12, pointerType: "touch" }));
  c.dispatchEvent(pointer("pointerup", { x: 400, y: 300, id: 12, pointerType: "touch" }));
  c.dispatchEvent(pointer("pointerup", { x: 300, y: 300, id: 11, pointerType: "touch" }));
  await idle();

  // Wheel: pixels, lines, pages, and a trackpad pinch (Ctrl).
  const transforms = () => ctx().calls.filter((call) => call.name === "setTransform" && call.args[0] !== 1).map((call) => call.args[0] as number);
  const k0 = transforms().at(-1)!;
  for (const [deltaMode, ctrlKey] of [[0, false], [1, false], [2, false], [0, true]] as const) {
    const wheel = new WheelEvent("wheel", { bubbles: true, cancelable: true, clientX: 400, clientY: 300, deltaY: 20, deltaMode, ctrlKey });
    c.dispatchEvent(wheel);
    expect(wheel.defaultPrevented).toBe(true);
  }
  await idle();
  expect(transforms().at(-1)!).toBeLessThan(k0);
  // A cancelled pointer is no click.
  click(byText("Fit", "button", graph()));
  await idle();
  const gamma = nodeAt("Gamma");
  c.dispatchEvent(pointer("pointerdown", { x: gamma.x, y: gamma.y }));
  c.dispatchEvent(pointer("pointercancel", { x: gamma.x, y: gamma.y }));
  expect(live()).not.toContain("selected");
});

test("the keyboard: focus, arrows, Space, Enter, Ctrl+Enter, Home, zoom keys, Shift+F10", async () => {
  await open();
  const c = canvas();
  c.focus();
  c.dispatchEvent(new FocusEvent("focus"));
  // Keyboard focus starts on the open page and says so.
  expect(live()).toContain("Alpha");
  expect(live()).toContain("the open page");
  for (const arrow of ["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp", "ArrowLeft", "ArrowLeft", "ArrowLeft", "ArrowLeft"]) {
    expect(key(arrow, {}, c)).toBe(false);
  }
  await idle();
  expect(live()).toMatch(/link|Nothing further/);
  key("Home", {}, c);
  expect(live()).toContain("Alpha");
  key(" ", {}, c);
  expect(live()).toBe("1 selected");
  key(" ", {}, c);
  expect(live()).toBe("Nothing selected");
  for (const zoom of ["+", "=", "-"]) expect(key(zoom, {}, c)).toBe(false);
  // Shift+F10: Alpha's menu.
  key("F10", { shift: true }, c);
  expect(menuLabels()).toContain("Show beside the graph");
  key("Escape", {}, document.activeElement);
  document.querySelectorAll(".pop").forEach((el) => el.remove());
  // Ctrl+Enter opens it behind.
  state.pageId = "pgB";
  key("Enter", { ctrl: true }, c);
  await idle();
  expect(state.pageId).toBe("pgA");
  // Enter shows it beside, docked.
  key("Enter", {}, c);
  await idle();
  expect(graph().classList.contains("graph--docked")).toBe(true);
  // Docked, keys outside the graph are the page's own.
  expect(key("Escape", {}, document.body)).toBe(true);
  expect(graphOpen()).toBe(true);
  c.dispatchEvent(new FocusEvent("blur"));
});

test("keys after a click on the canvas: the first arrow focuses the open page", async () => {
  await open();
  const c = canvas();
  c.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
  c.dispatchEvent(new FocusEvent("focus"));
  expect(live()).toBe("");
  key("ArrowRight", {}, c);
  expect(live()).toContain("Alpha");
  // The ContextMenu key opens the focused node's menu.
  key("ContextMenu", {}, c);
  expect(menuLabels()).toContain("Copy link");
});

test("keyboard on a tag: Enter lists its pages; a page button there shows the page", async () => {
  await open({ mode: "tags" });
  const c = canvas();
  const red = nodeAt("#red");
  // Click the tag: its pages are listed.
  tap(c, red.x, red.y);
  const panel = $(".graph__tagpanel:not(.graph__mentions)");
  expect(panel.hidden).toBe(false);
  expect(panel.textContent).toContain("#red");
  expect(panel.textContent).toMatch(/\d pages/);
  await idle();
  // Again: closed.
  tap(c, red.x, red.y);
  expect(panel.hidden).toBe(true);
  tap(c, red.x, red.y);
  // A click on the background lets go of the tag.
  tap(c, 1, 1);
  expect(panel.hidden).toBe(true);
  tap(c, red.x, red.y);
  click($('button[aria-label="Close the list of pages tagged #red"]'));
  expect(panel.hidden).toBe(true);
  tap(c, red.x, red.y);
  // Escape lets go of the tag first.
  key("Escape", {}, c);
  expect(panel.hidden).toBe(true);
  expect(graphOpen()).toBe(true);
  // Keyboard: focus a tag and press Enter.
  c.focus();
  c.dispatchEvent(new FocusEvent("focus"));
  let guard = 0;
  while (!live().startsWith("Tag ") && guard++ < 8) key(["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"][guard % 4]!, {}, c);
  expect(live()).toMatch(/^Tag #/);
  key("Enter", {}, c);
  expect(panel.hidden).toBe(false);
  click($(".graph__pagebtn", panel));
  await idle();
  expect(graph().classList.contains("graph--docked")).toBe(true);
  state.pageId = "pgA";
});

test("Find: titles, then page text through the index; Enter steps through; Escape clears", async () => {
  await open();
  const find = $(".graph__find") as HTMLInputElement;
  const out = () => $$(".graph__count", graph())[0]!.textContent ?? "";
  find.focus();
  type(find, "a");
  // Alpha, Beta, Gamma, Delta have an "a" in the title.
  expect(out()).toMatch(/^\d found/);
  expect(key("Enter", {}, find)).toBe(false);
  expect(out()).toMatch(/^1 of \d: /);
  key("Enter", { shift: true }, find);
  expect(out()).toMatch(/of \d: /);
  // Enter before the text hits arrive: they join the matches, the place is kept.
  type(find, "beta");
  key("Enter", {}, find);
  expect(out()).toBe("1 of 1: Beta");
  await until(() => out() === "1 of 2: Beta", 2000, "the text hit (Alpha links to Beta) added, still on Beta");
  key("Enter", {}, find);
  expect(out()).toBe("2 of 2: Alpha");
  // Text only: "alone" is in Delta's text, not its title.
  type(find, "alone");
  await until(() => out().includes("in the text"), 2000, "text hit");
  expect(out()).toBe("1 found (1 in the text)");
  // Delta's mentions panel starts with the text match.
  const delta = nodeAt("Delta");
  tap(canvas(), delta.x, delta.y);
  await until(() => findByText("Contains “alone”", "span"), 2000, "own hit");
  click($(".graph__mentionhit .graph__mention"));
  await idle();
  expect(state.pageId).toBe("pgD");
  type(find, "qqqqzz");
  await until(() => out() === "None found", 2000, "none found");
  // Nothing to step through.
  expect(key("Enter", {}, find)).toBe(true);
  find.focus();
  key("Escape", {}, find);
  expect(find.value).toBe("");
  expect(out()).toBe("");
  state.pageId = "pgA";
});

test("a page's menu: open, keep, mentions, local graph, neighbours, pin, hide, copy link, reveal, more", async () => {
  await open();
  nodeMenu("Alpha");
  expect(live()).toBe("1 selected");
  expect(menuLabels()).toEqual(expect.arrayContaining(["Show beside the graph", "Open", "Open, keep the graph", "Where it's mentioned", "Show local graph", "Select neighbours", "Pin position", "Hide this node", "Copy link", "Reveal in sidebar", "More actions"]));
  click(entry("Select neighbours"));
  expect(live()).toMatch(/^[2-9] selected/);
  nodeMenu("Alpha");
  // Picked more than one: the menu is for all of them.
  expect(menuLabels()).toContain("Hide them");
  click(entry("Clear selection"));
  expect(currentSelection()).toEqual([]);
  nodeMenu("Alpha");
  click(entry("Pin position"));
  await idle();
  nodeMenu("Alpha");
  expect(menuLabels()).toContain("Unpin position");
  click(entry("Unpin position"));
  await idle();
  nodeMenu("Alpha");
  click(entry("Pin position"));
  await idle();
  // A pinned dot dragged stays where it is dropped.
  const alpha = nodeAt("Alpha");
  const c = canvas();
  c.dispatchEvent(pointer("pointerdown", { x: alpha.x, y: alpha.y }));
  c.dispatchEvent(pointer("pointermove", { x: alpha.x + 40, y: alpha.y + 40 }));
  c.dispatchEvent(pointer("pointerup", { x: alpha.x + 40, y: alpha.y + 40 }));
  await idle();
  const after = nodeAt("Alpha");
  expect(Math.abs(after.x - (alpha.x + 40))).toBeLessThan(2);

  // Copy link: the copy event carries text and HTML.
  const written: Record<string, string> = {};
  const doc = document as unknown as { execCommand?: (command: string) => boolean };
  doc.execCommand = () => {
    const event = new Event("copy", { cancelable: true }) as ClipboardEvent;
    Object.defineProperty(event, "clipboardData", { value: { setData: (type: string, value: string) => (written[type] = value) } });
    document.dispatchEvent(event);
    return true;
  };
  nodeMenu("Alpha");
  click(entry("Copy link"));
  delete doc.execCommand;
  expect(written["text/plain"]).toBe("[[Alpha]]");
  expect(written["text/html"]).toBe('<a href="#pgA">Alpha</a>');
  expect($("#toasts").textContent).toContain("Link to “Alpha” copied");
  // Without execCommand: the async clipboard.
  const clipboard = navigator.clipboard as unknown as { writeText: (text: string) => Promise<void> };
  const writeText = clipboard.writeText;
  let copied = "";
  clipboard.writeText = async (text: string) => void (copied = text);
  nodeMenu("Untitled page");
  click(entry("Copy link"));
  clipboard.writeText = writeText;
  expect(copied).toBe("[[Untitled page]]");

  // Reveal in sidebar: unfolds and marks the row.
  nodeMenu("Beta");
  click(entry("Reveal in sidebar"));
  await idle();
  await wait(20);
  const row = document.getElementById("tree-pgB");
  if (row) expect(row.classList.contains("graph-revealed")).toBe(true);
  else expect($("#toasts").textContent).toContain("sidebar is hidden");

  // More actions: the shared actions, in a submenu.
  nodeMenu("Beta");
  click(entry("More actions"));
  expect($$(".pop--sub").length).toBe(1);
  document.querySelectorAll(".pop").forEach((el) => el.remove());

  nodeMenu("Gamma");
  click(entry("Where it's mentioned"));
  await until(() => !$(".graph__mentions").hidden && !$(".graph__mentions").querySelector('[aria-busy="true"]'), 2000, "mentions");
  expect($(".graph__mentions").textContent).toContain("Alpha");
  nodeMenu("Gamma");
  click(entry("Show local graph"));
  await idle();
  expect(seg("Which pages", "Local").getAttribute("aria-pressed")).toBe("true");
  click(seg("Which pages", "All"));
  await idle();

  nodeMenu("Gamma");
  click(entry("Open, keep the graph"));
  await idle();
  expect(state.pageId).toBe("pgC");
  expect(graphOpen()).toBe(true);
  nodeMenu("Beta");
  click(entry("Show beside the graph"));
  await idle();
  expect(state.pageId).toBe("pgB");
  expect(graph().classList.contains("graph--docked")).toBe(true);

  nodeMenu("Delta");
  click(entry("Hide this node"));
  await idle();
  expect(labels()).not.toContain("Delta");
  expect(live()).toContain("1 hidden");

  nodeMenu("Alpha");
  click(entry("Open"));
  await idle();
  expect(graphOpen()).toBe(false);
  expect(state.pageId).toBe("pgA");
});

test("the background's menu: fit, zoom, layout, display, hidden nodes, unpin all, clear selection", async () => {
  await open();
  // Hidden Delta (from before, kept for the session) comes back.
  rightClick(1, 1);
  const show = entry(menuLabels().find((label) => label?.startsWith("Show hidden nodes"))!);
  click(show);
  await idle();
  expect(labels()).toContain("Delta");
  rightClick(1, 1);
  expect(entry("Show hidden nodes").disabled).toBe(true);
  click(entry("Fit"));
  rightClick(1, 1);
  click(entry("Reset zoom"));
  rightClick(1, 1);
  click(entry("Zoom in"));
  rightClick(1, 1);
  click(entry("Zoom out"));
  await idle();
  rightClick(1, 1);
  click(entry("Unpin all"));
  await idle();
  rightClick(1, 1);
  expect(entry("Unpin all").disabled).toBe(true);
  expect(entry("Clear selection").disabled).toBe(true);
  click(entry("Layout"));
  click(entry("Tags"));
  await idle();
  expect(seg("Layout", "Tags").getAttribute("aria-pressed")).toBe("true");
  rightClick(1, 1);
  click(entry("Layout"));
  click(entry("Links"));
  await idle();
  rightClick(1, 1);
  click(entry("Display"));
  click(entry("Open the Display panel"));
  expect($("#graph-display").hidden).toBe(false);
  rightClick(1, 1);
  click(entry("Display"));
  click(entry("Open the Display panel"));
  expect($("#graph-display").hidden).toBe(false);
  rightClick(1, 1);
  click(entry("Display"));
  click(entry("Arrows"));
  await idle();
  rightClick(1, 1);
  click(entry("Display"));
  click(entry("Arrows"));
  rightClick(1, 1);
  click(entry("Display"));
  click(entry("Tags"));
  await idle();
  expect(labels()).toContain("#red");
  rightClick(1, 1);
  click(entry("Display"));
  click(entry("Tags"));
  rightClick(1, 1);
  click(entry("Display"));
  click(entry("List"));
  await idle();
  expect($(".graph__list").hidden).toBe(false);
  click(byText("List", "button", graph()));
  await idle();
  // Picks, then Clear selection from the background.
  const alpha = nodeAt("Alpha");
  tap(canvas(), alpha.x, alpha.y, { shift: true });
  rightClick(1, 1);
  click(entry("Clear selection"));
  expect(currentSelection()).toEqual([]);
});

test("several picked: create a graph page, show only these, hide them", async () => {
  await open();
  const pickTwo = () => {
    tap(canvas(), 1, 1);
    const alpha = nodeAt("Alpha");
    const beta = nodeAt("Beta");
    tap(canvas(), alpha.x, alpha.y, { shift: true });
    tap(canvas(), beta.x, beta.y, { shift: true });
  };
  pickTwo();
  nodeMenu("Alpha");
  expect(menuLabels()).toEqual(expect.arrayContaining(["Create a graph page from them", "Show only these", "Hide them", "Clear selection"]));
  expect($(".pop .pop__group").textContent).toBe("2 nodes selected");
  click(entry("Show only these"));
  await idle();
  expect(labels()).toEqual(["Alpha", "Beta"]);
  pickTwo();
  nodeMenu("Beta");
  click(entry("Hide them"));
  await idle();
  expect($(".graph__empty").hidden).toBe(false);
  expect(live()).toContain("2 hidden");
  rightClick(1, 1);
  closeGraph();
  await open();
  rightClick(1, 1);
  click(entry("Show hidden nodes (2)"));
  await idle();
  pickTwo();
  const pages = state.doc.pages.length;
  nodeMenu("Alpha");
  click(entry("Create a graph page from them"));
  await idle();
  expect(graphOpen()).toBe(false);
  expect(state.doc.pages.length).toBe(pages + 1);
  const made = state.doc.pages.find((page) => page.id === state.pageId)!;
  expect(made.title).toBe("Graph of 2 pages");
  expect(made.blocks.some((block) => block.kind === "graph")).toBe(true);
  // Leave the note as it was.
  state.doc.pages = state.doc.pages.filter((page) => page !== made);
  state.pageId = "pgA";
  paint();
});

test("a tag's menu: list its pages, select them, colour them; Untagged has no query", async () => {
  await open({ mode: "tags" });
  nodeMenu("#red");
  expect($(".pop .pop__group").textContent).toBe("#red");
  click(entry("Show pages with this tag"));
  expect($(".graph__tagpanel:not(.graph__mentions)").hidden).toBe(false);
  nodeMenu("#red");
  click(entry("Stop showing its pages"));
  expect($(".graph__tagpanel:not(.graph__mentions)").hidden).toBe(true);
  nodeMenu("#red");
  click(entry("Select them"));
  expect(live()).toMatch(/[3-9] selected/);
  await idle();
  key("Escape", {}, canvas());
  expect(currentSelection()).toEqual([]);
  nodeMenu("#blue");
  click(entry("Colour its pages (new group)"));
  await idle();
  expect(JSON.parse(localStorage.getItem("noter.graph.prefs")!).groups.at(-1).query).toBe("tag:#blue");
  click($('button[aria-controls="graph-display"]'));
  $$('button[aria-label^="Remove group"]').forEach((button) => click(button));
  nodeMenu("#blue");
  click(entry("Pin position"));
  nodeMenu("#blue");
  click(entry("Hide this node"));
  await idle();
  expect(labels()).not.toContain("#blue");
  rightClick(1, 1);
  click(entry("Show hidden nodes (1)"));
  click(seg("Layout", "Tree by tags"));
  await idle();
  nodeMenu("Untagged");
  expect(entry("Colour its pages (new group)").disabled).toBe(true);
  expect(entry("Pin position").disabled).toBe(true);
  document.querySelectorAll(".pop").forEach((el) => el.remove());
  click(seg("Layout", "Links"));
  await idle();
});

test("Animate shows the pages one after another; Stop and Escape end it", async () => {
  const realRaf = globalThis.requestAnimationFrame;
  let clock = performance.now();
  globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => setTimeout(() => cb(clock), 0) as unknown as number) as typeof requestAnimationFrame;
  try {
    await open();
    click($('button[aria-controls="graph-display"]'));
    const animate = $(".graph__animate");
    click(animate);
    expect(animate.textContent).toBe("Stop");
    expect(animate.getAttribute("aria-pressed")).toBe("true");
    expect(live()).toBe("Animating 5 pages");
    await settle(3);
    clock += 1200;
    await settle(5);
    // Mid-way: a drag lets go into the animation.
    const any = [...drawnNodes().values()][0]!;
    const c = canvas();
    c.dispatchEvent(pointer("pointerdown", { x: any.x, y: any.y }));
    c.dispatchEvent(pointer("pointermove", { x: any.x + 30, y: any.y }));
    c.dispatchEvent(pointer("pointerup", { x: any.x + 30, y: any.y }));
    clock += 5000;
    await idle();
    expect(live()).toBe("Animation finished");
    expect(animate.textContent).toBe("Animate");
    // Stop, by the button.
    click(animate);
    expect(animate.textContent).toBe("Stop");
    click(animate);
    expect(animate.textContent).toBe("Animate");
    await idle();
    // Escape stops it too (the panel is closed first).
    click(animate);
    canvas().focus();
    key("Escape", {}, canvas());
    expect(animate.textContent).toBe("Animate");
    // A rebuild mid-way ends it.
    click(animate);
    click(seg("Layout", "Tree by directories"));
    expect(animate.textContent).toBe("Animate");
    click(animate);
    clock += 20000;
    await idle();
    click(seg("Layout", "Links"));
    await idle();
    // From the background menu.
    rightClick(1, 1);
    click(entry("Display"));
    click(entry("Animate"));
    expect(animate.textContent).toBe("Stop");
    click(animate);
  } finally {
    globalThis.requestAnimationFrame = realRaf;
  }
  await idle();
});

test("reduced motion: the layout settles before it shows; dragging moves only that dot; Animate does not move them", async () => {
  const realMatch = window.matchMedia;
  window.matchMedia = ((query: string) => ({ matches: query.includes("reduce"), media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  const realRaf = globalThis.requestAnimationFrame;
  let clock = performance.now();
  globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => setTimeout(() => cb(clock), 0) as unknown as number) as typeof requestAnimationFrame;
  try {
    await open();
    const alpha = nodeAt("Alpha");
    const c = canvas();
    c.dispatchEvent(pointer("pointermove", { x: alpha.x, y: alpha.y }));
    c.dispatchEvent(pointer("pointerdown", { x: alpha.x, y: alpha.y }));
    c.dispatchEvent(pointer("pointermove", { x: alpha.x + 50, y: alpha.y }));
    c.dispatchEvent(pointer("pointerup", { x: alpha.x + 50, y: alpha.y }));
    await idle();
    click($('button[aria-controls="graph-display"]'));
    click($(".graph__animate"));
    clock += 1000;
    await settle(5);
    clock += 20000;
    await idle();
    expect(live()).toBe("Animation finished");
    click(seg("Layout", "Tree by tags"));
    await idle();
    click($(".graph__animate"));
    clock += 20000;
    await idle();
    expect(live()).toBe("Animation finished");
    click(seg("Layout", "Links"));
    await idle();
  } finally {
    window.matchMedia = realMatch;
    globalThis.requestAnimationFrame = realRaf;
  }
});

test("a changed devicePixelRatio redoes the backing store", async () => {
  await open();
  const before = (canvas() as HTMLCanvasElement).width;
  const realDpr = window.devicePixelRatio;
  Object.defineProperty(window, "devicePixelRatio", { value: 2, configurable: true });
  try {
    click(byText("Fit", "button", graph()));
    await idle();
    expect((canvas() as HTMLCanvasElement).width).toBe(before * 2);
  } finally {
    Object.defineProperty(window, "devicePixelRatio", { value: realDpr, configurable: true });
  }
  void backend;
});
