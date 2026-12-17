/**
 * The second integration pass (docs/PLATFORM.md, "Integration matrix"):
 * diagram shapes and drawing elements as items, @mentions typed in plain
 * fields (card titles, task names, shape labels) as links, and boards,
 * plans and diagrams as nodes of the graph.
 */
import { describe, expect, test } from "bun:test";
import { blockItems, featureName, findItem, itemNoun, withoutItems } from "./blockitems";
import { canvasBlock, defaultPrint, diagramBlock, newPage, paragraph, projectBlock } from "./document";
import { makeCaption, makeLink, makeNode } from "./diagram";
import { addBlockNodes, indexedGraphData, type SimNode } from "./graphinput";
import { addCard, boardBlock } from "./kanban";
import { starterProject } from "./project";
import { DOC_VERSION, type DocPage, type NoterDoc } from "./types";
import { blockNodeId, buildWorkspace, indexNote, itemBacklinks, itemLinks, mentionPrefixes, occurrences, pageNodeId, workspaceGraph, workspaceStats } from "./workspaceindex";

const NOTE = { path: "/v/a.noter.html", noteId: "" };
const OTHER_NOTE = { path: "/v/b.noter.html", noteId: "" };

function doc(title: string, pages: DocPage[]): NoterDoc {
  return { version: DOC_VERSION, title, print: defaultPrint(), pages };
}

const end = (nodeId: string | null) => ({ nodeId, port: "auto" as const, anchor: null, field: null, x: 0, y: 0 });

/** A note with a board, a plan, a diagram and a drawing whose items name pages in plain words. */
function fixture() {
  const design = newPage("Design doc");
  const roadmap = newPage("Roadmap");
  const host = newPage("Host");
  const board = boardBlock("Sprint");
  const card = addCard(board, board.columns[0]!.id, "Review @Design doc by Friday");
  const quiet = addCard(board, board.columns[0]!.id, "Lunch @ noon, mail me@example.com");
  const plan = projectBlock(starterProject("2026-01-05"), "");
  const task = plan.project.tasks[0]!;
  task.name = "Ship @Roadmap.";
  const box = makeNode({ label: "API [[Roadmap]]" });
  const caption = makeCaption({ text: "Notes for @Design doc" });
  const line = makeLink(end(box.id), end(caption.id));
  const named = makeLink(end(box.id), end(caption.id), { label: "calls" });
  const diagram = diagramBlock({ canvas: { width: 800, height: 600, background: "#fff", grid: 10, showGrid: false, snap: false, autoFit: false }, elements: [box, caption, line, named] }, "Architecture");
  const drawing = canvasBlock({
    elements: [
      { id: "t1", type: "text", text: "See [[Design doc]]", originalText: "See [[Design doc]]" },
      { id: "r1", type: "rectangle" },
      { id: "r2", type: "rectangle", link: "[[Roadmap]]" },
      { id: "gone", type: "text", text: "deleted", isDeleted: true },
    ],
    appState: {},
    files: {},
  });
  host.blocks = [paragraph("Plans."), board, plan, diagram, drawing];
  const note = doc("A", [host, design, roadmap]);
  return { note, host, design, roadmap, board, card, quiet, plan, task, diagram, box, caption, line, named, drawing };
}

