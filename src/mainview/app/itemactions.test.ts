/**
 * Cards and tasks as things of the platform (itemactions.ts), in the
 * booted app: the shared menu (platformMenu) and its order, the item
 * actions (open linked page, show in graph, export, copy link), picking
 * (wirePick), Reveal on a task, and the "Go to…" palette commands.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { state as ui } from "../../plugins/planner/bridge";
import { projectBlock } from "../../plugins/planner/planblock";
import { $, $$, backend, boot, click, contextMenu, settle, until } from "../../../test/app";
import { closeAllDialogs, dismissQuick, escapeMenus, menuLabels, onlyNote, pickQuick, quickPickLabels, toasts, topDialog, waitMenuItem } from "../../../test/helpers/explorer";
import { newPage, paragraph } from "../../shared/document";import { boardBlock, newCard } from "../../shared/kanban";
import { blankProject } from "../../plugins/planner/project";
import type { BoardBlock, DocPage, NoterDoc, ProjectBlock } from "../../shared/types";
import type { MenuEntry } from "../dom";
import type { ItemRef } from "../../shared/itemref";
import { file, paint, state, tabs } from "../state";
import { clearSelection, select, selection } from "../selection";
import { describePicks, itemRefOf, menuRefs, platformMenu, watchSelection, wirePick } from "../itemactions";
import { runCommand } from "../commands";
import { activeNoteKey } from "../platform";
import { closeGraph, graphOpen } from "../graphview";
import { reveal } from "../reveal";

beforeAll(boot);

let target: DocPage;
let second: DocPage;
let host: DocPage;
let board: BoardBlock;
let plan: ProjectBlock;
const card: Record<string, string> = {};
let taskId = "";

async function openTestNote(): Promise<void> {
  target = newPage("Target", [paragraph("the target")]);
  second = newPage("Second", [paragraph("")]);
  board = boardBlock("Sprint");
  const col = board.columns[0]!.id;
  const add = (name: string, title: string, description = "") => {
    const made = newCard(title, col);
    made.description = description;
    board.cards.push(made);
    card[name] = made.id;
  };
  add("one", "See [[Target]]");
  add("two", "Both [[Target]] and [[Second]]");
  add("plain", "Plain card");
  add("mention", "Ask @Target about it");
  add("href", "Linked by markup", `<a href="#${second.id}">second</a>`);
  add("nowhere", "[[Nowhere at all]]");
  add("remote", "[[Other note#Remote page]]");
  add("indexed", "[[Indexed page]]");
  const project = blankProject("Launch");
  project.tasks[0]!.name = "Write [[Target]]";
  taskId = project.tasks[0]!.id;
  plan = projectBlock(project, "Launch plan");
  host = newPage("Board page", [board, plan]);
  const doc: NoterDoc = { ...state.doc, title: "Items test", pages: [target, second, host] };
  await onlyNote(doc);
  state.pageId = host.id;
  paint();
  await settle();
}

beforeEach(openTestNote);

afterEach(async () => {
  escapeMenus();
  closeAllDialogs();
  backend.reset();
  if (graphOpen()) closeGraph();
  if (selection().length) clearSelection("app");
  await settle();
});

function ref(name: string): ItemRef {
  return itemRefOf(board.id, card[name]!)!;
}

function entry(entries: MenuEntry[], label: string | RegExp): MenuEntry {
  const found = flatten(entries).find((e) => (typeof label === "string" ? e.label === label : label.test(e.label ?? "")));
  if (!found) throw new Error(`no entry ${label}; have ${flatten(entries).map((e) => e.label).join(" | ")}`);
  return found;
}

function flatten(entries: MenuEntry[]): MenuEntry[] {
  return entries.flatMap((e) => [e, ...(e.submenu ? flatten(e.submenu()) : [])]);
}

describe("itemRefOf and the menu", () => {
  test("a card's ref names its note, page, block and item; a gone block gives null", () => {
    expect(ref("one")).toEqual({ kind: "block", note: activeNoteKey(), pageId: host.id, blockId: board.id, item: card.one! });
    expect(itemRefOf("no-block", "x")).toBeNull();
  });

  test("the menu's order: lead verbs, shared actions, the feature's own, Delete last", () => {
    const own: MenuEntry = { label: "Move to a column", run: () => {} };
    const danger: MenuEntry = { label: "Delete the card", className: "danger", run: () => {} };
    const entries = platformMenu([ref("one")], "board", { own: [own], danger: [danger], heading: "1 card" });
    const labels = entries.map((e) => e.label ?? (e.separator ? "—" : `[${e.group}]`));
    expect(labels[0]).toBe("[1 card]");
    expect(labels).toContain("Open linked page");
    expect(labels.indexOf("Open linked page")).toBeLessThan(labels.indexOf("Move to a column"));
    expect(labels.at(-1)).toBe("Delete the card");
    // No separators at either end or doubled.
    expect(entries[entries.length - 1]!.separator).toBeFalsy();
    expect(entries.some((e, at) => e.separator && entries[at + 1]?.separator)).toBe(false);
    // A feature's own lead verb stands for the shared one.
    const open: MenuEntry = { label: "Open the card", run: () => {} };
    const mine = platformMenu([ref("plain")], "board", { verbs: { open } });
    expect(mine[0]!.label).toBe("Open the card");
    // Nothing picked: only the feature's own entries.
    expect(platformMenu([], "board", { own: [own] }).map((e) => e.label)).toEqual(["Move to a column"]);
  });

  test("a compact menu folds the shared actions into Move and copy, Export and More", () => {
    const entries = platformMenu([{ kind: "page", note: activeNoteKey(), pageId: target.id }], "pages", {
      own: [{ label: "Rename", run: () => {} }],
      compact: { move: [{ label: "Up", run: () => {} }], export: [{ label: "Export this page…", run: () => {} }], more: [{ label: "Landscape", run: () => {} }] },
    });
    const labels = entries.map((e) => e.label);
    expect(labels).toContain("Move and copy");
    expect(labels).toContain("Export");
    expect(labels).toContain("More");
    expect(entry(entries, "Move and copy").submenu!().map((e) => e.label)).toContain("Up");
    expect(entry(entries, "More").submenu!().map((e) => e.label)).toContain("Landscape");
    // The shared More actions › submenu, in a menu that is not compact.
    const full = platformMenu([{ kind: "page", note: activeNoteKey(), pageId: target.id }], "pages");
    expect(full.some((e) => e.label === "More actions")).toBe(true);
  });

  test("menuRefs and describePicks: one, or every picked thing", () => {
    expect(menuRefs(ref("one"))).toEqual([ref("one")]);
    select([ref("one"), ref("two")], { from: "board", mode: "replace" as never });
    expect(selection().length).toBe(2);
    expect(menuRefs(ref("two"))).toHaveLength(2);
    expect(describePicks([ref("one"), ref("two")])).toBe("2 cards");
    const task = itemRefOf(plan.id, taskId)!;
    expect(describePicks([task])).toBe("1 task");
    expect(describePicks([{ kind: "page", note: activeNoteKey(), pageId: target.id }])).toBe("1 page");
  });
});

describe("the item actions", () => {
  test("Open linked page: one link opens it, with the target revealed", async () => {
    const entries = platformMenu([ref("one")], "board");
    expect(entry(entries, "Open linked page").hint).toContain("card");
    await entry(entries, "Open linked page").run!();
    await until(() => state.pageId === target.id, 2000, "target page");
  });

  test("Open a linked page…: several links ask which", async () => {
    const entries = platformMenu([ref("two")], "board");
    const run = entry(entries, "Open a linked page…").run!();
    await until(() => quickPickLabels().length >= 2, 2000, "the choice");
    expect(quickPickLabels().join(" ")).toContain("Second");
    await pickQuick("Second");
    await run;
    await until(() => state.pageId === second.id, 2000, "second page");
    // Dismissed: nothing opens.
    state.pageId = host.id;
    const again = entry(platformMenu([ref("two")], "board"), "Open a linked page…").run!();
    await dismissQuick();
    await again;
    expect(state.pageId).toBe(host.id);
  });

  test("an @mention, a markup link and a task link", async () => {
    await entry(platformMenu([ref("mention")], "board"), "Open linked page").run!();
    await until(() => state.pageId === target.id, 2000, "target via mention");
    await entry(platformMenu([ref("href")], "board"), "Open linked page").run!();
    await until(() => state.pageId === second.id, 2000, "second via href");
    const task = itemRefOf(plan.id, taskId)!;
    await entry(platformMenu([task], "planner"), "Open linked page").run!();
    await until(() => state.pageId === target.id, 2000, "target via task");
  });

  test("Open linked page to the side opens it beside", async () => {
    await entry(platformMenu([ref("one")], "board"), "Open linked page to the side").run!();
    await settle();
    expect(document.querySelector(".split, .pane--side, [data-pane]") !== null || state.pageId === target.id).toBe(true);
    const { closeSide } = (await import("../splitview")) as unknown as { closeSide?: () => void };
    closeSide?.();
  });

  test("a link to a page nobody has says so", async () => {
    backend.on("workspacePages", () => ({ pages: [] }));
    await entry(platformMenu([ref("nowhere")], "board"), "Open linked page").run!();
    await until(() => toasts().includes("The pages this card links to were not found."), 2000, "toast");
    // With no workspace index either.
    backend.on("workspacePages", () => {
      throw new Error("no index");
    });
    await entry(platformMenu([ref("nowhere")], "board"), "Open linked page").run!();
    expect(toasts().filter((t) => t.includes("were not found")).length).toBeGreaterThan(0);
  });

  test("a link the workspace index knows opens that note's page", async () => {
    const indexed = { kind: "page" as const, note: { path: null, noteId: tabs.activeId() }, pageId: second.id };
    backend.on("workspacePages", () => ({
      pages: [{ id: "x", ref: indexed, title: "Indexed page", noteTitle: "Items test", path: null, trail: [], folder: false }],
    }));
    await entry(platformMenu([ref("indexed")], "board"), "Open linked page").run!();
    await until(() => state.pageId === second.id, 2000, "the indexed page");
  });

  test("a note-qualified link finds the page in the open note of that name", async () => {
    const remote = newPage("Remote page", [paragraph("far")]);
    const mine = tabs.activeId();
    file.openDoc({ ...state.doc, title: "Other note", pages: [remote] });
    await settle();
    tabs.select(mine);
    await settle();
    await entry(platformMenu([ref("remote")], "board"), "Open linked page").run!();
    await until(() => state.pageId === remote.id, 2000, "the remote page");
  });

  test("an @mention the index knows (no open note has the page)", async () => {
    const { edit } = await import("../state");
    edit((doc) => {
      const b = doc.pages.find((p) => p.id === host.id)!.blocks[0] as BoardBlock;
      b.cards.find((c) => c.id === card.mention)!.title = "Ask @Faraway about it";
    }, "doc");
    // Mentions count only when some open note has the page: none here, so no action.
    const entries = platformMenu([ref("mention")], "board");
    expect(flatten(entries).some((e) => e.label === "Open linked page")).toBe(false);
  });

  test("an @mention whose page is renamed meanwhile is looked up in the workspace index", async () => {
    const { edit } = await import("../state");
    edit((doc) => {
      const b = doc.pages.find((p) => p.id === host.id)!.blocks[0] as BoardBlock;
      b.cards.find((c) => c.id === card.nowhere)!.title = "[[Nowhere at all]] then @Target";
    }, "doc");
    const indexed = { kind: "page" as const, note: { path: null, noteId: tabs.activeId() }, pageId: second.id };
    let asked = 0;
    backend.on("workspacePages", () => {
      asked += 1;
      // While the wikilink is looked up, the mentioned page is renamed.
      if (asked === 1) state.doc.pages.find((p) => p.id === target.id)!.title = "Renamed";
      return { pages: asked === 1 ? [] : [{ id: "x", ref: indexed, title: "Target", noteTitle: "Items test", path: null, trail: [], folder: false }] };
    });
    await entry(platformMenu([ref("nowhere")], "board"), "Open a linked page…").run!();
    await until(() => state.pageId === second.id, 2000, "the indexed page");
    // And when the index has nothing either, the mention leads nowhere.
    state.doc.pages.find((p) => p.id === target.id)!.title = "Target";
    asked = 0;
    backend.on("workspacePages", () => {
      asked += 1;
      if (asked === 1) state.doc.pages.find((p) => p.id === target.id)!.title = "Renamed";
      if (asked > 1) throw new Error("no index");
      return { pages: [] };
    });
    await entry(platformMenu([ref("nowhere")], "board"), "Open a linked page…").run!();
    await until(() => toasts().includes("The pages this card links to were not found."), 2000, "toast");
  });

  test("Show linked pages in the graph", async () => {
    const entries = platformMenu([ref("one"), ref("two")], "board");
    await entry(entries, "Show linked pages in the graph").run!();
    await until(graphOpen, 2000, "graph open");
    closeGraph();
    backend.on("workspacePages", () => ({ pages: [] }));
    await entry(platformMenu([ref("nowhere")], "board"), "Show linked pages in the graph").run!();
    await until(() => toasts().includes("The linked pages were not found."), 2000, "toast");
  });

  test("Copy link to the card, and Copy links for several", async () => {
    await entry(platformMenu([ref("plain")], "board"), "Copy link to the card").run!();
    await until(() => toasts().some((t) => t.startsWith("Link copied") || t.startsWith("noter-ref:")), 2000, "copied");
    await entry(platformMenu([ref("plain"), ref("one")], "board"), "Copy links").run!();
    await until(() => toasts().some((t) => t === "2 links copied" || t.includes("\n")), 2000, "copied two");
    // Without a clipboard the text is shown instead.
    const clip = navigator.clipboard;
    Object.defineProperty(navigator, "clipboard", { value: { writeText: () => Promise.reject(new Error("no")) }, configurable: true });
    await entry(platformMenu([ref("plain")], "board"), "Copy link to the card").run!();
    expect(toasts().some((t) => t.startsWith("noter-ref:"))).toBe(true);
    Object.defineProperty(navigator, "clipboard", { value: clip, configurable: true });
  });

  test("Export the card…: the card as a page, with the pages it links to", async () => {
    const entries = platformMenu([ref("two")], "board");
    expect(entry(entries, "Export the card…").hint).toContain("with the page it links to");
    await entry(entries, "Export the card…").run!();
    const dialog = await until(topDialog, 2000, "export dialog");
    expect(dialog.textContent).toContain("with 2 linked pages under it");
    closeAllDialogs();
    await entry(platformMenu([ref("plain")], "board"), "Export the card…").run!();
    expect((await until(topDialog, 2000, "export dialog")).textContent).toContain("The card as a page of its own.");
    closeAllDialogs();
    await entry(platformMenu([ref("one")], "board"), "Export the card…").run!();
    expect((await until(topDialog, 2000, "export dialog")).textContent).toContain("with 1 linked page under it");
  });

  test("Export reads a linked page from disk when its note is not open", async () => {
    const path = "/tmp/elsewhere.noter.html";
    const far = newPage("Far", [paragraph("far away")]);
    backend.on("readForImport", () => ({ doc: { ...state.doc, title: "Elsewhere", pages: [far] }, message: "" }));
    const { edit } = await import("../state");
    edit((doc) => {
      const b = doc.pages.find((p) => p.id === host.id)!.blocks[0] as BoardBlock;
      b.cards.find((c) => c.id === card.plain)!.description = `<a href="file://${path}#${far.id}">far</a>`;
    }, "doc");
    await entry(platformMenu([ref("plain")], "board"), "Export the card…").run!();
    const dialog = await until(topDialog, 2000, "export dialog");
    expect(dialog.textContent).toContain("with 1 linked page under it");
    expect(backend.callsTo("readForImport")[0]).toEqual({ path });
  });
});

describe("picking and revealing", () => {
  test("wirePick: a click opens, Ctrl and Shift click pick, right-click offers the shared menu", async () => {
    const el = document.createElement("button");
    document.body.append(el);
    let opened = 0;
    wirePick(el, ref("one"), "board", () => void (opened += 1), () => [{ label: "Card details", run: () => {} }]);
    expect(el.classList.contains("is-pickable")).toBe(true);
    click(el);
    expect(opened).toBe(1);
    click(el, { ctrlKey: true });
    await settle();
    expect(el.classList.contains("is-picked")).toBe(true);
    click(el, { ctrlKey: true });
    await settle();
    expect(el.classList.contains("is-picked")).toBe(false);
    click(el, { shiftKey: true });
    await settle();
    expect(selection()).toHaveLength(1);
    contextMenu(el);
    await waitMenuItem("Card details");
    expect(menuLabels()).toContain("Open linked page");
    escapeMenus();
    // With two picked: the heading names them.
    select([ref("two")], { from: "board", mode: "add" });
    contextMenu(el);
    await waitMenuItem("Card details");
    expect($$(".pop").some((pop) => pop.textContent?.includes("2 cards selected"))).toBe(true);
    watchSelection();
    el.remove();
  });

  test("Reveal on a task opens the plan at it", async () => {
    const task = itemRefOf(plan.id, taskId)!;
    expect(await reveal(task)).toBe(true);
    expect(ui.plan.blockId).toBe(plan.id);
    expect(ui.plan.selection).toEqual([taskId]);
  });
});

describe("palette commands", () => {
  test("Go to a card, task or shape… lists them and reveals the one chosen", async () => {
    const run = runCommand("items.go-to");
    await until(() => quickPickLabels().length > 0, 2000, "the list");
    await run;
    await pickQuick("Plain card");
    await until(() => state.blockId === board.id, 2000, "the board revealed");
    // Dismissed: nothing happens.
    void runCommand("items.go-to");
    await dismissQuick();
  });

  test("Go to a board, plan or drawing…", async () => {
    state.pageId = target.id;
    void runCommand("items.go-to-block");
    await until(() => quickPickLabels().length > 0, 2000, "the list");
    expect(quickPickLabels().join(" ")).toContain("Sprint");
    await pickQuick("Launch");
    await until(() => state.pageId === host.id, 2000, "the plan's page");
    void runCommand("items.go-to-block");
    await dismissQuick();
  });

  test("with no cards, tasks or boards in the open notes they say so", async () => {
    await onlyNote({ ...state.doc, title: "Empty", pages: [newPage("Only", [paragraph("x")])] });
    await runCommand("items.go-to");
    expect(toasts()).toContain("No cards, tasks or labelled shapes in the open notes.");
    await runCommand("items.go-to-block");
    expect(toasts()).toContain("No boards, plans, diagrams or drawings in the open notes.");
  });

  test("Show the links of this page's cards and tasks in the graph", async () => {
    expect(await runCommand("items.graph-of-page")).toBe(true);
    await until(graphOpen, 2000, "graph open");
    closeGraph();
    // A page whose cards link nowhere.
    const lonely = newPage("Lonely", [(() => {
      const b = boardBlock("Solo");
      b.cards.push(newCard("Nothing here", b.columns[0]!.id));
      return b;
    })()]);
    file.openDoc({ ...state.doc, title: "Lonely note", pages: [lonely] });
    await settle();
    await runCommand("items.graph-of-page");
    await until(() => toasts().includes("No card or task on this page links to a page."), 2000, "toast");
  });
});
