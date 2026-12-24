/** What the Tasks view keeps, and which tasks it lists. DOM-free. */
import type { NoteKey } from "../../shared/itemref";
import { sameNote } from "../../shared/itemref";
import type { WorkFilter, WorkItem, WorkStatus } from "../../shared/worklist";

export interface TasksState {
  /** "board": a column for each stage. "list": by date, then by note. */
  layout: "board" | "list";
  /** Which tasks the list shows (the board shows each in its column). */
  filter: WorkFilter;
  /** "all": every note, open or saved in the vault. "note": the one in front. */
  scope: "all" | "note";
}

/** A view kept as a page before there was a choice was the list, of its note. */
export function stateOf(raw: unknown): TasksState {
  const { layout, filter, scope } = (raw ?? {}) as { layout?: unknown; filter?: unknown; scope?: unknown };
  return { layout: layout === "board" ? "board" : "list", filter: filter === "done" || filter === "all" ? filter : "open", scope: scope === "all" ? "all" : "note" };
}

export function inScope(tasks: WorkItem[], scope: TasksState["scope"], front: NoteKey): WorkItem[] {
  return scope === "all" ? tasks : tasks.filter((task) => (front.noteId ? task.note.noteId === front.noteId : sameNote(task.note, front)));
}

/** Finished tasks the board shows before "Show all": a year of them would bury the rest. */
export const DONE_SHOWN = 20;

/** What the view keeps between two drawings of itself. */
export interface Memory {
  /** The line being typed in each "add" field, and the one the caret is in. */
  drafts: Partial<Record<WorkStatus, string>>;
  /** How many tasks that could not be added stand at the start of each draft. */
  refused: Partial<Record<WorkStatus, number>>;
  typing: WorkStatus | null;
  /** The task whose words are being changed, and the words so far. */
  editing: { key: string; text: string } | null;
  /** Keeps those words now, as Enter does. */
  finish: (() => void) | null;
  /** Where the caret was in the field being typed in; null: at its end. */
  caret: [number, number] | null;
  /** Marked in the list since it was opened or filtered: they stay in sight, to take back. */
  marked: Set<string>;
  /** The last task deleted, to put back; `returning` while it is. */
  deleted: { key: string; text: string; restore: () => Promise<boolean>; returning?: boolean } | null;
  /** The task last used, by the keyboard or the mouse: it has the focus again when a drawing dropped it. */
  focus: string | null;
  allDone: boolean;
  /** When the saved notes were last asked for. */
  readAt: number;
}

export function freshMemory(): Memory {
  return { drafts: {}, refused: {}, typing: null, editing: null, finish: null, caret: null, marked: new Set(), deleted: null, focus: null, allDone: false, readAt: 0 };
}
