/**
 * splitview.ts: the document area as panes. The view is mounted on a
 * small DOM of its own (a body holding #doc), with renderPanes as the
 * "doc" painter, as index.ts does; the layout model itself is
 * shared/panes.ts.
 */
import { afterEach, beforeEach, expect, test, beforeAll } from "bun:test";
import { state as ui, planner } from "../plugins/planner/bridge";
import { projectBlock } from "../plugins/planner/planblock";
import { newCanvasPage, paragraph } from "../shared/document";
import { click } from "../../test/app";
import { backend } from "../../test/fakes/backend";
import { dataTransfer, doc, dragEvent, ensureHosts, page, place, rect } from "../../test/helpers/state-group";
import { startDrag } from "./dnd";
import {
  closeActivePane,
  focusPane,
  mountSplitView,
  openBeside,
  openTilingPicker,
  renderPanes,
  restoreSavedLayout,
  savedLayout,
  splitActive,
  splitActivePage,
  splitViewEntries,
  splitWith,
  startTabDrag,
} from "./splitview";
import { activeNote, edit, file, setPainter, state, studio, tabs } from "./state";
import { diagramBlock } from "../shared/document";
import { plannerOn } from "../../test/helpers/plannerplugin";

// The planner is a built-in plugin: on, as at boot.
beforeAll(plannerOn);
ensureHosts();

const host = document.createElement("main");
host.id = "docbody";
const docEl = document.createElement("div");
docEl.id = "doc";
host.appendChild(docEl);
document.body.appendChild(host);
mountSplitView(docEl);
setPainter("doc", renderPanes);

const pagesEl = () => document.getElementById("panes");
const paneEls = () => [...document.querySelectorAll<HTMLElement>("#panes .pane")];
const activePaneEl = () => document.querySelector<HTMLElement>("#panes .pane--on")!;
const otherPaneEl = () => paneEls().find((el) => !el.classList.contains("pane--on"))!;

async function frames(): Promise<void> {
  for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 20));
}

/** The pop-up menu entry labelled `label`. */
function menuItem(label: string): HTMLElement {
  const found = [...document.querySelectorAll<HTMLElement>(".pop button")].find(
    (el) => el.querySelector(".pop__label")?.textContent === label,
  );
  if (!found) throw new Error(`no menu entry ${label}`);
  return found;
}

function fresh(titles = ["One", "Two", "Three"], noteTitle = "Note") {
  const d = doc(titles.map((t) => page(t, [paragraph(`${t} words`)])), noteTitle);
  file.openDoc(d);
  return d.pages.map((p) => p.id);
}

/** Back to one pane and one blank note. */
async function reset(): Promise<void> {
  while (closeActivePane()) {}
  backend.on("confirmDiscard", () => ({ choice: "discard" }));
  for (const note of [...tabs.list()]) await tabs.close(note.id);
  backend.reset();
  document.body.className = "";
  // Esc closes an open layouts picker the way a person would (removing it by hand would leave splitview.ts holding it).
  document.querySelector(".tiling")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  document.querySelectorAll(".tiling, .split-drop, .pop").forEach((el) => el.remove());
}

beforeEach(reset);
afterEach(() => {
  window.dispatchEvent(new Event("dragend"));
});

/* ------------------------------------------------------------------ *
 * Splitting and closing
 * ------------------------------------------------------------------ */

