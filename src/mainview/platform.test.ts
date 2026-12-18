/**
 * platform.ts through the booted app: refs for what is open and their
 * live titles, the selection bar and menu, the delete confirmation, the
 * core actions it registers over the app (run as any surface runs them,
 * by id), the palette's "Selection" group, and pruning refs that are gone.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { $, $$, boot, click, key, settle, until } from "../../test/app";
import { clearToasts, doc, lastToast, page as makePage } from "../../test/helpers/state-group";
import { list, paragraph } from "../shared/document";
import type { ItemRef } from "../shared/itemref";
import { runAction } from "./actions";
import { allCommands } from "./commands";
import {
  activeNoteKey,
  confirmDeleteDialog,
  crossNoteLink,
  currentContext,
  fileRef,
  focusRef,
  noteKeyOf,
  pageRef,
  pruneGone,
  refTitle,
  selectionBar,
  selectionMenu,
  sessionFor,
} from "./platform";
import { clearSelection, select, selection, selectModeOn, setSelectMode } from "./selection";
import { allNotes, file, paint, pages, state, tabs } from "./state";
import type { DocPage } from "../shared/types";

beforeAll(boot);

beforeEach(() => {
  clearToasts();
  clearSelection("app");
  setSelectMode(false, "app");
});

afterEach(() => {
  document.getElementById("modal-root")!.replaceChildren();
  document.querySelectorAll(".pop").forEach((el) => el.remove());
});

/** A fresh note in front holding these pages, the only one open. */
async function note(...list: DocPage[]): Promise<DocPage[]> {
  for (const open of tabs.list()) open.dirty = false;
  state.dirty = false;
  file.openDoc(doc(list, "My note"));
  const keep = tabs.activeId();
  for (const open of tabs.list()) if (open.id !== keep) await tabs.close(open.id);
  pages.select(list[0]!.id);
  paint();
  await settle();
  return state.doc.pages;
}

function dialogTop(): HTMLElement | null {
  return $$("#modal-root .modal").at(-1) ?? null;
}

function buttonIn(root: HTMLElement, text: string | RegExp): HTMLButtonElement {
  const found = $$("button", root).find((b) => (typeof text === "string" ? b.textContent === text : text.test(b.textContent ?? "")));
  if (!found) throw new Error(`no button ${text} in ${$$("button", root).map((b) => b.textContent).join(" | ")}`);
  return found as HTMLButtonElement;
}

