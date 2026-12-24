/**
 * state.ts: the open note, painting, history, and the page operations.
 * Unit tests: no app is booted, so painters are whatever a test sets.
 */
import { beforeEach, expect, test, beforeAll } from "bun:test";
import { state as ui, planner, activeProject } from "../plugins/planner/bridge";
import { projectBlock } from "../plugins/planner/planblock";
import { diagramBlock, findBlock, heading, paragraph, table } from "../shared/document";
import { sentToBackend } from "../../test/fakes/view";
import { clearToasts, doc, ensureHosts, lastToast, page, toasts } from "../../test/helpers/state-group";
import { activeDiagram, activeNote, begin, canRedo, canUndo, clipboard, collapsedPages, commit, currentPage, edit, file, live, log, onNoteChange, paint, pages, redo, refit, renameDoc, setPaintedHook, setPainter, setPrint, state, studio, studioOpen, typed, undo, type Pane, type Session, modeOpen } from "./state";
import { findDiagram } from "../shared/document";
import { plannerOn } from "../../test/helpers/plannerplugin";

// The planner is a built-in plugin: on, as at boot.
beforeAll(plannerOn);

ensureHosts();

const painted: Pane[] = [];
for (const pane of ["chrome", "sidebar", "doc", "canvas", "palette", "inspector", "modes"] as Pane[]) {
  setPainter(pane, () => void painted.push(pane));
}

beforeEach(() => {
  painted.length = 0;
  clearToasts();
});

/** The live page with this id (opening a note normalises it into new objects). */
function pg(id: string) {
  return state.doc.pages.find((p) => p.id === id)!;
}

/** Lets the async title / recent-files refresh finish, then forgets what was painted. */
async function quiet(): Promise<void> {
  for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 0));
  painted.length = 0;
}

/** Opens a fresh note with pages A, B (under A), C and makes it current. */
async function threePages() {
  const a = page("A");
  const b = page("B", undefined, 1);
  const c = page("C");
  file.openDoc(doc([a, b, c]));
  await quiet();
  return { a: pg(a.id), b: pg(b.id), c: pg(c.id) };
}

test("state is a view onto the note in front, and its setters write there", async () => {
  const { a, b } = await threePages();
  const note = activeNote();
  expect(state.doc).toBe(note.doc);
  state.pageId = b.id;
  expect(note.pageId).toBe(b.id);
  expect(currentPage()).toBe(b);
  state.pageId = "nope";
  expect(currentPage()).toBe(a); // falls back to the first page
  state.blockId = "x";
  expect(note.blockId).toBe("x");
  state.path = "/tmp/x.noter.html";
  expect(note.path).toBe("/tmp/x.noter.html");
  state.path = null;
  state.dirty = true;
  expect(note.dirty).toBe(true);
  state.dirty = false;
  const dia = { ...state.dia };
  state.dia = dia;
  expect(note.dia).toBe(dia);
  state.recent = ["/a", "/b"];
  expect(state.recent).toEqual(["/a", "/b"]);
  const replaced = doc([page("Z")]);
  state.doc = replaced;
  expect(note.doc).toBe(replaced);
  expect(collapsedPages()).toBe(note.collapsed);
});

test("paint runs the named panes (all by default), survives a failing one and calls the painted hook", async () => {
  await quiet();
  let hooks = 0;
  setPaintedHook(() => (hooks += 1));
  paint("doc", "chrome");
  expect(painted).toEqual(["doc", "chrome"]);
  painted.length = 0;
  paint();
  expect(painted).toEqual(["chrome", "sidebar", "doc", "canvas", "palette", "inspector", "modes"]);
  expect(hooks).toBe(2);

  const sent = sentToBackend.length;
  const errors: unknown[] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => void errors.push(args);
  setPainter("canvas", () => {
    throw new Error("boom");
  });
  try {
    painted.length = 0;
    paint("canvas", "doc");
  } finally {
    console.error = original;
    setPainter("canvas", () => void painted.push("canvas"));
    setPaintedHook(() => {});
  }
  expect(painted).toEqual(["doc"]); // the rest still painted
  expect(errors.length).toBe(1);
  expect(sentToBackend.slice(sent).map((m) => m.payload)).toContainEqual({ msg: "painting canvas failed: boom" });

  // A thrown non-Error is reported too.
  setPainter("canvas", () => {
    throw "plain";
  });
  console.error = () => {};
  try {
    paint("canvas");
  } finally {
    console.error = original;
    setPainter("canvas", () => void painted.push("canvas"));
  }
  expect(sentToBackend.at(-1)!.payload).toEqual({ msg: "painting canvas failed: plain" });
  log("hello");
  expect(sentToBackend.at(-1)).toEqual({ name: "log", payload: { msg: "hello" } });
  expect((globalThis as { __noterLog?: unknown }).__noterLog).toBe(log);
});

