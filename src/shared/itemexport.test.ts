/**
 * Exporting one card or task (itemexport.ts): the item as a page, its
 * linked pages under it, and the Markdown it makes.
 */
import { describe, expect, test } from "bun:test";
import { projectBlock } from "../plugins/planner/planblock";
import { defaultPrint, newPage, paragraph } from "./document";import { itemExportDoc, itemPage } from "./itemexport";
import { addCard, addComment, boardBlock, newSubtask } from "./kanban";
import { noteToMarkdown } from "./markdown";
import { starterProject } from "../plugins/planner/project";
import { DOC_VERSION, type ListBlock } from "./types";

const source = { version: DOC_VERSION, print: defaultPrint() };

describe("itemPage", () => {
  test("a card: facts, description, checklist (nested, ticked), attachments and comments", () => {
    const board = boardBlock("Sprint");
    const card = addCard(board, board.columns[0]!.id, "Review <the> spec");
    card.deadline = "2026-03-01";
    card.labels = ["urgent"];
    card.description = "<p>See [[Design]].</p>";
    card.subtasks = [newSubtask("Read", true, [newSubtask("Part 2")]), newSubtask("Write")];
    card.attachments = [{ id: "a1", name: "diagram.png", src: "data:", mime: "image/png" }];
    addComment(card.comments, "Looks fine", "2026-02-01T10:00:00Z", "Ann");
    const page = itemPage(board, card.id)!;
    expect(page.title).toBe("Review <the> spec");
    const md = noteToMarkdown({ ...source, title: "x", pages: [page] }).markdown;
    expect(md).toContain("Board:");
    expect(md).toMatch(/Column:\*\* to do/i);
    expect(md).toContain("2026-03-01");
    expect(md).toContain("urgent");
    expect(md).toContain("1 of 3 done");
    expect(md).toContain("See [[Design]].");
    expect(md).toMatch(/- \[x\] Read/);
    expect(md).toMatch(/\s+- \[ \] Part 2/);
    expect(md).toContain("diagram.png");
    expect(md).toContain("Looks fine");
    const todo = page.blocks.find((block) => block.kind === "list") as ListBlock;
    expect(todo.items.map((item) => [item.indent, item.done])).toEqual([[0, true], [1, false], [0, false]]);
  });

  test("a task: plan, dates, duration, progress, people, notes", () => {
    const plan = projectBlock(starterProject("2026-01-05"), "");
    const task = plan.project.tasks.find((entry) => !entry.milestone)!;
    task.notes = "First line\nsecond\n\nNew paragraph";
    task.percent = 40;
    const page = itemPage(plan, task.id)!;
    expect(page.title).toBe(task.name);
    const text = page.blocks.map((block) => ("html" in block ? block.html : "")).join("\n");
    expect(text).toContain(task.start);
    expect(text).toContain("40%");
    expect(text).toContain("First line<br>second");
    expect(page.blocks.filter((block) => block.kind === "paragraph").length).toBe(3);
  });

  test("anything else, or an item that is gone: null", () => {
    const board = boardBlock("Sprint");
    expect(itemPage(board, "nope")).toBeNull();
    expect(itemPage(paragraph("x"), "x")).toBeNull();
  });
});

describe("itemExportDoc", () => {
  test("the item first, each linked page (with what is inside it) one level under it, once", () => {
    const board = boardBlock("Sprint");
    const card = addCard(board, board.columns[0]!.id, "Card");
    const page = itemPage(board, card.id)!;
    const design = newPage("Design");
    const inner = newPage("Inner", undefined, "content", 1);
    const other = { ...newPage("Other"), level: 2 };
    const doc = itemExportDoc(source, page, [[design, inner], [other], [design]]);
    expect(doc.title).toBe("Card");
    expect(doc.pages.map((entry) => `${entry.level}:${entry.title}`)).toEqual(["0:Card", "1:Design", "2:Inner", "1:Other"]);
  });

  test("no links: the item alone", () => {
    const board = boardBlock("Sprint");
    const card = addCard(board, board.columns[0]!.id, "Alone");
    card.title = "";
    const doc = itemExportDoc(source, itemPage(board, card.id)!, []);
    expect(doc.pages.map((entry) => entry.title)).toEqual(["Untitled card"]);
  });
});
