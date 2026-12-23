/**
 * What a change to a task does to its note: its stage, its words, its
 * deadline, taking it out and putting it back, and adding one to the
 * note "Tasks". What a task is: worklist.ts. DOM-free.
 */
import { listItem } from "./document";
import { addCard, boardBlock, cardDone, moveCard, newCard } from "./kanban";
import { fromPlainText, isBlank, plainText } from "./richtext";
import type { Block, BoardBlock, KanbanCard, ListBlock, ListItem, NoterDoc } from "./types";
import type { WorkItem, WorkStatus } from "./worklist";

export interface WorkChange {
  status?: WorkStatus;
  text?: string;
  /** `YYYY-MM-DD`, or null for none. */
  deadline?: string | null;
}

/** A task taken out of its note, and where it was. */
export interface TakenWork {
  blockId: string;
  at: number;
  entry: { kind: "todo"; item: ListItem } | { kind: "card"; card: KanbanCard };
}

function blockOf(doc: NoterDoc, id: string): Block | undefined {
  for (const page of doc.pages) {
    const block = page.blocks.find((entry) => entry.id === id);
    if (block) return block;
  }
  return undefined;
}

/** Whether a change makes a to-do of the note "Tasks" a card: to-dos have neither a deadline nor a middle stage. */
const needsCard = (change: WorkChange) => change.status === "doing" || !!change.deadline;

/** Why a change cannot be made to a task, or null when it can. */
export function workRefusal(item: WorkItem, change: WorkChange): string | null {
  if (item.kind === "todo" && !item.own && needsCard(change)) return "A to-do on a page is open or done, and has no deadline. Add the task here, or make it a card of a board, for that.";
  if (change.status && !item.stages.includes(change.status)) return item.stages.length ? "Its board has no column between the first and the last." : "Its board has one column, so there is nowhere to move it.";
  if (item.tickOnly && (change.text !== undefined || change.deadline !== undefined)) return "Tasks of a Markdown file can only be ticked here. Open the file to change this one.";
  if (item.kind === "todo" && item.rich && needsCard(change)) return "Its words have formatting or a link in them, which a card cannot hold. Open the note to change it.";
  if (change.text !== undefined && item.rich) return "Its words have formatting or a link in them. Open the note to change them.";
  return null;
}

/** The column that stands for a stage: the first, the last, or one between (the card's own, if it is there already). */
function columnFor(board: BoardBlock, status: WorkStatus, current?: string): string {
  if (status === "todo") return board.columns[0]!.id;
  if (status === "done") return board.columns.at(-1)!.id;
  const between = board.columns.slice(1, -1);
  return (between.find((column) => column.id === current) ?? between[0] ?? board.columns[0]!).id;
}

/** The board the note "Tasks" keeps its tasks on: its first with a column for each stage, or a new one. */
function tasksBoard(doc: NoterDoc): BoardBlock {
  for (const page of doc.pages) for (const block of page.blocks) if (block.kind === "board" && block.columns.length > 2) return block;
  const board = boardBlock("Tasks", ["To do", "In progress", "Done"]);
  const page = doc.pages[0]!;
  const only = page.blocks[0];
  if (page.blocks.length === 1 && only?.kind === "paragraph" && isBlank(only.html)) page.blocks = [];
  page.blocks.unshift(board);
  return board;
}

/** Adds a task to the note "Tasks", as a card of its board. */
export function addWork(doc: NoterDoc, text: string, options: { status?: WorkStatus; deadline?: string | null } = {}): void {
  const board = tasksBoard(doc);
  addCard(board, columnFor(board, options.status ?? "todo"), text).deadline = options.deadline ?? null;
}

function changeTodo(doc: NoterDoc, list: ListBlock, item: WorkItem, change: WorkChange): boolean {
  const entry = list.items.find((one) => one.id === item.itemId);
  if (!entry) return false;
  if (change.text !== undefined) entry.html = fromPlainText(change.text.trim());
  if (needsCard(change)) {
    addWork(doc, plainText(entry.html), { status: change.status ?? (entry.done ? "done" : "todo"), deadline: change.deadline });
    list.items = list.items.filter((one) => one !== entry);
    if (!list.items.length) dropBlock(doc, list.id);
    return true;
  }
  if (change.status) entry.done = change.status === "done";
  return true;
}

function dropBlock(doc: NoterDoc, id: string): void {
  for (const page of doc.pages) if (page.blocks.length > 1) page.blocks = page.blocks.filter((block) => block.id !== id);
}

/** Makes a change `workRefusal` had nothing against. False when the task is no longer there. */
export function changeWork(doc: NoterDoc, item: WorkItem, change: WorkChange): boolean {
  const block = blockOf(doc, item.blockId);
  if (block?.kind === "list") return changeTodo(doc, block, item, change);
  const card = block?.kind === "board" ? block.cards.find((one) => one.id === item.itemId) : undefined;
  if (!card || block?.kind !== "board") return false;
  if (change.status) {
    if (block.columns.length < 2) return false;
    const to = columnFor(block, change.status, card.column);
    if (to !== card.column) moveCard(block, card.id, to);
  }
  if (change.text !== undefined) card.title = change.text.trim();
  if (change.deadline !== undefined) card.deadline = change.deadline;
  return true;
}

/** Takes a task out of its note. Null when it is no longer there. */
export function takeWork(doc: NoterDoc, item: WorkItem): TakenWork | null {
  const block = blockOf(doc, item.blockId);
  if (block?.kind === "list") {
    const at = block.items.findIndex((one) => one.id === item.itemId);
    if (at < 0) return null;
    const [taken] = block.items.splice(at, 1);
    // A list keeps a line to write in.
    if (!block.items.length) block.items.push(listItem(""));
    return { blockId: block.id, at, entry: { kind: "todo", item: taken! } };
  }
  if (block?.kind !== "board") return null;
  const at = block.cards.findIndex((one) => one.id === item.itemId);
  if (at < 0) return null;
  const [taken] = block.cards.splice(at, 1);
  return { blockId: block.id, at, entry: { kind: "card", card: taken! } };
}

/** Puts a task back where it was; one that is back already (the note's own undo) stays as it is. False when its list or board is gone. */
export function putWorkBack(doc: NoterDoc, taken: TakenWork): boolean {
  const block = blockOf(doc, taken.blockId);
  const { entry, at } = taken;
  if (block?.kind === "list" && entry.kind === "todo") {
    if (block.items.some((one) => one.id === entry.item.id)) return true;
    if (block.items.length === 1 && isBlank(block.items[0]!.html)) block.items = [];
    block.items.splice(at, 0, entry.item);
    return true;
  }
  if (block?.kind !== "board" || entry.kind !== "card" || !block.columns.length) return false;
  if (block.cards.some((one) => one.id === entry.card.id)) return true;
  const there = block.columns.some((column) => column.id === entry.card.column);
  block.cards.splice(at, 0, there ? entry.card : { ...newCard(entry.card.title, block.columns[0]!.id), ...entry.card, column: block.columns[0]!.id });
  return true;
}

/** The stage a card is at, by its column's place. */
export function cardStatus(board: BoardBlock, card: KanbanCard): WorkStatus {
  if (cardDone(board, card)) return "done";
  return board.columns.length > 1 && card.column !== board.columns[0]!.id ? "doing" : "todo";
}