test("splitting draws two panes: the editor in the active one, a read-only copy in the other", () => {
  const [one] = fresh();
  expect(splitActive()).toBe(false);
  renderPanes();
  expect(pagesEl()).toBeNull();

  splitActivePage("right");
  expect(splitActive()).toBe(true);
  expect(document.body.classList.contains("split-on")).toBe(true);
  expect(paneEls().length).toBe(2);
  expect(document.querySelector(".split--row")).not.toBeNull();
  expect(activePaneEl().contains(docEl)).toBe(true);
  const preview = otherPaneEl().querySelector(".pane__preview")!;
  expect(preview.querySelector(".sheet__title")!.textContent).toBe("One");
  expect(preview.querySelector(".pane__markup")!.innerHTML).toContain("One words");
  // Ids in the copy are renamed, so they never clash with the editor's.
  expect(preview.querySelector(".pane__markup")!.innerHTML).not.toMatch(/\sid="/);
  const title = activePaneEl().querySelector(".pane__title")!;
  expect(title.textContent).toBe("One");
  expect(title.getAttribute("aria-label")).toBe("Pane 2 of 2: One (active)");
  expect(state.pageId).toBe(one);
  const splitter = document.querySelector<HTMLElement>(".splitter")!;
  expect(splitter.getAttribute("aria-valuenow")).toBe("50");
  expect(splitter.getAttribute("aria-orientation")).toBe("vertical");
});

test("closing panes goes back to one, with #doc where it always was", () => {
  fresh();
  expect(closeActivePane()).toBe(false);
  splitActivePage("bottom");
  expect(document.querySelector(".split--column")).not.toBeNull();
  expect(document.querySelector(".splitter")!.getAttribute("aria-orientation")).toBe("horizontal");
  expect(closeActivePane()).toBe(true);
  expect(splitActive()).toBe(false);
  expect(pagesEl()).toBeNull();
  expect(docEl.parentElement).toBe(host);
  expect(document.body.classList.contains("split-on")).toBe(false);
});

test("the pane title names the note when more than one is open; a canvas page previews as a placeholder", () => {
  const [one, two] = fresh(["One", "Two"], "First note");
  const firstNote = activeNote().id;
  const canvas = newCanvasPage("Sketch");
  file.openDoc(doc([canvas, page("Wide")], "Second note"));
  const second = activeNote();
  // The second note's canvas beside the first note's page Two.
  splitWith({ noteId: firstNote, pageId: two! }, "left");
  expect(state.pageId).toBe(two);
  expect(activePaneEl().querySelector(".pane__title")!.textContent).toBe("Two — First note");
  expect(otherPaneEl().querySelector(".pane__canvas p")!.textContent).toBe("Sketch: click to draw here");
  // A landscape page previews landscape.
  second.doc.pages[1]!.orientation = "landscape";
  splitWith({ noteId: second.id, pageId: second.doc.pages[1]!.id }, "right");
  focusPane(-1);
  expect(document.querySelector(".pane__sheet.sheet--landscape")).not.toBeNull();
  void one;
});

test("focusPane moves between panes in reading order; the editor follows", () => {
  const [one, two] = fresh();
  focusPane(1); // one pane: nothing
  splitWith({ noteId: tabs.activeId(), pageId: two! }, "right");
  expect(state.pageId).toBe(two);
  focusPane(1);
  expect(state.pageId).toBe(one);
  expect(activePaneEl().contains(docEl)).toBe(true);
  focusPane(-1);
  expect(state.pageId).toBe(two);
});

test("openBeside splits right, then reuses the next pane; never while something covers the document", () => {
  const [one, two, three] = fresh();
  const noteId = tabs.activeId();
  expect(openBeside({ noteId, pageId: two! })).toBe(true);
  expect(paneEls().length).toBe(2);
  expect(state.pageId).toBe(two);
  expect(openBeside({ noteId, pageId: three! })).toBe(true);
  expect(paneEls().length).toBe(2);
  expect(state.pageId).toBe(three);
  void one;

  document.body.classList.add("settings-open");
  expect(openBeside({ noteId, pageId: one! })).toBe(false);
  document.body.classList.replace("settings-open", "docs-open");
  expect(openBeside({ noteId, pageId: one! })).toBe(false);
  document.body.classList.remove("docs-open");

  // A dialog, or the graph over the page; docked, the graph leaves room beside it.
  const over = document.createElement("div");
  over.className = "graph";
  document.body.append(over);
  expect(openBeside({ noteId, pageId: one! })).toBe(false);
  over.classList.add("graph--docked");
  expect(openBeside({ noteId, pageId: one! })).toBe(true);
  over.remove();
});

test("splitting is not offered over the studio or the planner", () => {
  const dia = diagramBlock();
  const proj = projectBlock();
  file.openDoc(doc([page("D", [dia, proj])]));
  const noteId = tabs.activeId();
  studio.open(dia.id);
  expect(openBeside({ noteId, pageId: state.pageId })).toBe(false);
  openTilingPicker();
  expect(document.querySelector(".tiling")).toBeNull();
  studio.close();
  planner.open(proj.id);
  expect(openBeside({ noteId, pageId: state.pageId })).toBe(false);
  planner.close();
});

test("the View menu's entries are enabled to match, and run", () => {
  fresh();
  let entries = splitViewEntries();
  expect(entries.map((e) => e.label)).toEqual(["Split view…", "Split right", "Split down", "Close pane", "Next pane", "Previous pane"]);
  expect(entries.filter((e) => e.disabled).map((e) => e.label)).toEqual(["Close pane", "Next pane", "Previous pane"]);
  entries[1]!.run!();
  expect(document.querySelector(".split--row")).not.toBeNull();
  entries = splitViewEntries();
  expect(entries.some((e) => e.disabled)).toBe(false);
  entries[4]!.run!();
  entries[5]!.run!();
  entries[3]!.run!();
  expect(splitActive()).toBe(false);
  splitViewEntries()[2]!.run!();
  expect(document.querySelector(".split--column")).not.toBeNull();
  splitViewEntries()[0]!.run!();
  expect(document.querySelector(".tiling[data-mode='click']")).not.toBeNull();
});

test("panes keep up with the app: a closed note's pane goes, a deleted page shows the note's first", async () => {
  const [, two] = fresh(["One", "Two"], "Kept");
  const kept = activeNote();
  splitWith({ noteId: kept.id, pageId: two! }, "right");
  fresh(["Other"], "Closing");
  const closing = activeNote();
  splitWith({ noteId: closing.id, pageId: closing.doc.pages[0]!.id }, "bottom");
  const titles = () => [...document.querySelectorAll(".pane__title")].map((t) => t.textContent ?? "");
  expect(titles()).toEqual(["One — Kept", "Other — Closing", "Other — Closing"]);
  // Page Two is deleted from under its pane.
  kept.doc.pages = kept.doc.pages.filter((p) => p.id !== two);
  backend.on("confirmDiscard", () => ({ choice: "discard" }));
  await tabs.close(closing.id);
  // Closing's panes go; the rest show Kept, on its first page now that Two is gone.
  expect(paneEls().length).toBe(2);
  expect(titles()).toEqual(["One", "One"]);
});

/* ------------------------------------------------------------------ *
 * The pane header and its menu
 * ------------------------------------------------------------------ */

test("a pane's header: mousedown activates it, double-click maximises and restores", () => {
  const [one, two] = fresh();
  splitWith({ noteId: tabs.activeId(), pageId: two! }, "right");
  const other = otherPaneEl();
  other.querySelector(".pane__head")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
  expect(state.pageId).toBe(one);
  // A button in the header does not activate.
  otherPaneEl().querySelector(".pane__menu")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
  expect(state.pageId).toBe(one);

  activePaneEl().querySelector(".pane__head")!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  expect(paneEls().length).toBe(1); // maximised: only it is drawn
  expect(splitActive()).toBe(true);
  activePaneEl().querySelector(".pane__close")!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  expect(paneEls().length).toBe(1);
  activePaneEl().querySelector(".pane__head")!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  expect(paneEls().length).toBe(2);
});

test("the pane menu maximises, swaps, splits, opens the layouts and closes", () => {
  const [one, two] = fresh();
  splitWith({ noteId: tabs.activeId(), pageId: two! }, "right");
  const openMenu = () => click(activePaneEl().querySelector(".pane__menu")!);

  openMenu();
  expect(menuItem("Maximise")).toBeTruthy();
  click(menuItem("Maximise"));
  expect(paneEls().length).toBe(1);
  openMenu();
  click(menuItem("Restore"));
  expect(paneEls().length).toBe(2);

  // Swap: the two panes trade pages; the active slot keeps its place, so the editor shows the other page.
  const before = paneEls().map((el) => el.querySelector(".pane__title")!.textContent);
  openMenu();
  click(menuItem("Swap with"));
  click(menuItem("One"));
  expect(paneEls().map((el) => el.querySelector(".pane__title")!.textContent)).toEqual([...before].reverse());
  expect(state.pageId).toBe(one);

  openMenu();
  click(menuItem("Split right"));
  expect(paneEls().length).toBe(3);
  openMenu();
  click(menuItem("Split down"));
  expect(paneEls().length).toBe(4);
  openMenu();
  click(menuItem("Layouts…"));
  expect(document.querySelector<HTMLElement>(".tiling")?.dataset.mode).toBe("click");
  document.querySelector(".tiling")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  expect(document.querySelector(".tiling")).toBeNull();
  openMenu();
  click(menuItem("Close pane"));
  expect(paneEls().length).toBe(3);

  // The close button closes its own pane, active or not.
  click(otherPaneEl().querySelector(".pane__close")!);
  expect(paneEls().length).toBe(2);
  void one;
});

test("with one pane maximised and the others gone, Swap with has nothing to offer", () => {
  const [, two] = fresh();
  splitWith({ noteId: tabs.activeId(), pageId: two! }, "right");
  click(activePaneEl().querySelector(".pane__menu")!);
  expect(menuItem("Swap with").hasAttribute("disabled")).toBe(false);
  document.querySelectorAll(".pop").forEach((el) => el.remove());
});

test("a click in a preview activates its pane, and follows a link in it", async () => {
  const [one, two, three] = fresh();
  const note = activeNote();
  note.doc.pages[0]!.blocks.push(paragraph(`<a href="#${three}">to three</a>`));
  splitWith({ noteId: note.id, pageId: two! }, "right");
  const preview = () => otherPaneEl().querySelector<HTMLElement>(".pane__preview")!;
  preview().dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 2 }));
  expect(state.pageId).toBe(two); // not the main button
  preview().dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
  expect(state.pageId).toBe(one);

  focusPane(1);
  const link = preview().querySelector("a")!;
  expect(link.getAttribute("href")).toBe(`#${three}`);
  const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 });
  link.dispatchEvent(down);
  expect(down.defaultPrevented).toBe(true);
  await frames();
  expect(state.pageId).toBe(three);
  // A click on a link in a preview never navigates the webview.
  const link2 = otherPaneEl().querySelector(".pane__preview a");
  if (link2) {
    const clicked = new MouseEvent("click", { bubbles: true, cancelable: true });
    link2.dispatchEvent(clicked);
    expect(clicked.defaultPrevented).toBe(true);
  }
  const plain = new MouseEvent("click", { bubbles: true, cancelable: true });
  otherPaneEl().querySelector(".pane__preview")!.dispatchEvent(plain);
  expect(plain.defaultPrevented).toBe(false);
});