describe("items: diagram shapes and drawing elements", () => {
  test("a diagram's shapes are items, unlabelled connectors are not", () => {
    const { diagram, box, caption, line, named } = fixture();
    expect(itemNoun(diagram)).toBe("shape");
    const items = blockItems(diagram);
    expect(items.map((item) => item.id)).toEqual([box.id, caption.id, named.id]);
    expect(items.map((item) => item.label)).toEqual(["API [[Roadmap]]", "Notes for @Design doc", "calls"]);
    expect(findItem(diagram, line.id)).toBeNull();
    expect((withoutItems(diagram) as typeof diagram).diagram.elements.map((element) => element.id)).toEqual([line.id]);
    expect(featureName(diagram)).toBe("Architecture");
  });

  test("a drawing's elements with words or a link are items; strokes and deleted ones are not", () => {
    const { drawing } = fixture();
    expect(itemNoun(drawing)).toBe("element");
    const items = blockItems(drawing);
    expect(items.map((item) => item.id)).toEqual(["t1", "r2"]);
    expect(items[0]!.label).toBe("See [[Design doc]]");
    expect(items[1]!.label).toBe("Linked shape");
    expect(items[1]!.texts).toEqual(["[[Roadmap]]"]);
  });

  test("links in shapes and drawing elements are filed under them", () => {
    const { note, host, diagram, box, drawing } = fixture();
    const entry = indexNote(note, NOTE);
    const page = entry.pages.find((p) => p.pageId === host.id)!;
    const inShape = page.links.find((link) => link.item === box.id)!;
    expect(inShape.to).toEqual({ kind: "wiki", page: "Roadmap" });
    expect(page.links.filter((link) => link.blockId === drawing.id).map((link) => link.item).sort()).toEqual(["r2", "t1"]);
    expect(itemLinks(diagram, box.id, host.id, NOTE.path).length).toBe(1);
  });

  test("a page lists its boards, plans, diagrams and drawings", () => {
    const { note, host } = fixture();
    const page = indexNote(note, NOTE).pages.find((p) => p.pageId === host.id)!;
    expect(page.features.map((feature) => [feature.kind, feature.title, feature.items])).toEqual([
      ["board", "Sprint", 2],
      ["project", expect.any(String), expect.any(Number)],
      ["diagram", "Architecture", 3],
      ["canvas", "Drawing", 2],
    ]);
  });
});

describe("@mentions typed in plain fields", () => {
  test("mentionPrefixes: the titles the words may name, longest first", () => {
    expect(mentionPrefixes("Design doc by Friday")).toEqual(["Design doc by Friday", "Design doc by", "Design doc", "Design"]);
    expect(mentionPrefixes("Roadmap.")).toEqual(["Roadmap.", "Roadmap"]);
    expect(mentionPrefixes("Q3: plan")).toEqual(["Q3: plan", "Q3:", "Q3"]);
  });

  test("a card title's and a task name's @Title is a mention of that page; '@ noon' and an e-mail are not", () => {
    const { note, host, card, quiet, task, design, roadmap } = fixture();
    const entry = indexNote(note, NOTE);
    const page = entry.pages.find((p) => p.pageId === host.id)!;
    const fromCard = page.mentions.find((link) => link.item === card.id)!;
    expect(fromCard.to).toEqual({ kind: "mention", text: "Design doc by Friday" });
    expect(page.mentions.some((link) => link.item === quiet.id)).toBe(false);
    const ws = buildWorkspace([entry]);
    expect(ws.resolve(entry, fromCard.to)?.page.pageId).toBe(design.id);
    const fromTask = page.mentions.find((link) => link.item === task.id)!;
    expect(ws.resolve(entry, fromTask.to)?.page.pageId).toBe(roadmap.id);
    // The graph's edges see them (a link from the drawing to the same page wins over the mention).
    expect(ws.edges).toContainEqual(expect.objectContaining({ from: pageNodeId(NOTE, host.id), to: pageNodeId(NOTE, design.id) }));
  });

  test("the longest title wins, and a page of another note is found when this note has none", () => {
    const short = newPage("Design");
    const long = newPage("Design doc");
    const a = doc("A", [(() => {
      const page = newPage("Host");
      const board = boardBlock("B");
      addCard(board, board.columns[0]!.id, "See @Design doc now");
      addCard(board, board.columns[0]!.id, "Ask @Elsewhere");
      page.blocks = [board];
      return page;
    })(), short]);
    const b = doc("B", [long, newPage("Elsewhere")]);
    const ws = buildWorkspace([indexNote(a, NOTE), indexNote(b, OTHER_NOTE)]);
    const host = ws.entries.find((entry) => entry.title === "A")!;
    const [first, second] = host.pages[0]!.mentions;
    expect(ws.resolve(host, first!.to)?.page.title).toBe("Design doc");
    expect(ws.resolve(host, second!.to)?.entry.title).toBe("B");
  });

  test("an @word that names no page is not a link gone missing", () => {
    const page = newPage("Host");
    const board = boardBlock("B");
    addCard(board, board.columns[0]!.id, "Call @john");
    page.blocks = [board];
    const entry = indexNote(doc("A", [page]), NOTE);
    expect(entry.pages[0]!.mentions.length).toBe(1);
    expect(buildWorkspace([entry]).unresolved).toBe(0);
    expect(workspaceStats([entry], { refs: [] }).counts.unresolved).toBe(0);
  });

  test("occurrences of a page mentioned in a card highlight the title as typed, and name the card", () => {
    const { note, card, design } = fixture();
    const entry = indexNote(note, NOTE);
    const found = occurrences(entry, design.id).filter((hit) => hit.item === card.id);
    expect(found).toEqual([expect.objectContaining({ kind: "mention", text: "@Design doc", item: card.id })]);
    // With the workspace too.
    const ws = buildWorkspace([entry]);
    const viaWs = occurrences(entry, { note: NOTE, pageId: design.id }, { workspace: ws }).filter((hit) => hit.item === card.id);
    expect(viaWs[0]?.text).toBe("@Design doc");
  });

  test("a mention made with the picker in a rich description is not counted twice", () => {
    const target = newPage("Other");
    const page = newPage("Host");
    const board = boardBlock("B");
    const card = addCard(board, board.columns[0]!.id, "Plain");
    card.description = `<p>See <a href="#${target.id}" class="mention">@Other</a></p>`;
    page.blocks = [board];
    const entry = indexNote(doc("A", [page, target]), NOTE);
    expect(entry.pages[0]!.mentions.length).toBe(1);
  });
});