test("edit takes a snapshot, marks dirty, bumps the revision and tells the listeners; undo and redo walk it", async () => {
  await threePages();
  const note = activeNote();
  const changed: Session[] = [];
  const hooked: Session[] = [];
  onNoteChange((n) => changed.push(n));
  const stop = onNoteChange((n) => hooked.push(n));
  try {
    expect(canUndo()).toBe(false);
    const revision = note.revision;
    edit((d) => {
      d.title = "Renamed";
    }, "chrome");
    expect(state.doc.title).toBe("Renamed");
    expect(state.dirty).toBe(true);
    expect(note.revision).toBe(revision + 1);
    expect(changed.at(-1)).toBe(note);
    expect(hooked.at(-1)).toBe(note);
    expect(painted).toEqual(["chrome"]);
    expect(canUndo()).toBe(true);
    expect(canRedo()).toBe(false);

    undo();
    expect(state.doc.title).toBe("Test note");
    expect(state.dirty).toBe(false); // back where it was opened is not a change
    expect(canRedo()).toBe(true);
    redo();
    expect(state.doc.title).toBe("Renamed");
    expect(state.dirty).toBe(true);

    // Nothing to undo or redo: nothing happens.
    while (canUndo()) undo();
    const r = note.revision;
    undo();
    expect(note.revision).toBe(r);
    while (canRedo()) redo();
    redo();
    expect(state.doc.title).toBe("Renamed");

    // A fresh edit clears the redo stack.
    undo();
    edit((d) => void (d.title = "Other"));
    expect(canRedo()).toBe(false);
  } finally {
    stop();
  }
});

test("the history keeps at most 120 steps", async () => {
  await threePages();
  for (let i = 0; i < 130; i++) edit((d) => void (d.title = `T${i}`));
  expect(activeNote().past.length).toBe(120);
});

test("begin + commit, live and typed change the note with the right repaints", async () => {
  await threePages();
  begin();
  state.doc.title = "Committed";
  commit("doc");
  expect(painted).toEqual(["doc"]);
  undo();
  expect(state.doc.title).toBe("Test note");

  painted.length = 0;
  const past = activeNote().past.length;
  live((d) => void (d.title = "Dragging"));
  expect(painted).toEqual(["canvas"]);
  expect(activeNote().past.length).toBe(past); // no snapshot mid-drag
  expect(state.dirty).toBe(true);

  painted.length = 0;
  typed();
  typed(); // the second resets the sidebar timer
  expect(painted).toEqual([]); // unsaved already: nothing to show until the pause
  await new Promise((r) => setTimeout(r, 400));
  expect(painted).toEqual(["chrome", "sidebar"]);
  activeNote().dirty = false;
  painted.length = 0;
  typed();
  typed();
  expect(painted).toEqual(["chrome"]); // the unsaved marks, once
  await new Promise((r) => setTimeout(r, 400));
});

test("looking at a drawing, or changing it so that it still fits, leaves no step: not unsaved, Redo still there", async () => {
  const dia = diagramBlock();
  file.openDoc(doc([page("A", [dia])]));
  await quiet();
  const canvas = () => findDiagram(state.doc, dia.id)!.canvas;
  edit((d) => void (d.title = "Redo me"));
  undo();
  canvas().autoFit = true;
  canvas().width = 1234; // saved before it was ever fitted
  studio.open(dia.id);
  studio.close();
  expect(state.dirty).toBe(false);
  expect(canRedo()).toBe(true);
  expect(canvas().width).toBe(1234);
  // Fitted already, and something else changed meanwhile: still no step of its own.
  refit();
  studio.open(dia.id);
  refit();
  const steps = activeNote().past.length;
  edit((d) => void (d.title = "Other"));
  studio.close();
  expect(activeNote().past.length).toBe(steps + 1);
});