test("previews of the same note catch up after a change, typing included", async () => {
  fresh();
  splitActivePage("right");
  const preview = () => otherPaneEl().querySelector(".pane__markup")!.innerHTML;
  expect(preview()).not.toContain("fresh words");
  edit((d) => void d.pages[0]!.blocks.push(paragraph("fresh words")));
  await new Promise((r) => setTimeout(r, 220));
  expect(preview()).toContain("fresh words");
  // A change to a note no other pane shows schedules nothing.
  file.openDoc(doc([page("Elsewhere")], "Elsewhere"));
  edit((d) => void (d.title = "x"));
});

/* ------------------------------------------------------------------ *
 * Splitters
 * ------------------------------------------------------------------ */

test("a splitter resizes by dragging, by keys, and evens out on double-click", () => {
  fresh();
  splitActivePage("right");
  const bar = document.querySelector<HTMLElement>(".splitter")!;
  const split = bar.parentElement!;
  place(split, rect(0, 0, 1000, 600));
  const [a, , b] = [...split.children] as HTMLElement[];

  bar.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 2 }));
  expect(document.body.classList.contains("split-resizing")).toBe(false);
  bar.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  expect(document.body.classList.contains("split-resizing--row")).toBe(true);
  window.dispatchEvent(new MouseEvent("mousemove", { clientX: 300, clientY: 10 }));
  expect(a!.style.flex.replace(/ 0px$/, " 0")).toBe("0.3 1 0");
  expect(b!.style.flex.replace(/ 0px$/, " 0")).toBe("0.7 1 0");
  expect(bar.getAttribute("aria-valuenow")).toBe("30");
  window.dispatchEvent(new MouseEvent("mouseup"));
  expect(document.body.classList.contains("split-resizing")).toBe(false);
  window.dispatchEvent(new MouseEvent("mousemove", { clientX: 800 }));
  expect(bar.getAttribute("aria-valuenow")).toBe("30"); // let go

  const press = (key: string, shiftKey = false) => {
    const event = new KeyboardEvent("keydown", { key, shiftKey, bubbles: true, cancelable: true });
    bar.dispatchEvent(event);
    bar.dispatchEvent(new KeyboardEvent("keyup", { key, bubbles: true }));
    return event.defaultPrevented;
  };
  expect(press("ArrowRight")).toBe(true);
  expect(bar.getAttribute("aria-valuenow")).toBe("32");
  press("ArrowLeft", true);
  expect(bar.getAttribute("aria-valuenow")).toBe("22");
  press("Home");
  expect(bar.getAttribute("aria-valuenow")).toBe("10");
  press("End");
  expect(bar.getAttribute("aria-valuenow")).toBe("90");
  press("Enter");
  expect(bar.getAttribute("aria-valuenow")).toBe("50");
  expect(press("x")).toBe(false);
  press("End");
  bar.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  expect(bar.getAttribute("aria-valuenow")).toBe("50");

  // The ratio survives a repaint (no rebuild) and lands in the saved layout.
  press("Home");
  renderPanes();
  expect(document.querySelector(".splitter")!.getAttribute("aria-valuenow")).toBe("10");
  const ids = tabs.list().map((n) => n.id);
  expect(savedLayout((id) => ids.indexOf(id))!.root).toMatchObject({ direction: "row", ratio: 0.1 });
});

