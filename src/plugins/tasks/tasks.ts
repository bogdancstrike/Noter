/** What the Tasks view keeps, and which tasks it lists. DOM-free. */
import type { NoteKey } from "../../shared/itemref";
import { sameNote } from "../../shared/itemref";
import type { WorkFilter, WorkItem } from "../../shared/worklist";

export interface TasksState {
  filter: WorkFilter;
  /** "all": every note, open or saved in the vault. "note": the one in front. */
  scope: "all" | "note";
}

/** A view kept as a page before there was a choice of notes was about its note. */
export function stateOf(raw: unknown): TasksState {
  const { filter, scope } = (raw ?? {}) as { filter?: unknown; scope?: unknown };
  return { filter: filter === "done" || filter === "all" ? filter : "open", scope: scope === "all" ? "all" : "note" };
}

export function inScope(tasks: WorkItem[], scope: TasksState["scope"], front: NoteKey): WorkItem[] {
  return scope === "all" ? tasks : tasks.filter((task) => (front.noteId ? task.note.noteId === front.noteId : sameNote(task.note, front)));
}
