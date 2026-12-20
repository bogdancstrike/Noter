/**
 * Link-safe rename and plain @mentions (renameplan.ts): an `@Title`
 * typed in a card title, a task name, a shape label or a drawing's text
 * is a link to the page (workspaceindex.ts), so renaming the page
 * rewrites it, with the same count and undo as every other link.
 */
import { describe, expect, test } from "bun:test";
import { projectBlock } from "../plugins/planner/planblock";
import { defaultPrint, diagramBlock, newPage, paragraph } from "./document";import { makeNode } from "./diagram";
import { addCard, boardBlock } from "./kanban";
import { starterProject } from "../plugins/planner/project";
import { planPageRename, renameCounts, type RenameSource } from "./renameplan";
import { applyChanges } from "./replaceplan";
import { DOC_VERSION, type BoardBlock, type DiagramBlock, type DocPage, type NoterDoc, type ProjectBlock } from "./types";

const A = { path: "/v/a.noter.html", noteId: "s1" };
const B = { path: "/v/b.noter.html", noteId: "" };

function doc(title: string, pages: DocPage[]): NoterDoc {
  return { version: DOC_VERSION, title, print: defaultPrint(), pages };
}

function fixture() {
  const design = newPage("Design");
  const longer = newPage("Design notes");
  const host = newPage("Host");
  const board = boardBlock("Sprint");
  const review = addCard(board, board.columns[0]!.id, "Review @Design by Friday");
  const notes = addCard(board, board.columns[0]!.id, "Read @Design notes first");
  const email = addCard(board, board.columns[0]!.id, "mail me@Design.com");
  const plan = projectBlock(starterProject("2026-01-05"), "");
  plan.project.tasks[0]!.name = "Ship (@design).";
  const diagram = diagramBlock({ canvas: { width: 800, height: 600, background: "#fff", grid: 10, showGrid: false, snap: false, autoFit: false }, elements: [makeNode({ label: "See @Design" })] }, "Map");
  host.blocks = [paragraph("Words about @Design stay words."), board, plan, diagram];
  const a: RenameSource & { doc: NoterDoc } = { note: A, path: A.path, title: "A", doc: doc("A", [design, longer, host]) };
  // Another note: a card naming A's page, and a note with its own page "Design".
  const otherBoard = boardBlock("Other");
  addCard(otherBoard, otherBoard.columns[0]!.id, "Ask about @Design");
  const b: RenameSource & { doc: NoterDoc } = { note: B, path: B.path, title: "B", doc: doc("B", [Object.assign(newPage("B home"), { blocks: [otherBoard] })]) };
  const shadowBoard = boardBlock("Shadow");
  addCard(shadowBoard, shadowBoard.columns[0]!.id, "Our own @Design");
  const c: RenameSource & { doc: NoterDoc } = { note: { path: "/v/c.noter.html", noteId: "" }, path: "/v/c.noter.html", title: "C", doc: doc("C", [newPage("Design"), Object.assign(newPage("C home"), { blocks: [shadowBoard] })]) };
  return { a, b, c, design, board, review, notes, email, plan, diagram };
}

describe("renaming a page rewrites plain @mentions of it in items", () => {
  test("card titles, task names and shape labels; not longer titles, e-mail addresses, paragraphs or a note's own page", () => {
    const { a, b, c, design } = fixture();
    const edits = planPageRename([a, b, c], { note: A, pageId: design.id }, "Design", "Architecture");
    const after = edits.flatMap((edit) => edit.changes.map((change) => change.after));
    expect(after.sort()).toEqual(["Ask about @Architecture", "Review @Architecture by Friday", "See @Architecture", "Ship (@Architecture)."]);
    expect(edits.map((edit) => edit.note.path).sort()).toEqual(["/v/a.noter.html", "/v/b.noter.html"]);
    expect(renameCounts(edits)).toEqual({ links: 4, notes: 2 });
  });

  test("the edits apply and undo like any other rename", () => {
    const { a, design, board, review, plan, diagram } = fixture();
    const [edit] = planPageRename([a], { note: A, pageId: design.id }, "Design", "Architecture");
    const live = structuredClone(a.doc);
    applyChanges(live, edit!.changes);
    const host = live.pages[2]!;
    const card = (host.blocks[1] as BoardBlock).cards.find((entry) => entry.id === review.id)!;
    expect(card.title).toBe("Review @Architecture by Friday");
    expect((host.blocks[2] as ProjectBlock).project.tasks[0]!.name).toBe("Ship (@Architecture).");
    expect(((host.blocks[3] as DiagramBlock).diagram.elements[0] as { label: string }).label).toBe("See @Architecture");
    applyChanges(live, edit!.changes, true);
    expect(live).toEqual(a.doc);
    expect(board.cards.length).toBe(3);
    expect(plan.project.tasks.length).toBeGreaterThan(0);
    expect(diagram.diagram.elements.length).toBe(1);
  });
});
