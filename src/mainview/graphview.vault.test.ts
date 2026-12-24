/**
 * The graph view across notes: the Vault and Chosen scopes (the
 * workspace index, through the real workspaceGraph handler), Reach,
 * communities, a truncated graph, a workspace that cannot be read, and
 * boards and plans as nodes of their own.
 */
import { afterEach, beforeAll, expect, test } from "bun:test";
import { $, $$, backend, boot, byText, click, findByText, key, settle, type, until } from "../../test/app";
import { ctx, drawnNodes, idle, installCanvas, nodeAt, sampleDoc, tap } from "../../test/helpers/graph";
import { emptyDoc, newPage, paragraph } from "../shared/document";
import { refKey, type ItemRef } from "../shared/itemref";
import { closeGraph, openGraph } from "./graphview";
import { activeNote, paint, reopenNote, state, tabs } from "./state";
import { noteKeyOf } from "./workspace";

let home = "";

beforeAll(async () => {
  installCanvas();
  await boot();
  state.doc = sampleDoc();
  state.pageId = "pgA";
  activeNote().revision += 1;
  activeNote().dirty = true;
  home = activeNote().id;
  // A second open note: Zeta (#red) and Eta, which links to Zeta.
  const other = emptyDoc("Other note");
  other.pages = [
    { ...newPage("Zeta", [paragraph("Zeta text #red")]), id: "pgZ" },
    { ...newPage("Eta", [paragraph(`See <a href="#pgZ">Zeta</a>`)]), id: "pgH" },
  ];
  reopenNote(other, null, "noter");
  tabs.select(home);
  paint();
  await settle();
});

afterEach(async () => {
  backend.reset();
  closeGraph();
  document.querySelectorAll(".pop").forEach((el) => el.remove());
  await settle();
});

const graph = () => $(".graph");
const canvas = () => $("canvas.graph__canvas");
const count = () => $$(".graph__count", graph())[1]!.textContent ?? "";
const live = () => $('.graph__sr[role="status"]').textContent ?? "";
const labels = () => [...drawnNodes().keys()].sort();
const seg = (label: string, text: string) => byText(text, "button", $(`.graph__seg[aria-label="${label}"]`));
const here = () => noteKeyOf(activeNote());

function entry(label: string): HTMLButtonElement {
  for (const pop of $$(".pop").reverse()) {
    const found = [...pop.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.querySelector(".pop__label")?.textContent === label);
    if (found) return found;
  }
  throw new Error(`no menu entry ${label}`);
}
function nodeMenu(label: string): void {
  const at = nodeAt(label);
  canvas().dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: at.x, clientY: at.y, button: 2 }));
}

async function loaded(): Promise<void> {
  await until(() => !count().includes("Loading"), 3000, "the workspace graph");
  await idle();
}

