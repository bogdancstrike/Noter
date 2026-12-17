/**
 * Exporting one card or task (docs/PLATFORM.md, "Export"): the item
 * becomes a page of its own — its title, a line of facts, its words, its
 * checklist and remarks — and the pages it links to follow it as its
 * sub-pages. The result is an ordinary document, so it goes through the
 * same Export dialog (Markdown first) as any branch of pages.
 *
 * DOM-free and pure: the view gathers the linked pages (from open notes
 * or from disk) and hands them in.
 */
import { heading, list, listItem, newPage, paragraph, quote } from "./document";
import { escapeHtml } from "./richtext";
import type { Block, DocPage, KanbanCard, ListBlock, NoterDoc, ProjectTask, Subtask } from "./types";

/** "Done", "3 of 5 done": a checklist's tally. */
function tally(subtasks: readonly Subtask[]): { done: number; all: number } {
  let done = 0;
  let all = 0;
  const walk = (items: readonly Subtask[]) => {
    for (const item of items) {
      all += 1;
      if (item.done) done += 1;
      walk(item.children);
    }
  };
  walk(subtasks);
  return { done, all };
}

/** A card's checklist as a to-do list, nested items indented. */
function checklist(subtasks: readonly Subtask[]): ListBlock {
  const block = list("todo", []);
  const walk = (items: readonly Subtask[], indent: number) => {
    for (const item of items) {
      block.items.push({ ...listItem(escapeHtml(item.title), indent), done: item.done });
      walk(item.children, indent + 1);
    }
  };
  walk(subtasks, 0);
  return block;
}

/** The facts line: "Board: Sprint · Column: To do · Due: 2026-03-01". */
function facts(parts: [string, string | null | undefined][]): Block | null {
  const shown = parts.filter((part): part is [string, string] => !!part[1]);
  return shown.length ? paragraph(shown.map(([name, value]) => `<b>${escapeHtml(name)}:</b> ${escapeHtml(value)}`).join(" · ")) : null;
}

function cardPage(board: Extract<Block, { kind: "board" }>, card: KanbanCard): DocPage {
  const column = board.columns.find((entry) => entry.id === card.column)?.title ?? "";
  const { done, all } = tally(card.subtasks);
  const blocks: Block[] = [];
  const line = facts([
    ["Board", board.title || "Board"],
    ["Column", column],
    ["Due", card.deadline],
    ["Labels", card.labels.join(", ")],
    ["Checklist", all ? `${done} of ${all} done` : null],
  ]);
  if (line) blocks.push(line);
  if (card.description.trim()) blocks.push(paragraph(card.description));
  if (card.subtasks.length) blocks.push(heading("Checklist", 3), checklist(card.subtasks));
  if (card.attachments.length) blocks.push(heading("Attachments", 3), list("bullet", card.attachments.map((entry) => escapeHtml(entry.name || "Attachment"))));
  if (card.comments.length) {
    blocks.push(heading("Comments", 3), ...card.comments.map((comment) => quote(escapeHtml(comment.text), [comment.author, comment.at.slice(0, 10)].filter(Boolean).join(", "))));
  }
  return newPage(card.title || "Untitled card", blocks.length ? blocks : [paragraph("")]);
}

function taskPage(plan: Extract<Block, { kind: "project" }>, task: ProjectTask): DocPage {
  const people = task.assignments
    .map((assignment) => plan.project.resources.find((resource) => resource.id === assignment.resourceId)?.name)
    .filter((name): name is string => !!name);
  const blocks: Block[] = [];
  const line = facts([
    ["Plan", plan.project.name || "Plan"],
    [task.milestone ? "Milestone" : "Start", task.start],
    ["Finish", task.milestone ? null : task.finish],
    ["Duration", task.milestone ? null : `${task.duration} day${task.duration === 1 ? "" : "s"}`],
    ["Done", `${task.percent}%`],
    ["Deadline", task.deadline],
    ["Assigned", people.join(", ")],
  ]);
  if (line) blocks.push(line);
  if (task.notes.trim()) blocks.push(...task.notes.split(/\n{2,}/).map((text) => paragraph(escapeHtml(text).replace(/\n/g, "<br>"))));
  return newPage(task.name || "Untitled task", blocks.length ? blocks : [paragraph("")]);
}

/** A card or a task as a page of its own; null for anything else (or an item that is gone). */
export function itemPage(block: Block, itemId: string): DocPage | null {
  if (block.kind === "board") {
    const card = block.cards.find((entry) => entry.id === itemId);
    return card ? cardPage(block, card) : null;
  }
  if (block.kind === "project") {
    const task = block.project.tasks.find((entry) => entry.id === itemId);
    return task ? taskPage(block, task) : null;
  }
  return null;
}

/**
 * The document to export: the item's page, then each linked page (with
 * the pages inside it) one level under it. `linked` are page runs as
 * `subtree` cuts them, first page at level 0. Pages met twice are kept once.
 */
export function itemExportDoc(source: Pick<NoterDoc, "version" | "print">, page: DocPage, linked: readonly DocPage[][]): NoterDoc {
  const seen = new Set<string>([page.id]);
  const pages: DocPage[] = [{ ...page, level: 0 }];
  for (const run of linked) {
    if (!run.length || seen.has(run[0]!.id)) continue;
    const base = run[0]!.level ?? 0;
    for (const entry of run) {
      if (seen.has(entry.id)) continue;
      seen.add(entry.id);
      pages.push({ ...entry, level: (entry.level ?? 0) - base + 1 });
    }
  }
  return { version: source.version, print: source.print, title: page.title, pages };
}