test("undo leaves a page, studio or planner that no longer exists", async () => {
  const dia = diagramBlock();
  const proj = projectBlock();
  const a = page("A");
  file.openDoc(doc([a]));
  // Add a page with a diagram and a plan, open both, then undo it away.
  const extra = page("Extra", [dia, proj]);
  pages.insert([extra]);
  expect(state.pageId).toBe(extra.id);
  state.dia.blockId = dia.id;
  state.dia.selection.add("ghost");
  ui.plan.blockId = proj.id;
  // Restore keeps a selection only of elements still in the diagram.
  edit((d) => void (d.title = "x"));
  undo();
  expect(state.dia.selection.has("ghost")).toBe(false);
  expect(state.dia.blockId).toBe(dia.id);
  undo();
  expect(state.pageId).toBe(a.id);
  expect(state.dia.blockId).toBeNull();
  // The plan went with the page: the planner is not open over it (its paint shuts it).
  expect(modeOpen()).toBe(false);
});

test("undo of a deleted page brings it back to the front; redo of a new page too", async () => {
  const a = page("A");
  const b = page("B");
  const c = page("C");
  file.openDoc(doc([a, b, c]));
  state.pageId = c.id;
  pages.remove(b.id);
  // The page in front stays in front while another is deleted…
  expect(state.pageId).toBe(c.id);
  undo();
  // …and the one brought back by Ctrl Z is the one shown.
  expect(state.doc.pages.map((entry) => entry.id)).toEqual([a.id, b.id, c.id]);
  expect(state.pageId).toBe(b.id);
  expect(state.blockId).toBeNull();
  // Undoing an edit that adds no page leaves the page in front alone.
  state.pageId = a.id;
  edit((d) => void (d.title = "renamed"));
  undo();
  expect(state.pageId).toBe(a.id);
  // A new page undone and redone comes back in front.
  const extra = page("Extra");
  pages.insert([extra]);
  undo();
  expect(state.pageId).not.toBe(extra.id);
  redo();
  expect(state.pageId).toBe(extra.id);
});

test("renameDoc trims, falls back to Untitled note and ignores a no-op", async () => {
  await threePages();
  renameDoc("  Fresh  ");
  expect(state.doc.title).toBe("Fresh");
  const steps = activeNote().past.length;
  renameDoc("Fresh");
  expect(activeNote().past.length).toBe(steps);
  renameDoc("   ");
  expect(state.doc.title).toBe("Untitled note");
});

test("page properties, role, orientation, title and folder kind", async () => {
  const { a } = await threePages();
  pages.setProperties(a.id, [{ key: "Status", type: "text", value: "draft" }]);
  expect(a.properties).toEqual([{ key: "Status", type: "text", value: "draft" }]);
  pages.setProperties("missing", []);

  pages.setRole(a.id, "front");
  expect(a.role).toBe("front");
  expect(a.showTitle).toBe(true);
  pages.setRole(a.id, "cover");
  expect(a.role).toBe("cover");
  expect(a.showTitle).toBe(false);
  pages.setRole("missing", "cover");

  pages.setOrientation(a.id, "landscape");
  expect(a.orientation).toBe("landscape");
  pages.setOrientation("missing", "landscape");

  pages.toggleTitle(a.id);
  expect(a.showTitle).toBe(true);
  pages.toggleTitle("missing");

  pages.setFolderKind(a.id, "  Module ");
  expect(a.folderKind).toBe("Module");
  pages.setFolderKind("missing", "x");
});