test("Vault: every open note's pages, from the workspace index; This note goes back", async () => {
  openGraph({ scope: "vault", local: false, mode: "links" });
  // Until the index answers, it says it is reading.
  expect(count()).toBe("Loading…");
  expect($(".graph__empty").textContent).toBe("Reading the workspace…");
  await loaded();
  expect(seg("Scope", "Vault").getAttribute("aria-pressed")).toBe("true");
  // The Chosen scope is offered only when something was chosen.
  expect(seg("Scope", "Chosen").hidden).toBe(true);
  expect(backend.callsTo("workspaceGraph").length).toBe(1);
  expect(count()).toContain("2 notes");
  expect(count()).toContain("7 pages");
  expect(labels()).toEqual(expect.arrayContaining(["Alpha", "Zeta", "Eta"]));
  // The keyboard says which note a page is in.
  canvas().focus();
  canvas().dispatchEvent(new FocusEvent("focus"));
  expect(live()).toContain("the open page");
  let guard = 0;
  while (!live().includes(" in Other note") && guard++ < 12) key(["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"][guard % 4]!, {}, canvas());
  // Copy link of a page in another note names the note.
  let copied = "";
  const clipboard = navigator.clipboard as unknown as { writeText: (text: string) => Promise<void> };
  const writeText = clipboard.writeText;
  clipboard.writeText = async (text: string) => void (copied = text);
  nodeMenu("Zeta");
  expect(menuHas("Reveal in sidebar")).toBe(false);
  click(entry("Copy link"));
  clipboard.writeText = writeText;
  expect(copied).toBe("[[Other note#Zeta]]");
  // Local in the vault centres on the open page.
  click(seg("Which pages", "Local"));
  await loaded();
  expect(labels()).toContain("Alpha");
  expect(labels()).not.toContain("Zeta");
  click(seg("Which pages", "All"));
  // Find in the vault searches every note's text.
  const find = $(".graph__find") as HTMLInputElement;
  type(find, "zeta text");
  await until(() => ($$(".graph__count", graph())[0]!.textContent ?? "").includes("in the text"), 2000, "text hit");
  type(find, "");
  // Several picked, Show only these: becomes the Chosen scope.
  tap(canvas(), 1, 1);
  const zeta = nodeAt("Zeta");
  const eta = nodeAt("Eta");
  tap(canvas(), zeta.x, zeta.y, { shift: true });
  tap(canvas(), eta.x, eta.y, { shift: true });
  nodeMenu("Zeta");
  expect(entry("Create a graph page from them").disabled).toBe(true);
  click(entry("Show only these"));
  await loaded();
  expect(seg("Scope", "Chosen").getAttribute("aria-pressed")).toBe("true");
  expect(labels()).toEqual(["Eta", "Zeta"]);
  // Back to the open note.
  click(seg("Scope", "This note"));
  await idle();
  expect(count()).toContain("5 pages");
  expect(count()).not.toContain("notes");
  // Same scope again: nothing to do.
  click(seg("Scope", "This note"));
});

function menuHas(label: string): boolean {
  return $$(".pop .pop__label").some((el) => el.textContent === label);
}

test("Chosen: the refs and, with Reach, what lies near them, drawn dimmer", async () => {
  const refs: ItemRef[] = [{ kind: "page", note: here(), pageId: "pgD" }, { kind: "page", note: here(), pageId: "pgB" }];
  openGraph({ refs, reach: 1, local: false, mode: "links" });
  await loaded();
  expect(seg("Scope", "Chosen").hidden).toBe(false);
  expect(seg("Scope", "Chosen").getAttribute("aria-pressed")).toBe("true");
  const reach = $('input[aria-label="Reach"]') as HTMLInputElement;
  expect(reach.closest("label")!.hidden).toBe(false);
  expect(reach.value).toBe("1");
  // Beta's neighbours come in: Alpha (and Gamma, which Beta embeds).
  expect(labels()).toEqual(expect.arrayContaining(["Alpha", "Beta", "Delta"]));
  expect(labels()).not.toContain("Zeta");
  // Keyboard: Alpha is outside the chosen refs.
  canvas().focus();
  canvas().dispatchEvent(new FocusEvent("focus"));
  let guard = 0;
  while (!live().includes("outside the chosen scope") && guard++ < 12) key(["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"][guard % 4]!, {}, canvas());
  expect(live()).toContain("outside the chosen scope");
  // Reach 0: only the refs; a fresh query.
  const calls = backend.callsTo("workspaceGraph").length;
  type(reach, "0");
  await loaded();
  expect(backend.callsTo("workspaceGraph").length).toBe(calls + 1);
  expect(labels()).toEqual(["Beta", "Delta"]);
  // With Reach 0 the mentions are looked up inside the chosen refs only.
  const beta = nodeAt("Beta");
  const asked = backend.callsTo("workspaceOccurrences").length;
  tap(canvas(), beta.x, beta.y);
  // (the page's own backlinks ask too: the graph's request is the one with text matches)
  const graphAsks = () => backend.callsTo("workspaceOccurrences").slice(asked).filter((params) => params.text);
  await until(() => graphAsks().length > 0, 2000, "occurrences");
  expect(graphAsks().at(-1).scope.length).toBe(2);
  // Find searches only the refs.
  type($(".graph__find") as HTMLInputElement, "alone");
  await until(() => backend.callsTo("workspaceSearch").length > 0, 2000, "search");
  expect(backend.callsTo("workspaceSearch").at(-1).refs.length).toBe(2);
  state.pageId = "pgA";
});

