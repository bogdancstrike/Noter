/**
 * Kanban boards: the model and every operation on it, DOM-free.
 *
 * Two things are drawn as a board by `mainview/kanban.ts`:
 *
 *   - a `board` block, which keeps its own cards (tasks that are not
 *     pages): columns in order, one list of cards, each card naming its
 *     column by id. A column's cards are the cards naming it, in list
 *     order, so moving a card is "take it out, set its column, put it
 *     back before its new neighbour".
 *   - a `base` block in its board layout, whose cards are pages and
 *     whose columns are the values of one property (`status` by
 *     default). The helpers at the end write those values: moving a card
 *     sets the page's property; renaming a column renames the value on
 *     every page that has it.
 *
 * Subtasks are a tree of any depth (`Subtask.children`). Every tree
 * operation takes the root list and an id, and mutates in place, so the
 * view calls it inside one `edit()` and gets one undo step.
 *
 * A page shown as a card keeps its subtasks as its to-do list (nesting
 * is the list's indent, 0 to 3), its comments in `DocPage.comments` and
 * its attachments as its picture blocks. `todoTree` / `treeToItems`
 * convert between the list and the tree.
 */
import { newId } from "./diagram";
import { safeId } from "./encode";
import { coerce, propertyOf } from "./properties";
import { escapeHtml, plainText, sanitizeHtml } from "./richtext";
import type {
  BoardBlock,
  CardAttachment,
  CardComment,
  DocPage,
  KanbanCard,
  KanbanColumn,
  ListItem,
  PropertyType,
  Subtask,
} from "./types";

export type { BoardBlock, CardAttachment, CardComment, KanbanCard, KanbanColumn, Subtask } from "./types";

/** The columns a new board starts with. */
export const DEFAULT_COLUMNS = ["TO DO", "IN PROGRESS", "DONE"];

/** The property a base board groups by when it has none. */
export const DEFAULT_BOARD_FIELD = "status";

/* ------------------------------------------------------------------ *
 * Making things
 * ------------------------------------------------------------------ */

export function boardBlock(title = "", columns: string[] = DEFAULT_COLUMNS): BoardBlock {
  return {
    kind: "board",
    id: newId("kb"),
    title,
    columns: columns.map((name) => ({ id: newId("kc"), title: name })),
    cards: [],
  };
}

export function newCard(title: string, column: string): KanbanCard {
  return {
    id: newId("kd"),
    title,
    column,
    deadline: null,
    description: "",
    subtasks: [],
    comments: [],
    attachments: [],
    labels: [],
  };
}

export function newSubtask(title = "", done = false, children: Subtask[] = []): Subtask {
  return { id: newId("st"), title, done, children };
}

/* ------------------------------------------------------------------ *
 * Columns
 * ------------------------------------------------------------------ */

export function columnById(board: BoardBlock, id: string): KanbanColumn | undefined {
  return board.columns.find((column) => column.id === id);
}

/** A column's cards, in order. */
export function columnCards(board: BoardBlock, columnId: string): KanbanCard[] {
  return board.cards.filter((card) => card.column === columnId);
}

/** Adds a column at `at` (the end by default). A blank title becomes "New column". */
export function addColumn(board: BoardBlock, title: string, at = board.columns.length): KanbanColumn {
  const column = { id: newId("kc"), title: title.trim() || "New column" };
  board.columns.splice(Math.max(0, Math.min(at, board.columns.length)), 0, column);
  return column;
}

export function renameColumn(board: BoardBlock, id: string, title: string): boolean {
  const column = columnById(board, id);
  const name = title.trim();
  if (!column || !name || column.title === name) return false;
  column.title = name;
  return true;
}

/**
 * Removes a column and the cards in it; returns how many cards went
 * (the view asks first when that is more than none). The last column
 * cannot go: a board always has somewhere to put a card.
 */
export function removeColumn(board: BoardBlock, id: string): number {
  const at = board.columns.findIndex((column) => column.id === id);
  if (at === -1 || board.columns.length === 1) return 0;
  board.columns.splice(at, 1);
  const before = board.cards.length;
  board.cards = board.cards.filter((card) => card.column !== id);
  return before - board.cards.length;
}

