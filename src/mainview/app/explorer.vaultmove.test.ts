/**
 * The explorer's vault part (vaultview.ts), in the booted app: moving
 * files and folders by drag and drop, picking several rows (Ctrl and
 * Shift click), their shared menu, "Move to…" and Delete.
 */
import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { $, $$, backend, boot, click, contextMenu, key, settle, until } from "../../../test/app";
import {
  chooseMenu,
  closeAllDialogs,
  dialogButton,
  dragEvent,
  escapeMenus,
  fileRow,
  menuLabels,
  pickQuick,
  seedVault,
  toasts,
  topDialog,
  waitMenuItem,
  waitRow,
  forgetLastClick,
} from "../../../test/helpers/explorer";
import { trashFiles } from "../vaultfiles";
import { movePathsInto, refreshVault } from "../vaultview";
import { allNotes, state } from "../state";
import { clearSelection, selection } from "../selection";

let root = "";
const p = (rel: string) => join(root, rel);

beforeAll(async () => {
  root = seedVault({
    "A/": "",
    "B/": "",
    "B/inB.md": "# In B\n",
    "one.md": "# One\n",
    "two.md": "# Two\n",
    "three.md": "# Three\n",
    "four.md": "# Four\n",
  });
  await boot();
  await refreshVault();
  await waitRow(p("A"));
  // B open, so its file shows.
  click(fileRow(p("B"))!);
  await waitRow(p("B/inB.md"));
});

afterEach(async () => {
  escapeMenus();
  closeAllDialogs();
  backend.reset();
  if (selection().length) clearSelection("files");
  await settle();
  await new Promise((resolve) => setTimeout(resolve, 0));
});

function drag(from: HTMLElement, over: HTMLElement): { over: DragEvent; drop: DragEvent } {
  from.dispatchEvent(dragEvent("dragstart"));
  const overEvent = dragEvent("dragover");
  over.dispatchEvent(overEvent);
  const drop = dragEvent("drop");
  over.dispatchEvent(drop);
  return { over: overEvent, drop };
}