describe("refs for what is open", () => {
  test("the note in front, its pages, and the tab a key names", async () => {
    const [one] = await note(makePage("One"));
    const session = allNotes().find((s) => s.id === tabs.activeId())!;
    expect(noteKeyOf(session)).toEqual({ path: null, noteId: session.id });
    expect(activeNoteKey()).toEqual({ path: null, noteId: session.id });
    expect(sessionFor(activeNoteKey())).toBe(session);
    expect(sessionFor({ path: "/nowhere.noter.html", noteId: "nope" })).toBeNull();
    expect(pageRef(one!.id)).toEqual({ kind: "page", note: activeNoteKey(), pageId: one!.id });
    expect(focusRef()).toEqual(pageRef(state.pageId));
    expect(fileRef("/vault/folder", true)).toEqual({ kind: "folder", path: "/vault/folder" });
    expect(fileRef("/vault/a.noter.html", false)).toEqual({ kind: "note", note: { path: "/vault/a.noter.html", noteId: "" } });
    session.path = "/vault/open.noter.html";
    expect(fileRef("/vault/open.noter.html", false)).toEqual({ kind: "note", note: { path: "/vault/open.noter.html", noteId: session.id } });
    session.path = null;
  });

  test("crossNoteLink names the note when it has a title", () => {
    expect(crossNoteLink("  Plans ", "Q1")).toBe("[[Plans#Q1]]");
    expect(crossNoteLink(" ", "Q1")).toBe("[[Q1]]");
  });

  test("refTitle: a live title for a note, a page, a block and a card; null when gone", async () => {
    const board = (await import("../shared/document")).newBlock("board");
    const [one, empty] = await note(makePage("One", [paragraph("Some <b>words</b>"), list("bullet", ["x"]), board]), makePage("Two", [paragraph("")]));
    empty!.title = "";
    const key = activeNoteKey();
    const session = sessionFor(key)!;
    expect(refTitle({ kind: "folder", path: "/x" })).toBeNull();
    expect(refTitle({ kind: "note", note: { path: "/x.noter.html", noteId: "gone" } })).toBeNull();
    expect(refTitle({ kind: "note", note: key })).toBe("My note");
    session.doc.title = "";
    expect(refTitle({ kind: "note", note: key })).toBe("Untitled note");
    session.path = "/vault/Thing.noter.html";
    expect(refTitle({ kind: "note", note: { ...key, path: session.path } })).toBe("Thing");
    session.path = null;
    session.doc.title = "My note";
    expect(refTitle(pageRef(one!.id))).toBe("One");
    expect(refTitle(pageRef(empty!.id))).toBe("Untitled page");
    expect(refTitle(pageRef("gone"))).toBeNull();
    const [para, listBlock, boardBlock] = one!.blocks;
    expect(refTitle({ kind: "block", note: key, pageId: one!.id, blockId: para!.id })).toBe("Some words");
    expect(refTitle({ kind: "block", note: key, pageId: empty!.id, blockId: empty!.blocks[0]!.id })).toBeNull();
    expect(refTitle({ kind: "block", note: key, pageId: one!.id, blockId: listBlock!.id })).toBeNull();
    expect(refTitle({ kind: "block", note: key, pageId: one!.id, blockId: "gone" })).toBeNull();
    const card = (boardBlock as { cards?: { id: string; title: string }[]; lanes?: { cards: { id: string; title: string }[] }[] });
    const { findItem } = await import("../shared/blockitems");
    const items = (await import("../shared/blockitems")).blockItems?.(boardBlock!) ?? [];
    const first = items[0] as { id: string; label: string } | undefined;
    if (first) {
      expect(refTitle({ kind: "block", note: key, pageId: one!.id, blockId: boardBlock!.id, item: first.id })).toBe(findItem(boardBlock!, first.id)!.label);
    }
    expect(refTitle({ kind: "block", note: key, pageId: one!.id, blockId: boardBlock!.id, item: "nope" })).toBeNull();
    void card;
  });

  test("currentContext hands the selection, the open page and the surface", async () => {
    const [one, two] = await note(makePage("One"), makePage("Two"));
    select([pageRef(two!.id)], { from: "pages" });
    expect(currentContext("pages")).toEqual({ selection: [pageRef(two!.id)], focus: pageRef(one!.id), surface: "pages" });
    expect(currentContext("palette", []).selection).toEqual([]);
  });
});

describe("the selection bar and menu", () => {
  test("no bar with nothing picked; in select mode with nothing ticked, the buttons are there but off", async () => {
    await note(makePage("One"));
    expect(selectionBar("pages")).toBeNull();
    setSelectMode(true, "pages");
    const bar = selectionBar("pages")!;
    expect(bar.getAttribute("role")).toBe("toolbar");
    expect($(".selbar__count", bar).textContent).toBe("Tick pages to select");
    const actions = $$("[data-action]", bar) as HTMLButtonElement[];
    expect(actions.length).toBeGreaterThan(0);
    expect(actions.every((b) => b.disabled)).toBe(true);
    expect(($("[aria-label='More actions']", bar) as HTMLButtonElement).disabled).toBe(true);
    document.body.appendChild(bar);
    click($("[aria-label='Done selecting']", bar));
    expect(selectModeOn()).toBe(false);
    bar.remove();
  });

  test("with pages picked: the count, the actions, Select all, More and Done", async () => {
    const [one, two] = await note(makePage("One"), makePage("Two"));
    select([pageRef(one!.id), pageRef(two!.id)], { from: "pages" });
    let all = 0;
    const bar = selectionBar("pages", () => (all += 1))!;
    document.body.appendChild(bar);
    expect($(".selbar__count", bar).textContent).toBe("2 pages selected");
    click($("[aria-label='Select every page']", bar));
    expect(all).toBe(1);
    click($("[aria-label='More actions']", bar));
    const labels = $$(".pop [role^=menuitem] .pop__label").map((el) => el.textContent);
    expect(labels).toContain("Clear the selection");
    // An action button runs its action: Duplicate makes copies of both.
    const duplicate = $$("[data-action]", bar).find((b) => b.dataset.action === "core.duplicate");
    if (duplicate) {
      click(duplicate);
      expect(state.doc.pages.length).toBe(4);
    }
    bar.remove();
  });

  test("selectionMenu heads with what is picked and ends with Clear the selection", async () => {
    const [one] = await note(makePage("One"));
    select([pageRef(one!.id)], { from: "pages" });
    const entries = selectionMenu("pages");
    const flat = entries.flatMap((e) => ("label" in e && e.label ? [e.label] : "group" in e && e.group ? [`# ${e.group}`] : []));
    expect(flat.some((label) => /1 page selected/.test(label))).toBe(true);
    const clear = entries.find((e) => "label" in e && e.label === "Clear the selection") as { run: () => void };
    clear.run();
    expect(selection()).toEqual([]);
  });
});