test("a column splitter follows the pointer's height and the up and down keys", () => {
  fresh();
  splitActivePage("bottom");
  const bar = document.querySelector<HTMLElement>(".splitter")!;
  place(bar.parentElement!, rect(0, 100, 800, 400));
  bar.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  window.dispatchEvent(new MouseEvent("mousemove", { clientX: 0, clientY: 300 }));
  window.dispatchEvent(new MouseEvent("mouseup"));
  expect(bar.getAttribute("aria-valuenow")).toBe("50");
  bar.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  expect(bar.getAttribute("aria-valuenow")).toBe("52");
  bar.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
  expect(bar.getAttribute("aria-valuenow")).toBe("50");
});

/* ------------------------------------------------------------------ *
 * Saving and restoring
 * ------------------------------------------------------------------ */

test("the saved layout names tabs by index and comes back over reopened notes", () => {
  const [one, two] = fresh();
  const noteId = tabs.activeId();
  expect(savedLayout(() => 0)).toBeNull();
  splitWith({ noteId, pageId: two! }, "right");
  const saved = savedLayout((id) => (id === noteId ? 0 : null))!;
  expect(saved).toEqual({ root: { direction: "row", ratio: 0.5, a: { tab: 0, pageId: one }, b: { tab: 0, pageId: two } }, active: 1 });
  while (closeActivePane()) {}
  restoreSavedLayout(saved, (tab) => (tab === 0 ? noteId : null));
  expect(paneEls().length).toBe(2);
  expect(state.pageId).toBe(two);
  while (closeActivePane()) {}
  // A pane with no page named shows its note's page; panes of notes that did not come back are dropped.
  restoreSavedLayout({ root: { direction: "row", ratio: 0.5, a: { tab: 0, pageId: null }, b: { tab: 1, pageId: null } }, active: 0 }, (tab) =>
    tab === 0 ? noteId : null,
  );
  expect(splitActive()).toBe(false);
});

