/**
 * The integration pass (docs/PLATFORM.md, "Integration matrix"): cards,
 * tasks and comments as content of the platform — refs to items, the
 * index seeing links written inside them, search seeing comments.
 */
import { describe, expect, test } from "bun:test";
import { blockItems, findItem, itemNoun, withoutItems } from "./blockitems";
import { defaultPrint, newPage, paragraph, projectBlock } from "./document";
import { describeRefs, isItemRef, parseRef, refKey, refLabel, refToString, sameRef, type ItemRef } from "./itemref";
import { addCard, boardBlock } from "./kanban";
import { starterProject } from "./project";
import { docUnits, query, buildIndex, DEFAULT_OPTIONS } from "./search";
import { DOC_VERSION, type DocPage, type NoterDoc } from "./types";
import { buildWorkspace, indexNote, itemLinks, occurrences, workspaceGraph } from "./workspaceindex";
import { pageFacts } from "./workspacequery";

const NOTE = { path: "/v/a.noter.html", noteId: "" };

function doc(title: string, pages: DocPage[]): NoterDoc {
  return { version: DOC_VERSION, title, print: defaultPrint(), pages };
}

/** A note with a board (cards linking out), a plan (tasks linking out), review comments, and two target pages. */
function fixture() {
  const target = newPage("Target");
  const other = newPage("Other");
  const host = newPage("Host");
  const board = boardBlock("Sprint");
  const linking = addCard(board, board.columns[0]!.id, "Write [[Target]]");
  linking.description = `<p>See <a href="#${other.id}" class="mention">@Other</a> too</p>`;
  const quiet = addCard(board, board.columns[0]!.id, "Nothing to see");
  const plan = projectBlock(starterProject("2026-01-05"));
  const task = plan.project.tasks[0]!;
  task.name = "Ship it";
  task.notes = "Spec in [[Other]]";
  const text = paragraph("The words people review.");
  host.blocks = [text, board, plan];
  host.threads = [
    {
      id: "t1",
      anchor: { blockId: text.id, field: 0, start: 4, end: 9, quote: "words" },
      comments: [{ id: "c1", author: "Ann", at: "2026-01-01T00:00:00Z", text: "Explain this, cf. [[Target]] zebra" }],
    },
    {
      id: "t2",
      anchor: { blockId: text.id, field: 0, start: 0, end: 3, quote: "The" },
      comments: [{ id: "c2", author: "Bo", at: "2026-01-01T00:00:00Z", text: "Done" }],
      resolved: { by: "Bo", at: "2026-01-02T00:00:00Z" },
    },
  ];
  const note = doc("A", [host, target, other]);
  return { note, host, target, other, board, linking, quiet, plan, task, text };
}

describe("ItemRef: a card or task inside a block", () => {
  const card: ItemRef = { kind: "block", note: NOTE, pageId: "pg1", blockId: "kb1", item: "kd1" };

  test("round-trips through refToString, with and without a range", () => {
    expect(parseRef(refToString(card))).toEqual(card);
    const ranged: ItemRef = { ...card, range: { field: "0", start: 1, end: 4 } } as ItemRef;
    expect(parseRef(refToString(ranged))).toEqual(ranged);
    const plain: ItemRef = { kind: "block", note: NOTE, pageId: "pg1", blockId: "kb1" };
    expect(parseRef(refToString(plain))).toEqual(plain);
  });

  test("two cards of one board are two things; the board is a third", () => {
    const second: ItemRef = { ...card, item: "kd2" } as ItemRef;
    const board: ItemRef = { kind: "block", note: NOTE, pageId: "pg1", blockId: "kb1" };
    expect(sameRef(card, second)).toBe(false);
    expect(sameRef(card, board)).toBe(false);
    expect(sameRef(card, { ...card } as ItemRef)).toBe(true);
    expect(new Set([refKey(card), refKey(second), refKey(board)]).size).toBe(3);
  });

  test("is counted and labelled as an item", () => {
    expect(isItemRef(card)).toBe(true);
    expect(isItemRef({ kind: "block", note: NOTE, pageId: "pg1", blockId: "kb1" })).toBe(false);
    expect(describeRefs([card, card])).toBe("2 items");
    expect(refLabel(card)).toBe("Item");
  });

  test("an empty item part does not parse", () => {
    expect(parseRef(refToString(card).replace(/kd1$/, ""))).toBeNull();
  });
});

describe("blockItems", () => {
  test("a board's cards and a plan's tasks, by id and label", () => {
    const { board, plan, linking, task } = fixture();
    expect(itemNoun(board)).toBe("card");
    expect(itemNoun(plan)).toBe("task");
    expect(itemNoun(paragraph("x"))).toBeNull();
    expect(blockItems(board).map((item) => item.label)).toEqual(["Write [[Target]]", "Nothing to see"]);
    expect(findItem(board, linking.id)?.noun).toBe("card");
    expect(findItem(plan, task.id)?.label).toBe("Ship it");
    expect(blockItems(paragraph("x"))).toEqual([]);
  });

  test("withoutItems keeps the block's own parts", () => {
    const { board, plan } = fixture();
    const bare = withoutItems(board);
    expect(bare.kind === "board" && bare.cards.length).toBe(0);
    expect(bare.kind === "board" && bare.title).toBe("Sprint");
    expect(board.cards.length).toBe(2);
    const barePlan = withoutItems(plan);
    expect(barePlan.kind === "project" && barePlan.project.tasks.length).toBe(0);
  });
});