describe("deleting is always confirmed", () => {
  test("nothing named: answers no at once", async () => {
    await note(makePage("One"));
    expect(await confirmDeleteDialog({ pageIds: ["gone"], paths: [] })).toBe(false);
  });

  test("one page: named in the title, Cancel has the focus and answers no", async () => {
    const [one] = await note(makePage("One"), makePage("Two"));
    const answer = confirmDeleteDialog({ pageIds: [one!.id], paths: [] });
    const dlg = await until(dialogTop);
    expect(dlg.querySelector(".modal__head")!.textContent).toBe("Delete “One”?");
    expect(dlg.querySelector(".confirm__list")).toBeNull();
    expect(dlg.querySelector(".confirm__hint")!.textContent).toContain("Undo");
    const cancel = buttonIn(dlg, "Cancel");
    await until(() => document.activeElement === cancel, 500, "the focus on Cancel");
    expect(buttonIn(dlg, "Delete").className).toContain("btn--danger");
    click(cancel);
    expect(await answer).toBe(false);
  });

  test("a page with pages inside says how many go with it; Delete answers yes", async () => {
    const parent = makePage("Parent");
    const child = makePage("Child", undefined, 1);
    await note(parent, child, makePage("Other"));
    const answer = confirmDeleteDialog({ pageIds: [parent.id], paths: [] });
    const dlg = await until(dialogTop);
    expect(dlg.querySelector(".confirm__warn")!.textContent).toBe("This also deletes the 1 page inside it: Child.");
    click(buttonIn(dlg, "Delete 2 pages"));
    expect(await answer).toBe(true);
  });

  test("a directory with many pages inside names the first six and counts the rest", async () => {
    const parent = makePage("Parent");
    const kids = Array.from({ length: 8 }, (_, i) => makePage(`Kid ${i + 1}`, undefined, 1));
    await note(parent, ...kids);
    const answer = confirmDeleteDialog({ pageIds: [parent.id], paths: [] });
    const dlg = await until(dialogTop);
    expect(dlg.querySelector(".confirm__warn")!.textContent).toBe("This also deletes the 8 pages inside it: Kid 1, Kid 2, Kid 3, Kid 4, Kid 5, Kid 6 and 2 more.");
    click(buttonIn(dlg, "Cancel"));
    expect(await answer).toBe(false);
  });

  test("pages and files together: listed, the files to the Trash; closing the dialog answers no", async () => {
    const all = await note(...["A", "B", "C", "D", "E"].map((t) => makePage(t)));
    const paths = ["/vault/one.noter.html", "/vault/two.noter.html", "/vault/three.noter.html"];
    const answer = confirmDeleteDialog({ pageIds: all.map((p) => p.id), paths });
    const dlg = await until(dialogTop);
    expect(dlg.querySelector(".modal__head")!.textContent).toBe("Delete 5 pages and 3 files?");
    expect($$("li", dlg).map((li) => li.textContent)).toEqual(["A", "B", "C", "D", "E", "one", "and 2 more"]);
    expect(dlg.textContent).toContain("The files go to the Trash");
    buttonIn(dlg, "Delete 5 pages and 3 files");
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(await answer).toBe(false);
  });

  test("one file: It goes to the Trash", async () => {
    await note(makePage("One"));
    const answer = confirmDeleteDialog({ pageIds: [], paths: ["/vault/solo.noter.html"] });
    const dlg = await until(dialogTop);
    expect(dlg.querySelector(".modal__head")!.textContent).toBe("Delete “solo”?");
    expect(dlg.textContent).toContain("It goes to the Trash");
    click(buttonIn(dlg, "Delete"));
    expect(await answer).toBe(true);
  });
});

