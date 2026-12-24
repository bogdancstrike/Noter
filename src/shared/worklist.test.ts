import { describe, expect, test } from "bun:test";
import { emptyDoc, list, newPage, paragraph } from "./document";
import { addCard, boardBlock } from "./kanban";
import { markdownToDoc } from "./markdown";
import type { NoterDoc } from "./types";
import { changeWork } from "./workchange";
import { groupsOf, markMarkdownTask, stagesOf, workKey, workOf, workSummary, workText, type WorkItem } from "./worklist";

const setWorkDone = (doc: NoterDoc, item: WorkItem, done: boolean) => changeWork(doc, item, { status: done ? "done" : "todo" });

const TODAY = "2026-12-22";
const key = (path: string) => ({ path, noteId: "" });

/** A note with a board (three dated cards, one of them done, and one undated) and to-dos on two pages. */
function plan(): NoterDoc {
  const doc = emptyDoc("Plan");
  const board = boardBlock("Launch", ["To do", "Doing", "Done"]);
  const [todo, doing, done] = [board.columns[0]!, board.columns[1]!, board.columns[2]!];
  addCard(board, todo.id, "Later").deadline = "2027-01-10";
  addCard(board, doing.id, "Late").deadline = "2026-12-01";
  addCard(board, done.id, "Shipped").deadline = "2026-11-01";
  addCard(board, todo.id, "No date");
  const work = list("todo", ["report &amp; slides", "<b>call</b> Ada"]);
  work.items[1]!.done = true;
  doc.pages = [newPage("Board", [board]), newPage("Work", [paragraph("x"), work, list("bullet", ["not a task"])])];
  return doc;
}

describe("the tasks of a note", () => {
  test("its to-dos and its dated cards, a card in the last column done; an undated card is not one", () => {
    expect(workOf(plan(), key("/p")).map((item) => [item.kind, item.page, item.text, item.done, item.deadline])).toEqual([
      ["card", "Board", "Later", false, "2027-01-10"],
      ["card", "Board", "Late", false, "2026-12-01"],
      ["card", "Board", "Shipped", true, "2026-11-01"],
      ["todo", "Work", "report & slides", false, null],
      ["todo", "Work", "call Ada", true, null],
    ]);
  });

  test("the dated come first, soonest first, so the overdue lead; then to-dos by note and page", () => {
    const groups = groupsOf([...workOf(plan(), key("/p")), ...workOf(markdownToDoc("- [ ] milk\n", "Shop"), key("/s.md"))], "open", TODAY, { noteNames: true });
    expect(groups.map((group) => [group.kind, group.title, group.items.map((item) => item.text)])).toEqual([
      ["due", "Due", ["Late", "Later"]],
      ["page", "Plan \u203a Work", ["report & slides"]],
      ["page", "Shop", ["milk"]],
    ]);
    expect(groups[0]!.items.map((item) => item.overdue)).toEqual([true, false]);
  });

  test("a deadline is overdue the day after it, and a finished card never is", () => {
    const all = groupsOf(workOf(plan(), key("/p")), "all", "2026-12-01")[0]!.items;
    expect(all.map((item) => [item.text, item.overdue])).toEqual([["Shipped", false], ["Late", false], ["Later", false]]);
  });

  test("done, all, and what is kept in sight whatever the filter", () => {
    const items = workOf(plan(), key("/p"));
    const texts = (groups: ReturnType<typeof groupsOf>) => groups.flatMap((group) => group.items.map((item) => item.text));
    expect(texts(groupsOf(items, "done", TODAY))).toEqual(["Shipped", "call Ada"]);
    expect(texts(groupsOf(items, "all", TODAY))).toHaveLength(5);
    expect(texts(groupsOf(items, "open", TODAY, { keep: new Set([workKey(items[4]!)]) }))).toContain("call Ada");
  });

  test("in words", () => {
    const items = workOf(plan(), key("/p"));
    expect(workSummary(items, TODAY)).toBe("3 open, 1 overdue, 2 done");
    expect(workSummary([], TODAY)).toBe("No tasks");
    expect(workText(groupsOf(items, "open", TODAY))).toBe("Due\n[ ] Late (2026-12-01)\n[ ] Later (2027-01-10)\n\nWork\n[ ] report & slides");
  });
});