/** Moves a column to `toIndex` among the columns. */
export function moveColumn(board: BoardBlock, id: string, toIndex: number): boolean {
  const from = board.columns.findIndex((column) => column.id === id);
  const to = Math.max(0, Math.min(toIndex, board.columns.length - 1));
  if (from === -1 || from === to) return false;
  board.columns.splice(to, 0, board.columns.splice(from, 1)[0]!);
  return true;
}

/* ------------------------------------------------------------------ *
 * Cards
 * ------------------------------------------------------------------ */

export function findCard(board: BoardBlock, id: string): KanbanCard | undefined {
  return board.cards.find((card) => card.id === id);
}

/** Adds a card to a column, at `at` among its cards (the end by default). */
export function addCard(board: BoardBlock, columnId: string, title: string, at?: number): KanbanCard {
  const card = newCard(title.trim() || "Untitled task", columnId);
  placeCard(board, card, columnId, at);
  return card;
}

export function removeCard(board: BoardBlock, id: string): boolean {
  const at = board.cards.findIndex((card) => card.id === id);
  if (at === -1) return false;
  board.cards.splice(at, 1);
  return true;
}

/** Puts a card (already out of the list) into a column at `at` among its cards. */
function placeCard(board: BoardBlock, card: KanbanCard, columnId: string, at?: number): void {
  card.column = columnId;
  const peers = columnCards(board, columnId);
  const before = at === undefined ? undefined : peers[Math.max(0, at)];
  if (before) {
    board.cards.splice(board.cards.indexOf(before), 0, card);
    return;
  }
  // After the column's last card, or at the end when the column is empty.
  const last = peers[peers.length - 1];
  board.cards.splice(last ? board.cards.indexOf(last) + 1 : board.cards.length, 0, card);
}

/**
 * Moves a card to a column, at `toIndex` among that column's cards as
 * they are with the card taken out (the end when undefined). Returns
 * false when nothing changes or the card or column does not exist.
 */
export function moveCard(board: BoardBlock, cardId: string, toColumn: string, toIndex?: number): boolean {
  const from = board.cards.findIndex((card) => card.id === cardId);
  if (from === -1 || !columnById(board, toColumn)) return false;
  const card = board.cards[from]!;
  const oldColumn = card.column;
  const oldIndex = columnCards(board, oldColumn).indexOf(card);
  board.cards.splice(from, 1);
  placeCard(board, card, toColumn, toIndex);
  const newIndex = columnCards(board, toColumn).indexOf(card);
  return oldColumn !== toColumn || oldIndex !== newIndex;
}

/** The column before (-1) or after (+1) a card's, for Ctrl ← / →; null at either end. */
export function neighbourColumn(columns: { id: string }[], columnId: string, step: -1 | 1): string | null {
  const at = columns.findIndex((column) => column.id === columnId);
  if (at === -1) return null;
  return columns[at + step]?.id ?? null;
}

/* ------------------------------------------------------------------ *
 * Subtasks
 * ------------------------------------------------------------------ */

export interface SubtaskSite {
  /** The list holding it: the root or a parent's `children`. */
  list: Subtask[];
  index: number;
  parent: Subtask | null;
  /** 0 at the root. */
  depth: number;
}

export function findSubtask(tree: Subtask[], id: string, parent: Subtask | null = null, depth = 0): SubtaskSite | null {
  for (let index = 0; index < tree.length; index++) {
    const node = tree[index]!;
    if (node.id === id) return { list: tree, index, parent, depth };
    const inner = findSubtask(node.children, id, node, depth + 1);
    if (inner) return inner;
  }
  return null;
}

/** Every subtask, depth first, with its depth. */
export function* walkSubtasks(tree: Subtask[], depth = 0): Generator<{ task: Subtask; depth: number }> {
  for (const task of tree) {
    yield { task, depth };
    yield* walkSubtasks(task.children, depth + 1);
  }
}

/**
 * Adds a subtask: right after `after` (as its sibling), or as the last
 * child of `parent`, or at the end of the root list.
 */
export function addSubtask(tree: Subtask[], title = "", place: { after?: string; parent?: string } = {}): Subtask {
  const task = newSubtask(title);
  if (place.after) {
    const site = findSubtask(tree, place.after);
    if (site) {
      site.list.splice(site.index + 1, 0, task);
      return task;
    }
  }
  if (place.parent) {
    const site = findSubtask(tree, place.parent);
    if (site) {
      site.list[site.index]!.children.push(task);
      return task;
    }
  }
  tree.push(task);
  return task;
}