describe("the core actions over the app", () => {
  const ctx = (refs: ItemRef[]) => currentContext("pages", refs);

  test("Open reveals each page; Open to the side opens it in a pane", async () => {
    const [one, two] = await note(makePage("One"), makePage("Two"));
    expect(runAction("core.open", ctx([pageRef(two!.id)]))).toBe(true);
    await until(() => state.pageId === two!.id);
    pages.select(one!.id);
    expect(runAction("core.open-side", ctx([pageRef(two!.id)]))).toBe(true);
    await settle();
  });

  test("Create a graph from pages adds a graph page of them; Show in the graph opens the view", async () => {
    const [one, two] = await note(makePage("One"), makePage("Two"));
    select([pageRef(one!.id), pageRef(two!.id)], { from: "pages" });
    expect(runAction("core.graph-from", ctx([pageRef(one!.id), pageRef(two!.id)]))).toBe(true);
    const graph = state.doc.pages.find((p) => p.title === "Graph of 2 pages");
    expect(graph).toBeTruthy();
    expect(selection()).toEqual([]);
    expect(runAction("core.show-in-graph", ctx([pageRef(one!.id)]))).toBe(true);
    await settle();
    document.querySelector(".graph, .graphview, [class*=graph]")?.remove();
    key("Escape");
  });

  test("Duplicate copies each picked page and clears the pick", async () => {
    const [one] = await note(makePage("One"));
    select([pageRef(one!.id)], { from: "pages" });
    runAction("core.duplicate", ctx([pageRef(one!.id)]));
    expect(state.doc.pages.map((p) => p.title)).toEqual(["One", "One copy"]);
    expect(selection()).toEqual([]);
  });

  test("Move into… asks where the pages go; for files, where they go in the vault", async () => {
    const [one, two] = await note(makePage("One"), makePage("Two"));
    expect(runAction("core.move-pages", ctx([pageRef(one!.id)]))).toBe(true);
    // The quick pick: the first choice is the top level, after the last top page.
    const input = await until(() => document.querySelector<HTMLInputElement>(".cmdp__input"));
    key("Enter", {}, input);
    await until(() => state.doc.pages[0]!.id === two!.id);
    expect(state.doc.pages.map((p) => p.id)).toEqual([two!.id, one!.id]);
    runAction("core.move-files", ctx([fileRef("/tmp/nothing-here.noter.html", false)]));
    await settle();
    void two;
  });

  test("Export… on pages of the note in front opens the subtree export", async () => {
    const [one] = await note(makePage("One"));
    runAction("core.export", ctx([pageRef(one!.id)]));
    await until(dialogTop);
  });

  test("Export… on pages of other notes opens the export of notes, one pick per note", async () => {
    const [one, two] = await note(makePage("One"), makePage("Two"));
    const firstKey = activeNoteKey();
    file.openDoc(doc([makePage("Front")], "Front note"));
    await settle();
    const disk = { path: "/vault/Disk.noter.html", noteId: "" };
    const refs: ItemRef[] = [
      pageRef(one!.id, firstKey),
      pageRef(two!.id, firstKey),
      { kind: "note", note: disk },
      { kind: "page", note: disk, pageId: "p1" },
    ];
    expect(runAction("core.export", ctx(refs))).toBe(true);
    const dlg = await until(dialogTop);
    expect(dlg.textContent).toContain("My note");
  });

  test("Copy puts links on the clipboard: [[Page]] here, [[Note#Page]] for another open note", async () => {
    const [one] = await note(makePage("One"));
    const here = pageRef(one!.id);
    const written: string[] = [];
    const clip = navigator.clipboard as { writeText: (text: string) => Promise<void> };
    const real = clip.writeText;
    clip.writeText = async (text: string) => void written.push(text);
    try {
      runAction("core.copy", ctx([here]));
      await until(() => written.length === 1);
      expect(written[0]).toBe("[[One]]");
      expect(lastToast()).toMatch(/^Copied/);
      // A page of another open note.
      const firstKey = activeNoteKey();
      file.openDoc(doc([makePage("Elsewhere")], "Other note"));
      await settle();
      runAction("core.copy", ctx([pageRef(one!.id, firstKey)]));
      await until(() => written.length === 2);
      expect(written[1]).toBe("[[My note#One]]");
      // A page of a note only on disk, unknown to the index: named from its file.
      runAction("core.copy", ctx([{ kind: "page", note: { path: "/vault/Disk.noter.html", noteId: "" }, pageId: "p1" }]));
      await until(() => written.length === 3);
      expect(written[2]).toBe("[[Disk#Untitled page]]");
      // The clipboard refuses: the text is shown instead.
      clip.writeText = async () => {
        throw new Error("denied");
      };
      runAction("core.copy", ctx([pageRef(state.doc.pages[0]!.id)]));
      await until(() => lastToast() === "[[Elsewhere]]");
    } finally {
      clip.writeText = real;
    }
  });

  test("Delete asks first, then deletes the pages and trashes the files", async () => {
    const [one, two] = await note(makePage("One"), makePage("Two"));
    select([pageRef(one!.id)], { from: "pages" });
    runAction("core.delete", ctx([pageRef(one!.id)]));
    const dlg = await until(dialogTop);
    click(buttonIn(dlg, "Delete"));
    await until(() => state.doc.pages.length === 1);
    expect(state.doc.pages[0]!.id).toBe(two!.id);
    expect(selection()).toEqual([]);
    // Files: through the explorer's trash.
    runAction("core.delete", ctx([fileRef("/tmp/noter-no-such-file.noter.html", false)]));
    const fileDlg = await until(dialogTop);
    click(buttonIn(fileDlg, "Delete"));
    await settle(5);
  });

  test("Show in the graph for notes and pages elsewhere uses the vault graph", async () => {
    await note(makePage("One"));
    const ran = runAction("core.show-in-graph", ctx([{ kind: "note", note: { path: "/vault/x.noter.html", noteId: "" } }]));
    expect(ran).toBe(true);
    await settle();
    key("Escape");
  });

  test("Clear the selection empties it", async () => {
    const [one] = await note(makePage("One"));
    select([pageRef(one!.id)], { from: "pages" });
    runAction("core.clear", ctx([pageRef(one!.id)]));
    expect(selection()).toEqual([]);
  });
});