test("openGraph with refs but none given falls back to the note; scope and reach are kept", async () => {
  openGraph({ refs: [], local: false });
  await idle();
  expect(seg("Scope", "This note").getAttribute("aria-pressed")).toBe("true");
});

test("Ctrl G after a graph made from chosen pages graphs the open note again, not those pages", async () => {
  openGraph({ refs: [{ kind: "page", note: here(), pageId: "pgD" }], reach: 0, local: false, mode: "links" });
  await loaded();
  expect(seg("Scope", "Chosen").getAttribute("aria-pressed")).toBe("true");
  closeGraph();
  openGraph({ local: false });
  await idle();
  expect(seg("Scope", "This note").getAttribute("aria-pressed")).toBe("true");
});

test("communities colour the pages, with a key, and the count leaves out the notes", async () => {
  const id = (pageId: string) => refKey({ kind: "page", note: here(), pageId });
  openGraph({
    refs: [{ kind: "note", note: here() }],
    reach: 0,
    local: false,
    mode: "links",
    communities: [
      { label: "Group one", color: "#ff0000", ids: [id("pgA"), id("pgB")] },
      { label: "Group two", color: "#00ff00", ids: [id("pgC"), id("pgD")] },
    ],
  });
  await loaded();
  expect(count()).toContain("5 pages");
  expect($(".graph__key").hidden).toBe(false);
  expect($("#graph-key-list").textContent).toContain("Group one");
  expect($("#graph-key-list").textContent).toContain("Group two");
  const fills = ctx().calls.filter((call) => call.name === "fill").length;
  expect(fills).toBeGreaterThan(0);
  // Another scope drops the communities.
  click(seg("Scope", "Vault"));
  await loaded();
  expect(count()).toContain("2 notes");
  expect($("#graph-key-list").textContent).not.toContain("Group one");
});

test("a truncated graph says so; an unreadable workspace says why", async () => {
  backend.on("workspaceGraph", () => ({
    nodes: [],
    edges: [],
    projects: [],
    pageCount: 0,
    tagCount: 0,
    truncated: 12,
  }));
  // (a mode no earlier test drew the vault in: the graph is cached per scope and mode)
  openGraph({ scope: "vault", local: false, mode: "dirtree" });
  await until(() => findByText("12 more left out", ".toast"), 2000, "toast");
  closeGraph();
  backend.on("workspaceGraph", () => {
    throw new Error("disk on fire");
  });
  openGraph({ scope: "vault", local: false, mode: "tags" });
  await until(() => $(".graph__empty").textContent?.includes("could not be read"), 2000, "error");
  expect($(".graph__empty").textContent).toBe("The workspace could not be read: disk on fire");
  backend.off("workspaceGraph");
  click(seg("Layout", "Links"));
  await loaded();
});

test("when the index cannot search or list mentions, Find keeps to titles and the list is empty", async () => {
  backend.on("workspaceSearch", () => {
    throw new Error("no index");
  });
  backend.on("workspaceOccurrences", () => {
    throw new Error("no index");
  });
  openGraph({ scope: "note", local: false, mode: "links" });
  await idle();
  const find = $(".graph__find") as HTMLInputElement;
  type(find, "alone");
  await until(() => backend.callsTo("workspaceSearch").length > 0, 2000, "search");
  await settle(5);
  expect($$(".graph__count", graph())[0]!.textContent).toBe("");
  type(find, "");
  const gamma = nodeAt("Gamma");
  tap(canvas(), gamma.x, gamma.y);
  await until(() => findByText("No other page links to it", "p"), 2000, "empty mentions");
  state.pageId = "pgA";
});