/** Removes a subtask and everything under it. */
export function removeSubtask(tree: Subtask[], id: string): boolean {
  const site = findSubtask(tree, id);
  if (!site) return false;
  site.list.splice(site.index, 1);
  return true;
}

export function renameSubtask(tree: Subtask[], id: string, title: string): boolean {
  const site = findSubtask(tree, id);
  if (!site) return false;
  site.list[site.index]!.title = title;
  return true;
}

/**
 * Ticks or unticks a subtask (flips it when `done` is not given). What
 * is under it follows: finishing a task finishes its steps, and
 * reopening it reopens them.
 */
export function toggleSubtask(tree: Subtask[], id: string, done?: boolean): boolean {
  const site = findSubtask(tree, id);
  if (!site) return false;
  const task = site.list[site.index]!;
  const next = done ?? !task.done;
  task.done = next;
  for (const { task: inner } of walkSubtasks(task.children)) inner.done = next;
  return true;
}

/**
 * Tab: the subtask becomes the last child of the sibling above it,
 * children and all. Not for the first in its list, nor past `maxDepth`
 * (a page's to-do list nests 3 deep; a board's own cards without limit).
 */
export function indentSubtask(tree: Subtask[], id: string, maxDepth = Infinity): boolean {
  const site = findSubtask(tree, id);
  if (!site || site.index === 0) return false;
  const task = site.list[site.index]!;
  if (site.depth + 1 + subtaskHeight(task.children) > maxDepth) return false;
  site.list.splice(site.index, 1);
  site.list[site.index - 1]!.children.push(task);
  return true;
}

/** Shift Tab: the subtask moves out to sit right after its parent. Not at the root. */
export function outdentSubtask(tree: Subtask[], id: string): boolean {
  const site = findSubtask(tree, id);
  if (!site || !site.parent) return false;
  const outer = findSubtask(tree, site.parent.id)!;
  const [task] = site.list.splice(site.index, 1);
  outer.list.splice(outer.index + 1, 0, task!);
  return true;
}

/** How many levels a subtree goes down (0 for none). */
export function subtaskHeight(tree: Subtask[]): number {
  return tree.reduce((most, task) => Math.max(most, 1 + subtaskHeight(task.children)), 0);
}

/** Done and total, counting every subtask at every depth: the "3/5" on a card. */
export function subtaskProgress(tree: Subtask[]): { done: number; total: number } {
  let done = 0;
  let total = 0;
  for (const { task } of walkSubtasks(tree)) {
    total += 1;
    if (task.done) done += 1;
  }
  return { done, total };
}

/* ------------------------------------------------------------------ *
 * Comments, attachments, deadlines
 * ------------------------------------------------------------------ */

/** Adds a comment unless it is blank; `at` is an ISO timestamp. */
export function addComment(list: CardComment[], text: string, at: string, author?: string): CardComment | null {
  const words = text.trim();
  if (!words) return null;
  const comment: CardComment = { id: newId("cm"), text: words, at };
  if (author?.trim()) comment.author = author.trim();
  list.push(comment);
  return comment;
}

export function removeById<T extends { id: string }>(list: T[], id: string): boolean {
  const at = list.findIndex((entry) => entry.id === id);
  if (at === -1) return false;
  list.splice(at, 1);
  return true;
}

/**
 * Where an attachment's bytes may come from: a data URI (carried in the
 * note) or a relative path into the vault. Anything else — a script
 * URL above all — is dropped, as the picture block's source is.
 */