describe("drag and drop", () => {
  test("a file dropped on a folder moves there, on disk, and the folder opens", async () => {
    const { over } = drag(fileRow(p("one.md"))!, fileRow(p("A"))!);
    expect(over.defaultPrevented).toBe(true);
    await until(() => fileRow(p("A/one.md")), 3000, "moved row");
    expect(existsSync(p("A/one.md"))).toBe(true);
    expect(existsSync(p("one.md"))).toBe(false);
    expect(fileRow(p("A"))!.getAttribute("aria-expanded")).toBe("true");
    await until(() => toasts().some((t) => t.startsWith("Moved one.md")), 2000, "toast");
  });

  test("over a file the drop goes to its folder, marked meanwhile; dragend clears the marks", async () => {
    const from = fileRow(p("two.md"))!;
    from.dispatchEvent(dragEvent("dragstart"));
    expect(from.classList.contains("vault__row--dragging")).toBe(true);
    const over = dragEvent("dragover");
    fileRow(p("B/inB.md"))!.dispatchEvent(over);
    // Previewed in the folder, and still faded where it comes from.
    expect($$(".vault .drop-ghost").map((el) => el.textContent!.trim())).toEqual(["two"]);
    expect(from.classList.contains("vault__row--dragging")).toBe(true);
    expect(over.defaultPrevented).toBe(true);
    expect(fileRow(p("B"))!.classList.contains("drop-inside")).toBe(true);
    from.dispatchEvent(dragEvent("dragend"));
    expect($$(".vault .drop-inside, .vault .drop-ghost, .vault__row--dragging")).toHaveLength(0);
    // A drop after the drag ended does nothing.
    fileRow(p("B"))!.dispatchEvent(dragEvent("drop"));
    await settle();
    expect(backend.callsTo("vaultMove")).toHaveLength(0);
  });

  test("the vault listed again under a held drag: the folder is marked and the dragged row faded on the new rows", async () => {
    const from = fileRow(p("two.md"))!;
    from.dispatchEvent(dragEvent("dragstart"));
    fileRow(p("B"))!.dispatchEvent(dragEvent("dragover"));
    // Another program wrote a file: another listing, so every row is drawn anew.
    writeFileSync(p("zz meanwhile.md"), "x\n");
    await refreshVault();
    expect(fileRow(p("two.md"))).not.toBe(from);
    expect(fileRow(p("two.md"))!.classList.contains("vault__row--dragging")).toBe(true);
    expect(fileRow(p("B"))!.dataset.drop).toBe("Move into B");
    expect($$(".vault .drop-ghost")).toHaveLength(1);
    // The row it started from is out of the page: its dragend still ends the drag.
    from.dispatchEvent(new Event("dragend"));
    expect($$(".vault .drop-inside, .vault .drop-ghost, .vault__row--dragging")).toHaveLength(0);
  });

  test("held over a shut folder, it opens and stays marked", async () => {
    const a = fileRow(p("A"))!;
    if (a.getAttribute("aria-expanded") === "true") click(a);
    forgetLastClick();
    fileRow(p("two.md"))!.dispatchEvent(dragEvent("dragstart"));
    fileRow(p("A"))!.dispatchEvent(dragEvent("dragover"));
    await until(() => fileRow(p("A"))!.getAttribute("aria-expanded") === "true", 2000, "A to open");
    expect(fileRow(p("A"))!.classList.contains("drop-inside")).toBe(true);
    document.dispatchEvent(new Event("dragend"));
    expect($$(".vault .drop-inside")).toHaveLength(0);
  });

  test("a folder cannot go into itself, nor a file where it already is", async () => {
    const a = fileRow(p("A"))!;
    a.dispatchEvent(dragEvent("dragstart"));
    a.dispatchEvent(dragEvent("dragover"));
    expect(a.classList.contains("drop-inside")).toBe(false);
    a.dispatchEvent(dragEvent("dragend"));

    const two = fileRow(p("two.md"))!;
    two.dispatchEvent(dragEvent("dragstart"));
    fileRow(p("three.md"))!.dispatchEvent(dragEvent("dragover"));
    // The tree (the top folder) refuses it too: it is already there.
    $(".vault__tree").dispatchEvent(dragEvent("dragover"));
    expect($$(".vault .drop-inside")).toHaveLength(0);
    two.dispatchEvent(dragEvent("dragend"));
  });

  test("dropped below the rows, a file goes back to the vault's top folder", async () => {
    const inB = fileRow(p("B/inB.md"))!;
    inB.dispatchEvent(dragEvent("dragstart"));
    const tree = $(".vault__tree");
    const over = dragEvent("dragover");
    tree.dispatchEvent(over);
    expect(over.defaultPrevented).toBe(true);
    expect(tree.classList.contains("drop-inside")).toBe(true);
    // Leaving to somewhere outside the tree takes the mark away.
    tree.dispatchEvent(dragEvent("dragleave", { relatedTarget: document.body }));
    expect(tree.classList.contains("drop-inside")).toBe(false);
    // Over a row of the top folder, the top folder is marked.
    const overFile = dragEvent("dragover");
    fileRow(p("three.md"))!.dispatchEvent(overFile);
    expect($(".vault__tree").classList.contains("drop-inside")).toBe(true);
    const drop = dragEvent("drop");
    tree.dispatchEvent(drop);
    await until(() => existsSync(p("inB.md")), 3000, "moved to the top");
    await waitRow(p("inB.md"));
  });

  test("a move that fails says why; nothing moves", async () => {
    backend.on("vaultMove", () => ({ path: null, message: "" }));
    drag(fileRow(p("two.md"))!, fileRow(p("A"))!);
    await until(() => toasts().includes("Could not move it"), 2000, "error toast");
    expect(existsSync(p("two.md"))).toBe(true);
    // A drop on the tree with nothing dragged does nothing.
    const calls = backend.callsTo("vaultMove").length;
    $(".vault__tree").dispatchEvent(dragEvent("drop"));
    await settle();
    expect(backend.callsTo("vaultMove")).toHaveLength(calls);
  });
});