describe("marking one", () => {
  test("a to-do is ticked, a card goes to the last column and back to the first", () => {
    const doc = plan();
    const [later, , , report] = workOf(doc, key("/p"));
    expect(setWorkDone(doc, report!, true)).toBe(true);
    expect(setWorkDone(doc, later!, true)).toBe(true);
    const now = workOf(doc, key("/p"));
    expect(now.find((item) => item.text === "Later")).toMatchObject({ done: true, column: "Done" });
    expect(now.find((item) => item.text === "report & slides")!.done).toBe(true);
    setWorkDone(doc, later!, false);
    expect(workOf(doc, key("/p")).find((item) => item.text === "Later")!.column).toBe("To do");
  });

  test("one that is gone, or of a board with one column, is not", () => {
    const doc = plan();
    const [later] = workOf(doc, key("/p"));
    expect(setWorkDone(emptyDoc(), later!, true)).toBe(false);
    const board = doc.pages[0]!.blocks[0]!;
    if (board.kind === "board") board.columns = [board.columns[0]!];
    expect(setWorkDone(doc, later!, true)).toBe(false);
    expect(workOf(doc, key("/p"))[0]!.fixed).toBe(true);
  });

  test("in a Markdown file one character changes, and never a line that only looks like a task", () => {
    const source = "---\ntags: x\n---\n# Shop\n\n```\n- [ ] in code\n```\n\n- [ ] milk\r\n  * [x] oat\n\n1. [ ] bread\n";
    expect(markMarkdownTask(source, 0, true)).toBe(source.replace("[ ] milk", "[x] milk"));
    expect(markMarkdownTask(source, 1, false)).toBe(source.replace("[x] oat", "[ ] oat"));
    expect(markMarkdownTask(source, 2, true)).toBe(source.replace("[ ] bread", "[x] bread"));
    expect(markMarkdownTask(source, 0, false)).toBe(source);
    expect(markMarkdownTask(source, 9, true)).toBeNull();
  });

  test("two tasks of the same words: the one asked for", () => {
    expect(markMarkdownTask("- [ ] call\n- [ ] call\n", 1, true)).toBe("- [ ] call\n- [x] call\n");
  });

  test("the last of 2,000 tasks under 1,000 sample ones in a code block, without reading the file for each", () => {
    const sample = `\`\`\`\n${"- [ ] sample\n".repeat(1000)}\`\`\`\n\n`;
    const source = `${sample}- [ ] #tag first\n${"- [ ] task\n".repeat(1998)}- [ ]\n`;
    const started = performance.now();
    expect(markMarkdownTask(source, 1999, true)).toBe(`${source.slice(0, -3)}x]\n`);
    expect(markMarkdownTask(source, 0, true)).toBe(source.replace("[ ] #tag", "[x] #tag"));
    expect(performance.now() - started).toBeLessThan(1000);
  });

  test("a line that looks like a task and is none is not counted, wherever it is", () => {
    const source = "- plain\n- [ ] a\n\n<p>\n- [ ] html\n</p>\n\n- [ ] b\n";
    expect(markMarkdownTask(source, 2, true)).toBe(source.replace("[ ] b", "[x] b"));
    expect(markMarkdownTask(source, 0, true)).toBeNull();
    // As many such lines as to-dos, and still not the same ones.
    expect(markMarkdownTask("```\n- [ ] x\n```\n- plain\n- [ ] a\n", 1, true)).toBe("```\n- [ ] x\n```\n- plain\n- [x] a\n");
  });

  test("a plain item in a list of tasks has no box to change", () => {
    expect(markMarkdownTask("- [ ] a\n- plain\n", 1, true)).toBeNull();
  });
});

describe("the board's stages", () => {
  test("a card's column by its place; the dated first in each stage", () => {
    const items = workOf(plan(), key("/p"), "Plan", true);
    expect(items.map((item) => [item.text, item.status, item.stages.length])).toEqual([["Later", "todo", 3], ["No date", "todo", 3], ["Late", "doing", 3], ["Shipped", "done", 3], ["report & slides", "todo", 3], ["call Ada", "done", 3]]);
    const stages = stagesOf(items, TODAY);
    expect(stages.todo.map((item) => item.text)).toEqual(["Later", "No date", "report & slides"]);
    expect(stages.doing.map((item) => [item.text, item.overdue])).toEqual([["Late", true]]);
  });

  test("a to-do on a page has two stages, and says when its words are more than plain", () => {
    const [, , , report, call] = workOf(plan(), key("/p"));
    expect([report!.stages, report!.rich, call!.rich]).toEqual([["todo", "done"], undefined, true]);
  });
});