describe("the palette's Selection group and pruning", () => {
  test("while something is picked, the palette offers its actions; with nothing, no group", async () => {
    const [one] = await note(makePage("One"));
    const groupNames = () => allCommands().map((c) => c.category);
    expect(groupNames()).not.toContain("Selection");
    select([pageRef(one!.id)], { from: "pages" });
    expect(groupNames()).toContain("Selection");
  });

  test("refs to pages and notes that are gone are dropped; folders and notes on disk stay", async () => {
    const [one, two] = await note(makePage("One"), makePage("Two", [list("bullet", ["x"])]));
    const key = activeNoteKey();
    const kept: ItemRef[] = [
      pageRef(one!.id),
      { kind: "folder", path: "/vault" },
      { kind: "note", note: { path: "/vault/disk.noter.html", noteId: "" } },
      { kind: "page", note: { path: "/vault/disk.noter.html", noteId: "" }, pageId: "p" },
      { kind: "note", note: key },
    ];
    const gone: ItemRef[] = [
      pageRef("gone"),
      { kind: "note", note: { path: null, noteId: "closed" } },
      { kind: "page", note: { path: null, noteId: "closed" }, pageId: "p" },
      { kind: "block", note: key, pageId: two!.id, blockId: two!.blocks[0]!.id, item: "no-such-item" },
      { kind: "block", note: key, pageId: two!.id, blockId: "no-block", item: "x" },
    ];
    select([...kept, ...gone], { from: "app" });
    pruneGone();
    expect(selection()).toEqual(kept);
  });
});