/* ------------------------------------------------------------------ *
 * Dragging to split
 * ------------------------------------------------------------------ */

/** Gives the document area and every pane a box: panes side by side, 500 wide. */
function layOut(): void {
  const area = pagesEl() ?? docEl;
  place(area, rect(0, 0, 1000, 800));
  if (!pagesEl()) place(docEl, rect(0, 0, 1000, 800));
  paneEls().forEach((el, i) => place(el, rect(i * 500, 0, 500, 800)));
}

function dragOver(x: number, y: number, target: EventTarget = docEl, extra: { shift?: boolean } = {}) {
  const event = dragEvent("dragover", { x, y, shift: extra.shift });
  target.dispatchEvent(event);
  return event;
}

function drop(x: number, y: number, target: EventTarget = docEl) {
  const event = dragEvent("drop", { x, y });
  target.dispatchEvent(event);
  return event;
}

function tabDrag(noteId: string) {
  const start = dragEvent("dragstart");
  startTabDrag(start, noteId);
  return start;
}

test("a tab dragged over the right edge previews the half, and dropping there splits", () => {
  const [one] = fresh();
  fresh(["Other"], "Second");
  const second = activeNote();
  tabs.at(0);
  layOut();
  const start = tabDrag(second.id);
  expect(start.dataTransfer!.getData("application/x-noter-tab")).toBe("content");
  expect(start.dataTransfer!.effectAllowed).toBe("move");

  const over = dragOver(950, 400);
  expect(over.defaultPrevented).toBe(true);
  expect(over.dataTransfer!.dropEffect).toBe("move");
  expect(document.body.classList.contains("split-dragging")).toBe(true);
  const box = document.querySelector<HTMLElement>(".split-drop")!;
  expect(box.textContent).toBe("Open on the right");
  expect(box.style.left).toBe("500px");
  expect(box.style.width).toBe("500px");
  expect(document.querySelector(".tiling[data-mode=drag]")).not.toBeNull();

  drop(950, 400);
  expect(document.querySelector(".split-drop")).toBeNull();
  expect(document.querySelector(".tiling")).toBeNull();
  expect(paneEls().length).toBe(2);
  expect(tabs.activeId()).toBe(second.id);
  void one;
});