test("Boards and plans: a board is a diamond tied to its page and to the pages its cards link to", async () => {
  openGraph({ scope: "note", local: false, mode: "links" });
  await idle();
  click($('button[aria-controls="graph-display"]'));
  const blocks = byText("Boards and plans", "label.graph__field", graph()).querySelector("input") as HTMLInputElement;
  click(blocks);
  await idle();
  expect(JSON.parse(localStorage.getItem("noter.graph.prefs")!).blocks).toBe(true);
  expect(labels()).toContain("Tasks");
  // The count above the graph counts it too.
  const counted = () => [...graph().querySelectorAll(".graph__count")].map((el) => el.textContent ?? "").find((text) => /page/.test(text)) ?? "";
  expect(counted()).toContain("1 board or drawing");
  // The key names the diamond.
  expect($("#graph-key-list").textContent).toContain("Board, plan or drawing");
  // Its menu.
  nodeMenu("Tasks");
  expect($(".pop .pop__group").textContent).toContain("Board · Tasks");
  click(entry("Select the pages it links to"));
  expect(live()).toMatch(/selected/);
  tap(canvas(), 1, 1);
  // Keyboard: it describes itself.
  canvas().focus();
  canvas().dispatchEvent(new FocusEvent("focus"));
  let guard = 0;
  while (!live().startsWith("Board ") && guard++ < 12) key(["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"][guard % 4]!, {}, canvas());
  expect(live()).toMatch(/^Board Tasks, 1 card, links to \d pages?/);
  // A click shows the board beside the graph.
  const tasks = nodeAt("Tasks");
  tap(canvas(), tasks.x, tasks.y);
  await until(() => graph().classList.contains("graph--docked"), 2000, "docked");
  await idle();
  expect(state.pageId).toBe("pgB");
  nodeMenu("Tasks");
  click(entry("Open"));
  await idle();
  // In the vault too.
  openGraph({ scope: "vault", local: false, mode: "links" });
  await loaded();
  expect(labels()).toContain("Tasks");
  expect(ctx().calls.some((call) => call.name === "closePath")).toBe(true);
  click($('button[aria-controls="graph-display"]'));
  click(byText("Boards and plans", "label.graph__field", graph()).querySelector("input")!);
  await loaded();
  expect(labels()).not.toContain("Tasks");
  expect(counted()).not.toContain("board");
  state.pageId = "pgA";
});

test("a local graph centred on a page that is not open; keyboard focus starts nearest the middle", async () => {
  state.pageId = "pgD";
  openGraph({ local: true, centre: "pgA", scope: "note", mode: "links" });
  await idle();
  expect(labels()).toContain("Alpha");
  // The centre is ringed; the keyboard starts there.
  canvas().focus();
  canvas().dispatchEvent(new FocusEvent("focus"));
  expect(live()).toContain("Alpha");
  closeGraph();
  // The open page is not in a chosen set: focus goes to the dot nearest the middle.
  openGraph({ pageIds: ["pgB", "pgC"], scope: "note", local: false });
  await idle();
  canvas().focus();
  canvas().dispatchEvent(new FocusEvent("focus"));
  expect(live()).toMatch(/Beta|Gamma/);
  // Home: the open page is not drawn, so nothing moves.
  const before = live();
  key("Home", {}, canvas());
  expect(live()).toBe(before);
  state.pageId = "pgA";
});

test("the vault is read again each time the graph is opened: a page added since is there", async () => {
  openGraph({ scope: "vault", mode: "links" });
  await until(() => count().includes("page"), 3000, "the vault's graph");
  const before = labels().length;
  closeGraph();
  state.doc.pages.push({ ...newPage("Added since", [paragraph(`<a href="#pgA">Alpha</a>`)]), id: "pgNew" });
  activeNote().revision += 1;
  openGraph({ scope: "vault", mode: "links" });
  await until(() => labels().length === before + 1, 3000, "the new page");
  expect(labels()).toContain("Added since");
});
