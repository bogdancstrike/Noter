/**
 * The tasks of notes: every to-do, and every board card with a deadline.
 * One reading for an open note and for a saved one, and the one place
 * that says what marking a task done changes. DOM-free; "today" is given.
 */
import { list, listItem } from "./document";
import type { NoteKey } from "./itemref";
import { cardDone, isOverdue, moveCard } from "./kanban";
import { markdownToDoc } from "./markdown";
import { fromPlainText, isBlank, plainText } from "./richtext";
import type { Block, NoterDoc } from "./types";

export interface WorkItem {
  kind: "todo" | "card";
  note: NoteKey;
  noteTitle: string;
  pageId: string;
  page: string;
  blockId: string;
  itemId: string;
  text: string;
  done: boolean;
  /** `YYYY-MM-DD`; to-dos have none. */
  deadline: string | null;
  /** A card's column. */
  column?: string;
  /** A card of a board with one column, which has no "done" to go to. */
  fixed?: boolean;
  /** Its place among the note's to-dos: what names one in a Markdown file, whose ids are new at each reading. */
  nth: number;
}

export type WorkFilter = "open" | "done" | "all";

/** A note's tasks, in its own order. A card without a deadline is work on its board, not a task here. */
export function workOf(doc: NoterDoc, note: NoteKey, noteTitle = doc.title): WorkItem[] {
  const out: WorkItem[] = [];
  let nth = 0;
  for (const page of doc.pages) {
    const at = { note, noteTitle, pageId: page.id, page: page.title || "Untitled page" };
    for (const block of page.blocks) {
      if (block.kind === "list" && block.style === "todo") {
        for (const item of block.items) out.push({ ...at, kind: "todo", blockId: block.id, itemId: item.id, text: plainText(item.html).trim(), done: item.done, deadline: null, nth: nth++ });
      } else if (block.kind === "board") {
        for (const card of block.cards) {
          if (!card.deadline) continue;
          const column = block.columns.find((entry) => entry.id === card.column)?.title;
          out.push({ ...at, kind: "card", blockId: block.id, itemId: card.id, text: card.title.trim(), done: cardDone(block, card), deadline: card.deadline, ...(column ? { column } : {}), ...(block.columns.length < 2 ? { fixed: true } : {}), nth: -1 });
        }
      }
    }
  }
  return out;
}

/** The same task, wherever it was read. */
export const workKey = (item: WorkItem) => [item.note.path ?? item.note.noteId, item.blockId, item.itemId].join("\n");

export interface WorkGroup {
  /** "due": the dated ones of every note, soonest first. "page": one page's to-dos. */
  kind: "due" | "page";
  title: string;
  items: (WorkItem & { overdue: boolean })[];
}

/** Tasks as they are listed: what has a date first, by date (so the overdue lead), then the rest by note and page. `keep`: listed whatever the filter. */
export function groupsOf(items: WorkItem[], filter: WorkFilter, today: string, options: { noteNames?: boolean; keep?: ReadonlySet<string> } = {}): WorkGroup[] {
  const shown = items.filter((item) => filter === "all" || item.done === (filter === "done") || options.keep?.has(workKey(item))).map((item) => ({ ...item, overdue: !item.done && isOverdue(item.deadline, today) }));
  const due = shown.filter((item) => item.deadline).sort((a, b) => (a.deadline! < b.deadline! ? -1 : a.deadline! > b.deadline! ? 1 : 0));
  const pages = new Map<string, WorkGroup>();
  for (const item of shown) {
    if (item.deadline) continue;
    const key = `${item.note.path ?? item.note.noteId}\n${item.pageId}`;
    let group = pages.get(key);
    if (!group) {
      // A note of one page named after it says its name once.
      const title = options.noteNames && item.noteTitle !== item.page ? `${item.noteTitle} \u203a ${item.page}` : item.page;
      pages.set(key, (group = { kind: "page", title, items: [] }));
    }
    group.items.push(item);
  }
  return [...(due.length ? [{ kind: "due" as const, title: "Due", items: due }] : []), ...pages.values()];
}