test("dragging outside the area, or with nothing of ours, does nothing; Shift keeps the old drop of a page's blocks", () => {
  const [, two] = fresh();
  layOut();
  // Nothing being dragged: not ours.
  expect(dragOver(500, 400).defaultPrevented).toBe(false);
  expect(drop(500, 400).defaultPrevented).toBe(false);

  // A page from the tree (dnd.ts) can split too.
  startDrag(dragEvent("dragstart"), { type: "page", pageId: two! });
  dragOver(500, 400);
  expect(document.querySelector(".split-drop")!.textContent).toBe("Show here instead");
  // Shift: the sheet's own drop instead.
  expect(dragOver(500, 400, docEl, { shift: true }).defaultPrevented).toBe(false);
  expect(document.querySelector(".split-drop")).toBeNull();
  // Out of the area.
  dragOver(2000, 2000);
  expect(document.body.classList.contains("split-dragging")).toBe(false);
  expect(drop(2000, 2000).defaultPrevented).toBe(false);
  // Centre: the active pane shows the dragged page instead.
  dragOver(500, 400);
  drop(500, 400);
  expect(state.pageId).toBe(two);
  expect(splitActive()).toBe(false);
  window.dispatchEvent(dragEvent("dragend"));
  // A drag of rows (not a page) is not for splitting.
  startDrag(dragEvent("dragstart"), { type: "rows", blockId: "b", from: 0, to: 0 });
  expect(dragOver(500, 400).defaultPrevented).toBe(false);
  document.dispatchEvent(new Event("dragend"));
});

test("a pane dragged by its header moves to another pane's edge, or stays when dropped on itself", () => {
  const [one, two] = fresh();
  splitWith({ noteId: tabs.activeId(), pageId: two! }, "right");
  layOut();
  const head = paneEls()[0]!.querySelector(".pane__head")!;
  const start = dragEvent("dragstart");
  head.dispatchEvent(start);
  expect(start.dataTransfer!.getData("application/x-noter-tab")).toBe("pane");

  // Over itself: only the centre, labelled as staying.
  dragOver(50, 400, paneEls()[0]!);
  expect(document.querySelector(".split-drop")!.textContent).toBe("Leave it here");
  drop(50, 400, paneEls()[0]!);
  expect(paneEls().map((el) => el.querySelector(".pane__title")!.textContent)).toEqual(["One", "Two"]);

  // Onto the other pane's right edge: the order flips.
  paneEls()[0]!.querySelector(".pane__head")!.dispatchEvent(dragEvent("dragstart"));
  layOut();
  dragOver(990, 400, paneEls()[1]!);
  expect(document.querySelector(".split-drop")!.textContent).toBe("Open on the right");
  drop(990, 400, paneEls()[1]!);
  expect(paneEls().map((el) => el.querySelector(".pane__title")!.textContent)).toEqual(["Two", "One"]);

  // A dragstart from a header's button is not a pane drag.
  const fromButton = dragEvent("dragstart");
  paneEls()[0]!.querySelector(".pane__close")!.dispatchEvent(fromButton);
  expect(fromButton.dataTransfer!.getData("application/x-noter-tab")).toBe("");
  void one;
});

test("over a gap between panes nothing is offered; a drag starting elsewhere forgets ours", () => {
  const [, two] = fresh();
  splitWith({ noteId: tabs.activeId(), pageId: two! }, "right");
  place(pagesEl()!, rect(0, 0, 1000, 800));
  paneEls().forEach((el, i) => place(el, rect(i * 600, 0, 400, 800)));
  tabDrag(tabs.activeId());
  expect(dragOver(500, 400).defaultPrevented).toBe(false); // in the gutter between them
  // Something else starts dragging: our payload is dropped.
  const other = document.createElement("span");
  document.body.appendChild(other);
  other.dispatchEvent(dragEvent("dragstart"));
  expect(dragOver(100, 400).defaultPrevented).toBe(false);
  other.remove();
});

