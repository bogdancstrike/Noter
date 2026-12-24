/**
 * The tasks of notes: every to-do, every board card with a deadline, and
 * every card of the note "Tasks". One reading for an open note and for a
 * saved one; what a change does is workchange.ts. DOM-free; "today" is given.
 */
import type { NoteKey } from "./itemref";
import { isOverdue } from "./kanban";
import { markdownToDoc } from "./markdown";
import { plainText } from "./richtext";
import type { NoterDoc } from "./types";
import { cardStatus } from "./workchange";

/** The stages of a task, and the columns of the tasks' board. */
export type WorkStatus = "todo" | "doing" | "done";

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
  status: WorkStatus;
  /** The stages it can be moved to. */
  stages: WorkStatus[];
  /** It is in the note "Tasks", where tasks are added. */
  own?: boolean;
  /** Its words have formatting or links, which a plain line would lose. */
  rich?: boolean;
  /** Of a Markdown file that is not open: it can be ticked, and nothing else. */
  tickOnly?: boolean;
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

const STAGES: WorkStatus[] = ["todo", "doing", "done"];
const ENDS: WorkStatus[] = ["todo", "done"];

/** A note's tasks, in its own order. A card without a deadline is work on its board, not a task here, unless the note is "Tasks" (`own`). */
export function workOf(doc: NoterDoc, note: NoteKey, noteTitle = doc.title, own = false): WorkItem[] {
  const out: WorkItem[] = [];
  let nth = 0;
  for (const page of doc.pages) {
    const at = { note, noteTitle, pageId: page.id, page: page.title || "Untitled page", ...(own ? { own } : {}) };
    for (const block of page.blocks) {
      if (block.kind === "list" && block.style === "todo") {
        for (const item of block.items) {
          const text = plainText(item.html).trim();
          // A tag, not a comparison: quotes and spaces are written in more than one way.
          const rich = /<[a-z]/i.test(item.html);
          out.push({ ...at, kind: "todo", blockId: block.id, itemId: item.id, text, done: item.done, status: item.done ? "done" : "todo", stages: own ? STAGES : ENDS, ...(rich ? { rich } : {}), deadline: null, nth: nth++ });
        }
      } else if (block.kind === "board") {
        for (const card of block.cards) {
          if (!card.deadline && !own) continue;
          const column = block.columns.find((entry) => entry.id === card.column)?.title;
          const status = cardStatus(block, card);
          const stages = block.columns.length > 2 ? STAGES : block.columns.length === 2 ? ENDS : [];
          out.push({ ...at, kind: "card", blockId: block.id, itemId: card.id, text: card.title.trim(), done: status === "done", status, stages, deadline: card.deadline, ...(column ? { column } : {}), ...(block.columns.length < 2 ? { fixed: true } : {}), nth: -1 });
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

const TASK_LINE = /^([ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+\[)([ xX])(\](?:[ \t]|\r?$))/gm;

const todosOf = (source: string) => workOf(markdownToDoc(source, "x"), { path: null, noteId: "" });
const stateOf = (item: Pick<WorkItem, "done" | "text">) => `${item.done}\n${item.text}`;

/**
 * The line of the `nth` to-do: every line that looks like a task is
 * numbered in its words and the text read once, so that the to-do itself
 * says which it is, however many a code block holds.
 */
function lineOfTodo(source: string, lines: RegExpExecArray[], nth: number): RegExpExecArray | undefined {
  let numbered = "";
  let from = 0;
  lines.forEach((line, index) => {
    // Just past the box.
    const at = line.index + line[1]!.length + 2;
    numbered += `${source.slice(from, at)} \ue000${index}\ue001`;
    from = at;
  });
  const words = todosOf(numbered + source.slice(from))[nth]?.text ?? "";
  const number = /^\ue000(\d+)\ue001/.exec(words);
  return number ? lines[Number(number[1])] : undefined;
}

/**
 * A Markdown file's text with its `nth` to-do marked: one character
 * changes. Null when that to-do cannot be told from its line (it is not
 * written as a task). The text is read again to be sure that this to-do
 * changed and no other: a line inside a code block only looks like one.
 * It is read four times at most, whatever is in it.
 */
export function markMarkdownTask(source: string, nth: number, done: boolean): string | null {
  const todos = todosOf(source);
  const todo = todos[nth];
  if (!todo) return null;
  if (todo.done === done) return source;
  const wanted = todos.map((item, i) => stateOf(i === nth ? { done, text: todo.text } : item));
  const marked = (line: RegExpExecArray | undefined): string | null => {
    if (!line || /x/i.test(line[2]!) === done) return null;
    const at = line.index + line[1]!.length;
    const made = `${source.slice(0, at)}${done ? "x" : " "}${source.slice(at + 1)}`;
    const now = todosOf(made);
    return now.length === wanted.length && now.every((item, i) => stateOf(item) === wanted[i]) ? made : null;
  };
  const lines = [...source.matchAll(TASK_LINE)];
  // Nearly always the nth line that looks like a task is the one.
  return (lines.length === todos.length ? marked(lines[nth]) : null) ?? marked(lineOfTodo(source, lines, nth));
}

/** The tasks of each stage, for the board: the dated first, soonest at the top, then in their notes' order. */
export function stagesOf(items: WorkItem[], today: string): Record<WorkStatus, WorkGroup["items"]> {
  const out: Record<WorkStatus, WorkGroup["items"]> = { todo: [], doing: [], done: [] };
  for (const item of items) out[item.status].push({ ...item, overdue: !item.done && isOverdue(item.deadline, today) });
  for (const stage of STAGES) out[stage].sort((a, b) => (a.deadline ?? "9999").localeCompare(b.deadline ?? "9999"));
  return out;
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