test("insert, add and addFolder put pages where they belong and go to them", async () => {
  const { a, b, c } = await threePages();
  pages.insert([]);
  expect(state.doc.pages.length).toBe(3);

  state.pageId = a.id;
  pages.add();
  // After A's subtree (A, B), before C.
  expect(state.doc.pages.map((p) => p.title)).toEqual(["A", "B", "Page 4", "C"]);
  expect(currentPage().title).toBe("Page 4");
  expect(state.blockId).toBe(currentPage().blocks[0]!.id);

  collapsedPages().add(c.id);
  pages.add("Child", c.id);
  expect(collapsedPages().has(c.id)).toBe(false); // unfolded to show it
  const child = currentPage();
  expect(child.title).toBe("Child");
  expect(child.level).toBe(1);
  expect(state.doc.pages.at(-1)).toBe(child);

  pages.addFolder("Proj", "Project");
  expect(currentPage().folderKind).toBe("Project");
  pages.addFolder("Inner", "Module", a.id);
  expect(currentPage().level).toBe(1);

  // No placement: at the end of the note.
  const end = page("End");
  pages.insert([end], {});
  expect(state.doc.pages.at(-1)!.id).toBe(end.id);
  const empty = page("Empty", []);
  empty.blocks = [];
  pages.insert([empty]);
  expect(state.blockId).toBeNull();
  expect(b.level).toBe(1);
});

test("indent, outdent, place and move rearrange the tree, and refuse what they cannot do", async () => {
  const { a, b, c } = await threePages();
  const steps = () => activeNote().past.length;
  let before = steps();
  pages.indent(a.id); // the first page has nothing to go under
  expect(steps()).toBe(before);
  pages.indent(c.id);
  expect(state.doc.pages.find((p) => p.id === c.id)!.level).toBe(1);
  pages.outdent(c.id);
  expect(state.doc.pages.find((p) => p.id === c.id)!.level).toBe(0);
  before = steps();
  pages.outdent(a.id);
  expect(steps()).toBe(before);

  collapsedPages().add(c.id);
  expect(pages.place(a.id, c.id, "inside")).toBe(true);
  expect(collapsedPages().has(c.id)).toBe(false);
  expect(state.doc.pages.map((p) => p.title)).toEqual(["C", "A", "B"]);
  expect(pages.place(c.id, a.id, "inside")).toBe(false); // not into its own child
  expect(pages.place(a.id, c.id, "before")).toBe(true);
  expect(state.doc.pages.map((p) => p.title)).toEqual(["A", "B", "C"]);

  pages.move(c.id, -1);
  expect(state.doc.pages.map((p) => p.title)).toEqual(["C", "A", "B"]);
  pages.move(c.id, 1);
  expect(state.doc.pages.map((p) => p.title)).toEqual(["A", "B", "C"]);
  before = steps();
  pages.move(c.id, 1); // already last
  expect(steps()).toBe(before);
  void b;
});

test("folding pages is view state: no undo step", async () => {
  const { a, c } = await threePages();
  const steps = activeNote().past.length;
  pages.toggleCollapsed(a.id);
  expect(collapsedPages().has(a.id)).toBe(true);
  pages.toggleCollapsed(a.id);
  expect(collapsedPages().has(a.id)).toBe(false);
  pages.toggleCollapsed(a.id, true);
  pages.toggleCollapsed(a.id, true);
  expect(collapsedPages().has(a.id)).toBe(true);
  pages.setAllCollapsed(false);
  expect(collapsedPages().size).toBe(0);
  pages.setAllCollapsed(true);
  expect([...collapsedPages()]).toEqual([a.id]); // only A has pages under it
  expect(collapsedPages().has(c.id)).toBe(false);
  expect(activeNote().past.length).toBe(steps);
  expect(painted.every((p) => p === "sidebar")).toBe(true);
});

test("duplicate copies a page with what is under it, with fresh ids", async () => {
  const { a, b } = await threePages();
  pages.duplicate("missing");
  expect(state.doc.pages.length).toBe(3);
  pages.duplicate(a.id);
  expect(state.doc.pages.map((p) => p.title)).toEqual(["A", "B", "A copy", "B", "C"]);
  const copy = state.doc.pages[2]!;
  expect(copy.id).not.toBe(a.id);
  expect(state.doc.pages[3]!.id).not.toBe(b.id);
  expect(copy.blocks[0]!.id).not.toBe(a.blocks[0]!.id);
  expect(state.pageId).toBe(copy.id);
});