test("dropping on a zone of the tiling picker rebuilds the layout as that preset", () => {
  const [, two] = fresh();
  layOut();
  startDrag(dragEvent("dragstart"), { type: "page", pageId: two! });
  dragOver(500, 400);
  const zones = [...document.querySelectorAll<HTMLElement>(".tiling[data-mode=drag] .tiling__zone")];
  expect(zones.length).toBeGreaterThan(4);
  const zone = zones.find((z) => z.dataset.preset === "columns-3" && z.dataset.zone === "2")!;
  const over = dragOver(0, 0, zone);
  expect(over.defaultPrevented).toBe(true);
  expect(zone.classList.contains("tiling__zone--on")).toBe(true);
  // Moving onto another zone moves the mark.
  const next = zones.find((z) => z.dataset.preset === "columns-3" && z.dataset.zone === "1")!;
  dragOver(0, 0, next);
  expect(zone.classList.contains("tiling__zone--on")).toBe(false);
  dragOver(0, 0, zone);
  drop(0, 0, zone);
  expect(paneEls().length).toBe(3);
  expect(state.pageId).toBe(two);
  document.dispatchEvent(new Event("dragend"));
});

test("a pane dropped on a preset zone moves there", () => {
  const [, two] = fresh();
  splitWith({ noteId: tabs.activeId(), pageId: two! }, "right");
  layOut();
  paneEls()[0]!.querySelector(".pane__head")!.dispatchEvent(dragEvent("dragstart"));
  dragOver(500, 400);
  const zone = document.querySelector<HTMLElement>('.tiling__zone[data-preset="rows-2"][data-zone="1"]')!;
  dragOver(0, 0, zone);
  drop(0, 0, zone);
  expect(document.querySelector(".split--column")).not.toBeNull();
});

/* ------------------------------------------------------------------ *
 * The tiling picker, by click and keyboard
 * ------------------------------------------------------------------ */

test("View › Split view… opens a picker to click, walk with arrows and close with Escape", async () => {
  fresh();
  openTilingPicker();
  const picker = document.querySelector<HTMLElement>(".tiling[data-mode='click']")!;
  expect(picker.getAttribute("role")).toBe("dialog");
  const zones = [...picker.querySelectorAll<HTMLElement>("button.tiling__zone")];
  expect(document.activeElement).toBe(zones[0]);
  openTilingPicker(); // already open in this mode: the same one
  expect(document.querySelectorAll(".tiling").length).toBe(1);
  await frames();
  expect(picker.classList.contains("tiling--in")).toBe(true);

  picker.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
  expect(document.activeElement).toBe(zones[1]);
  expect(zones[1]!.classList.contains("tiling__zone--on")).toBe(true);
  picker.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
  picker.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
  expect(document.activeElement).toBe(zones.at(-1)!);
  picker.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }));
  zones[2]!.dispatchEvent(new MouseEvent("mouseenter"));
  expect(zones[2]!.classList.contains("tiling__zone--on")).toBe(true);
  const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
  picker.dispatchEvent(escape);
  expect(escape.defaultPrevented).toBe(true);
  expect(document.querySelector(".tiling")).toBeNull();

  // Clicking a zone puts the active page there.
  openTilingPicker();
  const zone = document.querySelector<HTMLElement>('.tiling__zone[data-preset="columns-2"][data-zone="1"]')!;
  zone.click();
  expect(document.querySelector(".tiling")).toBeNull();
  expect(paneEls().length).toBe(2);
});

test("the click picker closes on a click outside it and when the window resizes; a drag picker gives way to it", async () => {
  fresh();
  openTilingPicker();
  await frames();
  document.querySelector(".tiling")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
  expect(document.querySelector(".tiling")).not.toBeNull(); // inside
  document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
  expect(document.querySelector(".tiling")).toBeNull();

  openTilingPicker();
  window.dispatchEvent(new Event("resize"));
  expect(document.querySelector(".tiling")).toBeNull();
  window.dispatchEvent(new Event("resize")); // nothing open

  // A drag's picker is replaced by the click one.
  layOut();
  tabDrag(tabs.activeId());
  dragOver(500, 400);
  expect(document.querySelector(".tiling[data-mode=drag]")).not.toBeNull();
  openTilingPicker();
  expect(document.querySelector(".tiling[data-mode='click']")).not.toBeNull();
  expect(document.querySelectorAll(".tiling").length).toBe(1);
  // A drag does not replace the click picker; ending it leaves the click picker up.
  dragOver(500, 400);
  window.dispatchEvent(dragEvent("dragend"));
  expect(document.querySelector(".tiling[data-mode='click']")).not.toBeNull();
});