describe("boards, plans and diagrams as graph nodes", () => {
  test("workspaceGraph({ blocks }) adds a node per block, tied to its page and linked to what its items link to", () => {
    const { note, host, board, diagram, design, roadmap } = fixture();
    const entries = [indexNote(note, NOTE)];
    const plain = workspaceGraph(entries, { refs: [] });
    expect(plain.nodes.some((node) => node.kind === "block")).toBe(false);
    const graph = workspaceGraph(entries, { refs: [], blocks: true, tags: false });
    const boardId = blockNodeId(NOTE, host.id, board.id);
    const boardNode = graph.nodes.find((node) => node.id === boardId)!;
    expect(boardNode).toMatchObject({ kind: "block", title: "Sprint", feature: { kind: "board", items: 2 }, parent: pageNodeId(NOTE, host.id) });
    expect(boardNode.ref).toEqual({ kind: "block", note: NOTE, pageId: host.id, blockId: board.id });
    expect(graph.edges).toContainEqual({ from: pageNodeId(NOTE, host.id), to: boardId, kind: "item" });
    expect(graph.edges).toContainEqual({ from: boardId, to: pageNodeId(NOTE, design.id), kind: "mention" });
    const diagramId = blockNodeId(NOTE, host.id, diagram.id);
    expect(graph.edges).toContainEqual({ from: diagramId, to: pageNodeId(NOTE, roadmap.id), kind: "link" });
    expect(graph.tagCount).toBe(0);
    expect(graph.pageCount).toBe(3);
  });

  test("indexedGraphData draws block nodes only when asked, in the Links layout", () => {
    const { note } = fixture();
    const graph = workspaceGraph([indexNote(note, NOTE)], { refs: [], blocks: true });
    const base = { mode: "links" as const, links: true, mentions: true, tree: true, tags: false, orphans: "show" as const, filter: "", hidden: new Set<string>(), centre: null, depth: 1, nodeSize: 1, previous: new Map() };
    expect(indexedGraphData(graph, base).nodes.some((node) => node.kind === "block")).toBe(false);
    const on = indexedGraphData(graph, { ...base, blocks: true });
    const blocks = on.nodes.filter((node) => node.kind === "block");
    expect(blocks.length).toBe(4);
    expect(on.pageCount).toBe(3);
    expect(on.edges.some((edge) => edge.kind === "item")).toBe(true);
    expect(indexedGraphData(graph, { ...base, blocks: true, mode: "tags" }).nodes.some((node) => node.kind === "block")).toBe(false);
  });

  test("addBlockNodes maps page ids for the note scope and skips hidden blocks and missing pages", () => {
    const { note, host, board } = fixture();
    const graph = workspaceGraph([indexNote(note, NOTE)], { refs: [], blocks: true });
    const pageOf = new Map(graph.nodes.filter((node) => node.kind === "page").map((node) => [node.id, node.ref.kind === "page" ? node.ref.pageId : ""]));
    const all = new Map<string, SimNode>();
    for (const page of note.pages) {
      all.set(page.id, { id: page.id, title: page.title, level: 0, degree: 0, index: 0, kind: "page", x: 0, y: 0, baseR: 4, r: 4, color: "#123456", baseColor: "#123456", project: "", subject: null, orphan: false, order: 0, pages: [], tagName: "", branch: false });
    }
    const edges: { from: string; to: string; kind: "link" | "mention" | "item" | "tree" | "tag" | "tagtree" | "also" }[] = [];
    const hidden = new Set([blockNodeId(NOTE, host.id, board.id)]);
    const added = addBlockNodes(all, edges, graph, { idOf: (id) => pageOf.get(id) ?? id, links: true, mentions: false, hidden, nodeSize: 1, colorOf: (page) => page.color });
    expect(added).toBe(3);
    expect(all.get(blockNodeId(NOTE, host.id, board.id))).toBeUndefined();
    expect(edges.every((edge) => edge.kind !== "mention")).toBe(true);
    expect(edges.filter((edge) => edge.kind === "item").every((edge) => edge.from === host.id)).toBe(true);
    expect([...all.values()].filter((node) => node.kind === "block").every((node) => node.color === "#123456")).toBe(true);
  });
});