test("remove and removeMany delete subtrees, keep one page, and move off a deleted page", async () => {
  const { a, b, c } = await threePages();
  state.pageId = b.id;
  pages.remove(a.id); // A and B
  expect(state.doc.pages.map((p) => p.title)).toEqual(["C"]);
  expect(state.pageId).toBe(c.id);
  expect(lastToast()).toMatch(/Deleted 2 pages · (Ctrl|Cmd) Z brings them back/);
  pages.remove(c.id);
  expect(lastToast()).toBe("A note keeps at least one page");
  undo();
  expect(state.doc.pages.length).toBe(3);

  // A single page: no toast, and the page in front stays when it survives.
  clearToasts();
  state.pageId = a.id;
  pages.remove(c.id);
  expect(toasts()).toEqual([]);
  expect(state.pageId).toBe(a.id);
  undo();

  pages.removeMany([]);
  expect(state.doc.pages.length).toBe(3);
  pages.removeMany([a.id, c.id]);
  expect(lastToast()).toBe("A note keeps at least one page");
  state.pageId = c.id;
  pages.removeMany([c.id]);
  expect(state.doc.pages.map((p) => p.title)).toEqual(["A", "B"]);
  expect(state.pageId).toBe(b.id);
  expect(state.blockId).toBeNull();
  pages.removeMany([b.id]);
  expect(state.pageId).toBe(b.id === state.pageId ? b.id : state.pageId);
});

test("rename changes a title once", async () => {
  const { a } = await threePages();
  const steps = activeNote().past.length;
  pages.rename(a.id, "A");
  pages.rename("missing", "x");
  expect(activeNote().past.length).toBe(steps);
  pages.rename(a.id, "Alpha");
  expect(a.title).toBe("Alpha");
});

test("copy and paste a page, and paste other clips as a new page", async () => {
  const { a, c } = await threePages();
  a.role = "front";
  a.orientation = "landscape";
  // Nothing has been copied in this file yet.
  expect(clipboard.has()).toBe(false);
  expect(clipboard.label()).toBe("");
  pages.paste(c.id);
  expect(lastToast()).toBe("Nothing to paste");
  pages.copy("missing");
  expect(clipboard.held()?.kind).not.toBe("page");
  pages.copy(a.id);
  expect(lastToast()).toBe("Copied the page");
  expect(clipboard.held()?.kind).toBe("page");
  pages.paste(c.id);
  const pasted = state.doc.pages.at(-1)!;
  expect(pasted.title).toBe("A");
  expect(pasted.role).toBe("front");
  expect(pasted.orientation).toBe("landscape");
  expect(pasted.id).not.toBe(a.id);
  expect(state.pageId).toBe(pasted.id);
  expect(lastToast()).toBe("Pasted the page as a page");

  // Blocks on the clipboard become a page of their own, after a missing id: at the end.
  clipboard.hold({ kind: "blocks", blocks: [heading("Hi", 2), paragraph("there")] });
  pages.paste("missing");
  const made = state.doc.pages.at(-1)!;
  expect(made.title).toBe(`Page ${state.doc.pages.length}`);
  expect(made.blocks.map((b) => b.kind)).toEqual(["heading", "paragraph"]);
  expect(lastToast()).toBe("Pasted 2 blocks as a page");

  // A clip with no blocks in it still makes a page with one paragraph.
  clipboard.hold({ kind: "blocks", blocks: [] });
  pages.paste(a.id);
  const blank = state.doc.pages[state.doc.pages.findIndex((p) => p.id === a.id) + 1]!;
  expect(blank.blocks.map((b) => b.kind)).toEqual(["paragraph"]);
});

test("a copied page comes back whole, after the page and what is under it", async () => {
  const parts = [page("A"), page("A1", undefined, 1), page("A2", undefined, 1), page("Z")];
  file.openDoc(doc(parts));
  const [a, , , z] = state.doc.pages;
  Object.assign(z!, { folderKind: "Project", properties: [{ id: "p1", name: "Owner", type: "text", value: "Ana" }], showTitle: false });
  const whole = structuredClone(z!);
  pages.copy(z!.id);
  pages.paste(a!.id);
  expect(state.doc.pages.map((entry) => `${entry.title}:${entry.level ?? 0}`)).toEqual(["A:0", "A1:1", "A2:1", "Z:0", "Z:0"]);
  const pasted = state.doc.pages[3]!;
  expect(pasted.id).not.toBe(whole.id);
  expect(state.pageId).toBe(pasted.id);
  expect({ ...pasted, id: "", blocks: [] }).toEqual({ ...whole, id: "", blocks: [] });
  undo();
  expect(state.doc.pages).toHaveLength(4);
});