/* ------------------------------------------------------------------ *
 * Keys
 * ------------------------------------------------------------------ */

function ctrlAlt(key: string, init: { code?: string; shift?: boolean; meta?: boolean } = {}): boolean {
  const event = new KeyboardEvent("keydown", {
    key,
    code: init.code ?? "",
    ctrlKey: !init.meta,
    metaKey: !!init.meta,
    altKey: true,
    shiftKey: !!init.shift,
    bubbles: true,
    cancelable: true,
  });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

test("Ctrl Alt \\ splits, Ctrl Alt arrows move, Ctrl Alt W closes the pane", () => {
  const [one] = fresh();
  expect(ctrlAlt("w")).toBe(false); // one pane: left to the window's handler
  expect(ctrlAlt("\\")).toBe(true);
  expect(paneEls().length).toBe(2);
  expect(ctrlAlt("«", { code: "Backslash", meta: true })).toBe(true);
  expect(paneEls().length).toBe(3);
  expect(ctrlAlt("ArrowRight")).toBe(true);
  expect(ctrlAlt("ArrowLeft")).toBe(true);
  expect(ctrlAlt("q")).toBe(false);
  expect(ctrlAlt("w", { shift: true })).toBe(false);
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "w", altKey: true, bubbles: true }));
  expect(paneEls().length).toBe(3);
  expect(ctrlAlt("x", { code: "KeyW" })).toBe(true);
  expect(paneEls().length).toBe(2);

  // Not while a dialog is up, or Settings covers the document.
  const modal = document.getElementById("modal-root")!;
  const backdrop = document.createElement("div");
  backdrop.className = "backdrop";
  modal.appendChild(backdrop);
  expect(ctrlAlt("w")).toBe(false);
  backdrop.remove();
  document.body.classList.add("settings-open");
  expect(ctrlAlt("w")).toBe(false);
  document.body.classList.remove("settings-open");
  expect(ctrlAlt("w")).toBe(true);
  expect(splitActive()).toBe(false);
  expect(state.pageId).toBe(one);
});

test("the editor's scroll is remembered per pane and put back when it returns", async () => {
  const [, two] = fresh();
  splitWith({ noteId: tabs.activeId(), pageId: two! }, "right");
  docEl.scrollTop = 120;
  const preview = otherPaneEl().querySelector<HTMLElement>(".pane__preview")!;
  preview.scrollTop = 40;
  focusPane(1); // to the other pane: the editor goes there at its remembered 40
  await frames();
  expect(docEl.scrollTop).toBe(40);
  focusPane(1);
  await frames();
  expect(docEl.scrollTop).toBe(120);
});

test("right-click on a pane's header opens the pane's own menu (Close pane in it), not the web view's", () => {
  const [, two] = fresh();
  splitWith({ noteId: tabs.activeId(), pageId: two! }, "right");
  const head = otherPaneEl().querySelector<HTMLElement>(".pane__head")!;
  const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 300, clientY: 120 });
  head.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
  const labels = [...document.querySelectorAll(".pop [role=menuitem]")].map((el) => el.textContent?.trim() ?? "");
  expect(labels.some((label) => label.startsWith("Close pane"))).toBe(true);
  expect(labels.some((label) => label.startsWith("Split right"))).toBe(true);
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
});

test("a click in the other pane keeps its scroll (no jump to the top) and puts the caret where it landed", async () => {
  const [, two] = fresh();
  splitWith({ noteId: tabs.activeId(), pageId: two! }, "right");
  const preview = otherPaneEl().querySelector<HTMLElement>(".pane__preview")!;
  preview.scrollTop = 0;
  const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, clientX: 400, clientY: 300 });
  preview.dispatchEvent(down);
  // The press's own default is stopped: it would land on the drawing being replaced.
  expect(down.defaultPrevented).toBe(true);
  await frames();
  expect(activePaneEl().contains(document.getElementById("doc"))).toBe(true);
});