describe("the index sees links written in cards, tasks and comments", () => {
  test("a card's [[link]] and @mention, and a task's [[link]], are links of the page, filed under the item", () => {
    const { note, host, target, other, linking, task } = fixture();
    const entry = indexNote(note, NOTE).pages.find((page) => page.pageId === host.id)!;
    const cardLinks = entry.links.filter((link) => link.item === linking.id);
    expect(cardLinks.map((link) => link.to)).toEqual([{ kind: "wiki", page: "Target" }]);
    expect(entry.mentions.filter((link) => link.item === linking.id).map((link) => link.to)).toEqual([{ kind: "page", pageId: other.id }]);
    expect(entry.links.filter((link) => link.item === task.id).map((link) => link.to)).toEqual([{ kind: "wiki", page: "Other" }]);

    // Resolved in the workspace: the host page now links to both pages.
    const ws = buildWorkspace([indexNote(note, NOTE)]);
    const graph = workspaceGraph(ws, { refs: [{ kind: "page", note: NOTE, pageId: host.id }], mode: "links", depth: 1 });
    const ids = new Set(graph.nodes.map((node) => node.title));
    expect(ids.has(target.title)).toBe(true);
    expect(ids.has(other.title)).toBe(true);
  });

  test("a [[link]] in a review comment counts, on the block the thread is on, and not under an item", () => {
    const { note, host, text } = fixture();
    const entry = indexNote(note, NOTE).pages.find((page) => page.pageId === host.id)!;
    const fromComment = entry.links.filter((link) => link.blockId === text.id);
    expect(fromComment.map((link) => link.to)).toEqual([{ kind: "wiki", page: "Target" }]);
    expect(fromComment[0]!.item).toBeUndefined();
  });

  test("threads are counted open and resolved; comments are not the page's words", () => {
    const { note, host } = fixture();
    const entry = indexNote(note, NOTE).pages.find((page) => page.pageId === host.id)!;
    expect(entry.threads).toEqual({ open: 1, resolved: 1 });
    const bare = structuredClone(note);
    bare.pages[0]!.threads = [];
    const words = indexNote(bare, NOTE).pages[0]!.words;
    expect(entry.words).toBe(words);
    const facts = pageFacts(buildWorkspace([indexNote(note, NOTE)]), []);
    expect(facts.find((fact) => fact.title === "Host")!.threads).toEqual({ open: 1, resolved: 1 });
  });

  test("itemLinks: the links of one card, none for a card without", () => {
    const { board, host, linking, quiet, plan, task } = fixture();
    expect(itemLinks(board, linking.id, host.id, NOTE.path).map((link) => link.text)).toEqual(["[[Target]]", "@Other"]);
    expect(itemLinks(board, quiet.id, host.id, NOTE.path)).toEqual([]);
    expect(itemLinks(plan, task.id, host.id, NOTE.path).map((link) => link.text)).toEqual(["[[Other]]"]);
    expect(itemLinks(board, "nope", host.id, NOTE.path)).toEqual([]);
  });
});

describe("backlinks from cards and tasks", () => {
  test("an occurrence of a link written in a card names the card, so Reveal goes to it", () => {
    const { note, target, linking } = fixture();
    const entry = indexNote(note, NOTE);
    const ws = buildWorkspace([entry]);
    const found = occurrences(entry, { note: NOTE, pageId: target.id }, { workspace: ws });
    expect(found.map((occurrence) => occurrence.item ?? null)).toContain(linking.id);
    // The comment's [[Target]] is there too, on its block and not under an item.
    expect(found.some((occurrence) => !occurrence.item)).toBe(true);
  });
});

describe("search sees comments and card descriptions", () => {
  test("docUnits: a remark is a comment unit on its thread's block; a card's description is searchable", () => {
    const { note, text } = fixture();
    const units = docUnits(note);
    const comments = units.filter((unit) => unit.kind === "comment");
    expect(comments.map((unit) => unit.text)).toEqual(["Explain this, cf. [[Target]] zebra", "Done"]);
    expect(comments[0]!.blockId).toBe(text.id);
    expect(units.some((unit) => unit.kind === "board" && unit.text.includes("See @Other too"))).toBe(true);
  });

  test("a query finds the comment", () => {
    const { note } = fixture();
    const found = query(buildIndex(docUnits(note)), "zebra", DEFAULT_OPTIONS);
    expect(found.hits.map((hit) => hit.unit.kind)).toEqual(["comment"]);
  });

  test("a page's card comments (a base board's) are units on the page", () => {
    const page = newPage("Card page");
    page.comments = [{ id: "c", text: "Ping the team", at: "2026-01-01T00:00:00Z" }];
    const units = docUnits(doc("B", [page]));
    expect(units.find((unit) => unit.kind === "comment")).toEqual({ pageId: page.id, blockId: null, kind: "comment", text: "Ping the team" });
  });
});