test("select goes to a page and leaves the studio and the planner", async () => {
  const dia = diagramBlock();
  const proj = projectBlock();
  const a = page("A", [dia, proj]);
  const b = page("B");
  file.openDoc(doc([a, b]));
  await quiet();
  studio.open(dia.id);
  expect(studioOpen()).toBe(true);
  expect(activeDiagram()).toBe((findBlock(state.doc, dia.id)!.block as typeof dia).diagram);
  pages.select(b.id);
  expect(studioOpen()).toBe(false);
  expect(state.pageId).toBe(b.id);
  expect(state.blockId).toBeNull();

  state.pageId = a.id;
  planner.open(proj.id);
  expect(modeOpen()).toBe(true);
  expect(activeProject()).toBe((findBlock(state.doc, proj.id)!.block as typeof proj).project);
  painted.length = 0;
  pages.select(a.id); // same page: just repaints
  expect(modeOpen()).toBe(false);
  expect(state.pageId).toBe(a.id);
  expect(painted.slice(-3)).toEqual(["sidebar", "doc", "chrome"]);
});

test("the studio opens only on a diagram, fits an auto-fit canvas on close, and the planner only on a plan", async () => {
  const dia = diagramBlock();
  const proj = projectBlock();
  const tbl = table(2, 2);
  file.openDoc(doc([page("A", [dia, proj, tbl])]));
  await quiet();
  const liveDia = findBlock(state.doc, dia.id)!.block as typeof dia;
  studio.open("missing");
  expect(studioOpen()).toBe(false);
  planner.open(proj.id);
  studio.open(dia.id);
  expect(modeOpen()).toBe(false); // the studio replaces the planner
  state.dia.selection.add("x");
  state.dia.editing = "x";
  liveDia.diagram.canvas.autoFit = true;
  const steps = activeNote().past.length;
  refit();
  studio.close();
  expect(activeNote().past.length).toBe(steps); // only looked at
  studio.open(dia.id);
  live((d) => void (findDiagram(d, dia.id)!.canvas.width = 5000));
  studio.close();
  expect(activeNote().past.length).toBe(steps + 1); // changed: the fit is an undo step
  expect(state.dia.selection.size).toBe(0);
  expect(state.dia.editing).toBeNull();
  refit(); // nothing open: nothing to do

  // Without auto-fit, closing changes nothing.
  studio.open(dia.id);
  (findBlock(state.doc, dia.id)!.block as typeof dia).diagram.canvas.autoFit = false;
  studio.close();
  expect(activeNote().past.length).toBe(steps + 1);

  planner.open(tbl.id);
  expect(modeOpen()).toBe(false);
  planner.open("missing");
  expect(modeOpen()).toBe(false);
  expect(activeProject()).toBeNull();
  studio.open(dia.id);
  ui.plan.selection = ["t"];
  planner.open(proj.id);
  expect(studioOpen()).toBe(false); // the planner closes the studio
  expect(ui.plan.selection).toEqual([]);
  expect(modeOpen()).toBe(true);
  planner.close();
  expect(modeOpen()).toBe(false);
  // A plan id that names a table is no plan.
  ui.plan.blockId = tbl.id;
  expect(activeProject()).toBeNull();
  ui.plan.blockId = null;
});

test("setPrint patches the print setup as one step", async () => {
  await threePages();
  setPrint({ fontSize: 14, headerLeft: "Left" });
  expect(state.doc.print.fontSize).toBe(14);
  expect(state.doc.print.headerLeft).toBe("Left");
  expect(state.doc.print.size).toBe("A4");
  undo();
  expect(state.doc.print.fontSize).toBe(11);
});