describe("picking several", () => {
  test("Ctrl-click picks and unpicks rows; Esc on a row drops the pick", async () => {
    click(fileRow(p("two.md"))!, { ctrlKey: true });
    await settle();
    click(fileRow(p("three.md"))!, { ctrlKey: true });
    await settle();
    expect(selection()).toHaveLength(2);
    expect(fileRow(p("two.md"))!.classList.contains("is-selected")).toBe(true);
    expect(fileRow(p("two.md"))!.getAttribute("aria-selected")).toBe("true");
    // The selection bar shows at the foot.
    expect(document.querySelector("#sidebar .selbar")).not.toBeNull();
    click(fileRow(p("three.md"))!, { ctrlKey: true });
    await settle();
    expect(selection()).toHaveLength(1);
    fileRow(p("two.md"))!.focus();
    key("Escape", {}, fileRow(p("two.md"))!);
    await settle();
    expect(selection()).toHaveLength(0);
  });

  test("Shift-click takes the run of rows from the anchor", async () => {
    const rows = $$(".vault__tree .vault__row[data-path]").map((row) => row.dataset.path!);
    const from = rows.indexOf(p("four.md"));
    const to = rows.indexOf(p("two.md"));
    expect(from).toBeGreaterThan(-1);
    click(fileRow(p("four.md"))!, { ctrlKey: true });
    await settle();
    click(fileRow(p("two.md"))!, { shiftKey: true });
    await settle();
    const picked = selection().map((ref) => (ref.kind === "folder" ? ref.path : ref.kind === "note" ? ref.note.path : ""));
    expect(picked.sort()).toEqual(rows.slice(Math.min(from, to), Math.max(from, to) + 1).sort());
    expect(picked).toContain(p("three.md"));
  });

  test("right-click on a picked row offers the menu for all of them; Move to… moves them", async () => {
    clearSelection("files");
    await settle();
    click(fileRow(p("two.md"))!, { ctrlKey: true });
    await settle();
    click(fileRow(p("three.md"))!, { ctrlKey: true });
    await settle();
    contextMenu(fileRow(p("three.md"))!);
    await waitMenuItem("Move to…");
    expect(menuLabels().some((l) => /Delete/.test(l))).toBe(true);
    chooseMenu("Move to…");
    await pickQuick("A");
    await until(() => existsSync(p("A/two.md")) && existsSync(p("A/three.md")), 3000, "both moved");
    await until(() => toasts().some((t) => t.startsWith("Moved 2 items to A")), 2000, "toast");
    expect(selection()).toHaveLength(0);
  });

  test("right-click on a row that is not picked drops the pick and shows the row's own menu", async () => {
    click(fileRow(p("four.md"))!, { ctrlKey: true });
    await settle();
    contextMenu(fileRow(p("B"))!);
    await waitMenuItem("New note");
    expect(selection()).toHaveLength(0);
  });

  test("dragging one of several picked rows moves them all", async () => {
    await waitRow(p("A/two.md"));
    click(fileRow(p("A/two.md"))!, { ctrlKey: true });
    await settle();
    click(fileRow(p("A/three.md"))!, { ctrlKey: true });
    await settle();
    const { over } = drag(fileRow(p("A/two.md"))!, fileRow(p("B"))!);
    expect(over.defaultPrevented).toBe(true);
    await until(() => existsSync(p("B/two.md")) && existsSync(p("B/three.md")), 3000, "moved into B");
    await until(() => toasts().some((t) => t.startsWith("Moved 2 items to B")), 2000, "toast");
  });

  test("Move to… where nothing can go says so", async () => {
    backend.on("vaultMove", () => ({ path: null, message: "no" }));
    const done = movePathsInto([p("four.md")]);
    await pickQuick("B");
    await done;
    // The disk's own words say why.
    await until(() => toasts().includes("no"), 2000, "toast");
    // Dismissing the pick moves nothing.
    const none = movePathsInto([p("four.md"), p("B")]);
    const input = await until(() => document.querySelector<HTMLInputElement>(".cmdp__input"), 2000, "quick pick");
    expect(input.getAttribute("aria-label")).toBe("Move 2 items to");
    key("Escape", {}, input);
    await none;
    expect(backend.callsTo("vaultMove")).toHaveLength(1);
  });

  test("Delete on picked files asks, then moves them to the Trash", async () => {
    backend.on("vaultTrash", ({ path }) => ({ ok: true, message: `Moved ${path} to the Trash` }));
    click(fileRow(p("four.md"))!, { ctrlKey: true });
    await settle();
    click(fileRow(p("B"))!, { ctrlKey: true });
    await settle();
    contextMenu(fileRow(p("four.md"))!);
    const del = await waitMenuItem(/^Delete/);
    click(del);
    const dialog = await until(topDialog, 2000, "confirmation");
    expect(dialog.textContent).toContain("Trash");
    click(dialogButton(/^Delete/));
    await until(() => toasts().includes("Moved 2 items to the Trash"), 2000, "toast");
    expect(backend.callsTo("vaultTrash").map((c) => c.path).sort()).toEqual([p("B"), p("four.md")].sort());
  });

  test("trashFiles: a folder takes what is inside along; a failure says why", async () => {
    backend.on("vaultTrash", ({ path }) => (path.endsWith("A") ? { ok: false, message: "A is busy" } : { ok: true, message: "" }));
    await trashFiles([p("A"), p("A/two.md"), p("three.md")]);
    expect(backend.callsTo("vaultTrash").map((c) => c.path)).toEqual([p("A"), p("three.md")]);
    expect(toasts()).toContain("Moved 1 item to the Trash");
    expect(toasts()).toContain("A is busy");
  });

  test("Ctrl-click on an open note outside the vault picks it", async () => {
    const outside = allNotes().find((note) => !(note.path ?? "").startsWith(root))!;
    const row = $(`.vault__row[data-session="${outside.id}"]`);
    click(row, { ctrlKey: true });
    await settle();
    expect(selection().some((ref) => ref.kind === "note" && ref.note.noteId === outside.id)).toBe(true);
    click($(`.vault__row[data-session="${outside.id}"]`), { shiftKey: true });
    await settle();
    expect(selection().length).toBeGreaterThan(0);
    // With others picked, a plain click drops the pick.
    click(fileRow(p("B"))!, { ctrlKey: true });
    await settle();
    contextMenu($(`.vault__row[data-session="${outside.id}"]`));
    await waitMenuItem(/./);
    escapeMenus();
    click($(`.vault__row[data-session="${outside.id}"]`));
    await settle();
    expect(selection()).toHaveLength(0);
    expect(state.path ?? null).toBe(outside.path ?? null);
  });
});

describe("drops that must not fall through to the top folder", () => {
  test("a file over a file of its own folder stays put", async () => {
    const { mkdirSync, writeFileSync } = await import("node:fs");
    mkdirSync(p("C"), { recursive: true });
    writeFileSync(p("C/c1.md"), "# c1\n");
    writeFileSync(p("C/c2.md"), "# c2\n");
    await refreshVault();
    await waitRow(p("C"));
    if (!fileRow(p("C/c2.md"))) click(fileRow(p("C"))!);
    await waitRow(p("C/c2.md"));
    const from = fileRow(p("C/c1.md"))!;
    from.dispatchEvent(dragEvent("dragstart"));
    const over = dragEvent("dragover");
    fileRow(p("C/c2.md"))!.dispatchEvent(over);
    expect(over.defaultPrevented).toBe(false);
    expect($$(".vault .drop-inside")).toHaveLength(0);
    fileRow(p("C/c2.md"))!.dispatchEvent(dragEvent("drop"));
    await settle();
    expect(backend.callsTo("vaultMove")).toHaveLength(0);
    expect(existsSync(p("C/c1.md"))).toBe(true);
    from.dispatchEvent(dragEvent("dragend"));
  });
});