export function attachmentSource(value: string): string {
  const src = value.trim();
  if (/^data:[a-z0-9.+-]+\/[a-z0-9.+-]+;base64,[a-z0-9+/=\s]*$/i.test(src)) return src;
  if (/^(https?|file):\/\//i.test(src)) return src;
  if (src && !/^[a-z][a-z0-9+.-]*:/i.test(src) && !src.startsWith("/") && !src.split(/[\\/]/).includes("..")) return src;
  return "";
}

export function addAttachment(list: CardAttachment[], name: string, src: string, mime: string): CardAttachment | null {
  const clean = attachmentSource(src);
  if (!clean) return null;
  const attachment: CardAttachment = { id: newId("at"), name: name.trim() || "attachment", src: clean, mime: mime.trim() || "application/octet-stream" };
  list.push(attachment);
  return attachment;
}

export function isImage(attachment: Pick<CardAttachment, "mime" | "src">): boolean {
  return attachment.mime.startsWith("image/") || /^data:image\//i.test(attachment.src);
}

/** A deadline is overdue once its day is over (`today` is `YYYY-MM-DD`). */
export function isOverdue(deadline: string | null | undefined, today: string): boolean {
  return !!deadline && /^\d{4}-\d{2}-\d{2}/.test(deadline) && deadline.slice(0, 10) < today;
}

/* ------------------------------------------------------------------ *
 * Pages as cards (a base in its board layout)
 * ------------------------------------------------------------------ */

/**
 * A base board's columns: the ones it defines, in order, then every
 * other value the pages have, in the order found. Matching ignores case
 * (as the base's groups do), and the first spelling wins.
 */
export function boardColumnValues(defined: string[], found: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const value of [...defined, ...found]) {
    const name = value.trim();
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    out.push(name);
  }
  return out;
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Whether a page's property holds `value` (a list when any item is it). */
export function hasValue(page: DocPage, key: string, value: string): boolean {
  const property = propertyOf(page, key);
  if (!property) return false;
  if (Array.isArray(property.value)) return property.value.some((item) => same(item, value));
  return typeof property.value === "string" && same(property.value, value);
}

/**
 * Moves a page from the column `from` to the column `to` (null: "No
 * value"). A text property becomes `to`; a list property swaps `from`
 * for `to`, keeping its other items, so a page in two columns leaves
 * only the one it was dragged out of. A page without the property gets
 * it, typed `type`. Returns whether the page changed.
 */
export function setGroupValue(page: DocPage, key: string, from: string | null, to: string | null, type: PropertyType = "text"): boolean {
  const property = propertyOf(page, key);
  if (!property) {
    if (to === null) return false;
    page.properties.push({ key, type, value: coerce(type === "list" ? [to] : to, type) });
    return true;
  }
  const before = JSON.stringify(property.value);
  if (Array.isArray(property.value)) {
    const kept = property.value.filter((item) => from === null || !same(item, from));
    if (to !== null && !kept.some((item) => same(item, to))) kept.push(to);
    property.value = kept;
  } else {
    property.value = coerce(to ?? "", property.type);
  }
  return JSON.stringify(property.value) !== before;
}

/** Renames a value on every page that has it; returns how many pages changed. */
export function renameGroupValue(pages: DocPage[], key: string, from: string, to: string): number {
  let changed = 0;
  for (const page of pages) {
    if (!hasValue(page, key, from)) continue;
    if (setGroupValue(page, key, from, to)) changed += 1;
  }
  return changed;
}

/** Takes a value off every page that has it (its cards go to "No value"); returns how many. */
export function clearGroupValue(pages: DocPage[], key: string, value: string): number {
  let changed = 0;
  for (const page of pages) {
    if (hasValue(page, key, value) && setGroupValue(page, key, value, null)) changed += 1;
  }
  return changed;
}

/** The pages that have a value, for "rename it on N cards?". */
export function countWithValue(pages: DocPage[], key: string, value: string): number {
  return pages.filter((page) => hasValue(page, key, value)).length;
}

/* ---- a page's to-do list as a subtask tree ---- */

/** The deepest a to-do list nests (`ListItem.indent`). */
export const TODO_MAX_DEPTH = 3;

/** A to-do list's items as a tree: an item is under the nearest shallower item above it. */
export function todoTree(items: ListItem[]): Subtask[] {
  const root: Subtask[] = [];
  const stack: { depth: number; task: Subtask }[] = [];
  for (const item of items) {
    const task: Subtask = { id: item.id, title: plainText(item.html), done: item.done, children: [] };
    while (stack.length && stack[stack.length - 1]!.depth >= item.indent) stack.pop();
    (stack.length ? stack[stack.length - 1]!.task.children : root).push(task);
    stack.push({ depth: item.indent, task });
  }
  return root;
}

/**
 * A tree back into to-do items, deeper levels clamped to the list's 3.
 * An item whose words did not change keeps its own markup (bold, links),
 * since the tree holds only plain text.
 */
export function treeToItems(tree: Subtask[], previous: ListItem[] = []): ListItem[] {
  const old = new Map(previous.map((item) => [item.id, item]));
  return [...walkSubtasks(tree)].map(({ task, depth }) => {
    const before = old.get(task.id);
    const html = before && plainText(before.html) === task.title ? before.html : escapeHtml(task.title);
    return { id: task.id, html, indent: Math.min(TODO_MAX_DEPTH, depth), done: task.done };
  });
}

/* ------------------------------------------------------------------ *
 * Reading one from disk, copying one, summing one up
 * ------------------------------------------------------------------ */

const str = (value: unknown): string => (typeof value === "string" ? value : "");
const records = (value: unknown): Record<string, unknown>[] =>
  (Array.isArray(value) ? value : []).filter((entry): entry is Record<string, unknown> => !!entry && typeof entry === "object");
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

export function normalizeSubtasks(raw: unknown, depth = 0): Subtask[] {
  // A guard against a hand-made file that nests forever; nobody plans 64 levels deep.
  if (depth > 64) return [];
  return records(raw).map((entry) => ({
    id: safeId(entry.id) || newId("st"),
    title: str(entry.title),
    done: entry.done === true,
    children: normalizeSubtasks(entry.children, depth + 1),
  }));
}

export function normalizeComments(raw: unknown): CardComment[] {
  return records(raw)
    .map((entry) => {
      const comment: CardComment = { id: safeId(entry.id) || newId("cm"), text: str(entry.text), at: str(entry.at) };
      if (str(entry.author).trim()) comment.author = str(entry.author).trim();
      return comment;
    })
    .filter((comment) => comment.text.trim());
}

export function normalizeAttachments(raw: unknown): CardAttachment[] {
  return records(raw)
    .map((entry) => ({
      id: safeId(entry.id) || newId("at"),
      name: str(entry.name) || "attachment",
      src: attachmentSource(str(entry.src)),
      mime: str(entry.mime) || "application/octet-stream",
    }))
    .filter((attachment) => attachment.src);
}

export function normalizeBoard(raw: Record<string, unknown>, id: string): BoardBlock {
  const seen = new Set<string>();
  const columns: KanbanColumn[] = records(raw.columns)
    .map((entry) => ({ id: safeId(entry.id) || newId("kc"), title: str(entry.title).trim() || "Untitled" }))
    .filter((column) => !seen.has(column.id) && !!seen.add(column.id));
  if (!columns.length) columns.push(...DEFAULT_COLUMNS.map((title) => ({ id: newId("kc"), title })));
  const known = new Set(columns.map((column) => column.id));
  const cards: KanbanCard[] = records(raw.cards).map((entry) => {
    const deadline = str(entry.deadline).trim();
    return {
      id: safeId(entry.id) || newId("kd"),
      title: str(entry.title),
      // A card whose column is gone lands in the first one rather than vanishing.
      column: known.has(safeId(entry.column)) ? safeId(entry.column) : columns[0]!.id,
      deadline: ISO_DAY.test(deadline) ? deadline : null,
      description: sanitizeHtml(str(entry.description)),
      subtasks: normalizeSubtasks(entry.subtasks),
      comments: normalizeComments(entry.comments),
      attachments: normalizeAttachments(entry.attachments),
      labels: (Array.isArray(entry.labels) ? entry.labels : []).map((label) => str(label).trim()).filter(Boolean),
    };
  });
  return { kind: "board", id, title: str(raw.title), columns, cards };
}

/** Gives a copied board fresh ids throughout, its cards still in their columns. */
export function renameBoard(board: BoardBlock): void {
  const map = new Map<string, string>();
  for (const column of board.columns) {
    const next = newId("kc");
    map.set(column.id, next);
    column.id = next;
  }
  for (const card of board.cards) {
    card.id = newId("kd");
    card.column = map.get(card.column) ?? card.column;
    for (const { task } of walkSubtasks(card.subtasks)) task.id = newId("st");
    for (const comment of card.comments) comment.id = newId("cm");
    for (const attachment of card.attachments) attachment.id = newId("at");
  }
}

/** One line, for the outline and the word count: the title, or the first card titles. */
export function boardSummary(board: BoardBlock): string {
  if (board.title) return board.title;
  return board.cards
    .map((card) => card.title)
    .filter(Boolean)
    .slice(0, 6)
    .join(", ");
}

/** Whether a card counts as finished in a task list: it sits in the last column. */
export function cardDone(board: BoardBlock, card: KanbanCard): boolean {
  return board.columns.length > 1 && card.column === board.columns[board.columns.length - 1]!.id;
}