describe("Replace across notes edits review comments too", () => {
  test("a thread's remark and a base card's comment are planned, applied and undone like any field", async () => {
    const { planDocReplace, noteEditOf, allMatchIds, applyChanges } = await import("./replaceplan");
    const page = newPage("Host");
    const text = paragraph("Some words about the service.");
    page.blocks = [text];
    page.threads = [{ id: "t1", anchor: { blockId: text.id, field: 0, start: 0, end: 4, quote: "Some" }, comments: [{ id: "c1", author: "Ann", at: "2026-01-01T00:00:00Z", text: "Rename the service, see [[service]]" }] }];
    page.comments = [{ id: "k1", text: "Ask the service team", at: "2026-01-01T00:00:00Z" }];
    const note = doc("A", [page]);
    const spec = { query: "service", options: { caseSensitive: false, wholeWord: false, regex: false }, replacement: "API" };
    const fields = planDocReplace(note, spec);
    if ("error" in fields) throw new Error(fields.error);
    const comments = fields.filter((field) => field.label === "Comment");
    expect(comments.map((field) => field.loc.path)).toEqual([
      ["threads", 0, "comments", 0, "text"],
      ["comments", 0, "text"],
    ]);
    // The target of a [[link]] in a remark is left alone.
    expect(comments[0]!.matches.length).toBe(1);
    const planned = { note: NOTE, path: NOTE.path, format: "doc" as const, title: "A", open: true, fields, count: fields.reduce((sum, field) => sum + field.matches.length, 0) };
    const edit = noteEditOf(planned, allMatchIds(planned), spec)!;
    expect(applyChanges(note, edit.changes).ok).toBe(true);
    expect(note.pages[0]!.threads![0]!.comments[0]!.text).toBe("Rename the API, see [[service]]");
    expect(note.pages[0]!.comments![0]!.text).toBe("Ask the API team");
    expect(applyChanges(note, edit.changes, true).ok).toBe(true);
    expect(note.pages[0]!.comments![0]!.text).toBe("Ask the service team");
  });
});

describe("the in-note backlinks of a page", () => {
  test("cards, tasks, shapes and drawing elements that link or @mention it, each with its label and feature", () => {
    const { note, host, design, roadmap, card, task, box, caption } = fixture();
    const toDesign = itemBacklinks(note, NOTE, design.id);
    expect(toDesign.map((entry) => [entry.feature, entry.item, entry.label, entry.kind])).toEqual([
      ["Board", card.id, "Review @Design doc by Friday", "mention"],
      ["Diagram", caption.id, "Notes for @Design doc", "mention"],
      ["Drawing", "t1", "See [[Design doc]]", "link"],
    ]);
    expect(toDesign.every((entry) => entry.pageId === host.id)).toBe(true);
    const toRoadmap = itemBacklinks(note, NOTE, roadmap.id);
    expect(toRoadmap.map((entry) => entry.item)).toEqual([task.id, box.id, "r2"]);
    // The page that holds the items has no item linking to it.
    expect(itemBacklinks(note, NOTE, host.id)).toEqual([]);
  });
});