/** Marks a task done in its note: a to-do is ticked, a card goes to the board's last column (and back to its first). False when it is no longer there. */
export function setWorkDone(doc: NoterDoc, item: WorkItem, done: boolean): boolean {
  let block: Block | undefined;
  for (const page of doc.pages) block ??= page.blocks.find((entry) => entry.id === item.blockId);
  if (block?.kind === "list") {
    const entry = block.items.find((one) => one.id === item.itemId);
    if (!entry) return false;
    entry.done = done;
    return true;
  }
  if (block?.kind === "board") {
    const card = block.cards.find((one) => one.id === item.itemId);
    if (!card || block.columns.length < 2) return false;
    if (cardDone(block, card) !== done) moveCard(block, card.id, (done ? block.columns.at(-1)! : block.columns[0]!).id);
    return true;
  }
  return false;
}

const TASK_LINE = /^([ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+\[)([ xX])(\](?:[ \t]|\r?$))/gm;

const todoStates = (source: string) => workOf(markdownToDoc(source, "x"), { path: null, noteId: "" }).map((item) => `${item.done}\n${item.text}`);

/**
 * A Markdown file's text with its `nth` to-do marked: one character
 * changes. Null when that to-do cannot be told from its line (it is not
 * written as a task). The text is read again to be sure that this to-do
 * changed and no other: a line inside a code block only looks like one.
 */
export function markMarkdownTask(source: string, nth: number, done: boolean): string | null {
  const want = todoStates(source);
  if (want[nth] === undefined) return null;
  if (want[nth]!.startsWith(`${done}\n`)) return source;
  want[nth] = `${done}\n${want[nth]!.slice(want[nth]!.indexOf("\n") + 1)}`;
  const lines = [...source.matchAll(TASK_LINE)];
  // Nearly always the nth line that looks like a task: tried first.
  const order = [lines[nth], ...lines.filter((_, at) => at !== nth)];
  for (const line of order) {
    if (!line || /x/i.test(line[2]!) === done) continue;
    const at = line.index + line[1]!.length;
    const made = `${source.slice(0, at)}${done ? "x" : " "}${source.slice(at + 1)}`;
    const now = todoStates(made);
    if (now.length === want.length && now.every((state, i) => state === want[i])) return made;
  }
  return null;
}

/** Adds a to-do at the end of the note's first to-do list, or in a new one on its first page. */
export function addTodo(doc: NoterDoc, text: string): void {
  const html = fromPlainText(text.trim());
  for (const page of doc.pages) {
    for (const block of page.blocks) {
      if (block.kind !== "list" || block.style !== "todo") continue;
      if (block.items.length === 1 && isBlank(block.items[0]!.html)) block.items = [];
      block.items.push(listItem(html));
      return;
    }
  }
  const page = doc.pages[0]!;
  const only = page.blocks[0];
  if (page.blocks.length === 1 && only?.kind === "paragraph" && isBlank(only.html)) page.blocks = [];
  page.blocks.push(list("todo", [html]));
}

/** "3 open, 1 overdue": what the list's head says. */
export function workSummary(items: WorkItem[], today: string): string {
  if (!items.length) return "No tasks";
  const open = items.filter((item) => !item.done);
  const overdue = open.filter((item) => isOverdue(item.deadline, today)).length;
  return `${open.length} open${overdue ? `, ${overdue} overdue` : ""}, ${items.length - open.length} done`;
}

/** The list as plain text: search, word count, a page saved or printed. */
export function workText(groups: WorkGroup[]): string {
  return groups.map((group) => [group.title, ...group.items.map((item) => `${item.done ? "[x]" : "[ ]"} ${item.text}${item.deadline ? ` (${item.deadline})` : ""}`)].join("\n")).join("\n\n");
}
