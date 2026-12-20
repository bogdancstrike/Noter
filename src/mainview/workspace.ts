/**
 * The view's side of the workspace index (docs/PLATFORM.md, service 5):
 * typed wrappers over the `workspace*` RPCs, and the push that keeps the
 * Bun side's copy of every open note current.
 *
 * The push
 * --------
 * `startWorkspaceSync()` (called once at start-up) listens to
 * `onNoteChange` and, 600 ms after the last change to a note, sends its
 * live document with `workspaceUpdate`, so the graph, stats and
 * occurrences see unsaved edits. Every query first flushes what is
 * pending and sends any open note Bun has not seen yet (a note just
 * opened, an unsaved one), along with the list of open notes so closed
 * ones are let go. So a query always answers for exactly what is on
 * screen, with no hook into opening or closing tabs.
 *
 * Notes are named by `NoteKey`: the session id while open, plus the
 * file. The graph's nodes carry `ItemRef`s, so a click goes straight to
 * Reveal.
 */
import type { ItemRef, NoteKey } from "../shared/itemref";
import type { WorkspaceOccurrence, WorkspaceRelated, WorkspaceRelatedParams, WorkspaceSearchParams } from "../shared/types";
import type { PageFact, TextHit } from "../shared/workspacequery";
import type {
  ActivityOptions,
  WorkspaceActivity,
  WorkspaceGraph,
  WorkspaceGraphOptions,
  WorkspaceStats,
  WorkspaceStatsOptions,
} from "../shared/workspaceindex";
import { allNotes, onNoteChange, rpc, type Session } from "./state";

const PUSH_DELAY_MS = 600;

/**
 * Each open note's revision and document as last pushed. The document
 * too: a tab can be handed a whole new document without a new revision
 * (the blank start-up note replaced by the welcome note, a reload), and
 * the index must not keep the old one.
 */
const pushed = new Map<string, { revision: number; doc: Session["doc"] }>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
let started = false;

/** The NoteKey of an open note. */
export function noteKeyOf(note: Pick<Session, "id" | "path">): NoteKey {
  return { path: note.path, noteId: note.id };
}

async function push(note: Session): Promise<void> {
  const timer = timers.get(note.id);
  if (timer) clearTimeout(timer);
  timers.delete(note.id);
  pushed.set(note.id, { revision: note.revision, doc: note.doc });
  try {
    await rpc.workspaceUpdate({ note: noteKeyOf(note), doc: note.doc, open: allNotes().map((open) => open.id) });
  } catch {
    pushed.delete(note.id); // try again with the next query
  }
}

/** Starts pushing open notes' changes to the workspace index. Idempotent. */
export function startWorkspaceSync(): void {
  if (started) return;
  started = true;
  onNoteChange((note) => {
    const timer = timers.get(note.id);
    if (timer) clearTimeout(timer);
    timers.set(
      note.id,
      setTimeout(() => void push(note), PUSH_DELAY_MS),
    );
  });
}

/**
 * Brings Bun's copy of the open notes up to date: pending pushes go now,
 * notes it has not seen are sent, closed ones are let go.
 */
export async function flushWorkspace(): Promise<void> {
  const open = allNotes();
  const ids = new Set(open.map((note) => note.id));
  const stale = open.filter((note) => {
    const last = pushed.get(note.id);
    return !last || last.revision !== note.revision || last.doc !== note.doc;
  });
  for (const id of [...pushed.keys()]) if (!ids.has(id)) pushed.delete(id);
  if (stale.length) await Promise.all(stale.map(push));
  else await rpc.workspaceUpdate({ note: { path: null, noteId: "" }, doc: null, open: [...ids] });
}

/** The graph across notes for a set of refs (empty: the whole workspace). */
export async function workspaceGraph(options: WorkspaceGraphOptions): Promise<WorkspaceGraph> {
  await flushWorkspace();
  return rpc.workspaceGraph(options);
}

/** Counts, top tags, the most linked pages and activity for a set of refs. */
export async function workspaceStats(options: WorkspaceStatsOptions): Promise<WorkspaceStats> {
  await flushWorkspace();
  return rpc.workspaceStats(options);
}

/** Pages created and updated per day, every day of the range (a calendar heatmap). */
export async function workspaceActivity(options: ActivityOptions = {}): Promise<WorkspaceActivity> {
  await flushWorkspace();
  return rpc.workspaceActivity(options);
}

/**
 * Where a page is linked, mentioned or embedded, across the workspace (or
 * inside `scope`), in reading order: each item names a note, page and
 * block and the text to highlight, ready for `reveal`.
 */
export async function workspaceOccurrences(
  target: { note: NoteKey; pageId: string },
  options: { scope?: ItemRef[]; text?: boolean; limit?: number } = {},
): Promise<{ occurrences: WorkspaceOccurrence[]; truncated: boolean }> {
  await flushWorkspace();
  return rpc.workspaceOccurrences({ target, ...options });
}

/** One flat record per page in scope (empty refs: every page), for Analytics and the health checks. */
export async function workspacePages(refs: ItemRef[]): Promise<PageFact[]> {
  await flushWorkspace();
  return (await rpc.workspacePages({ refs })).pages;
}

/** Pages whose text holds every word of `query`, with a snippet of the first match (the graph's Find). */
export async function workspaceSearch(params: WorkspaceSearchParams): Promise<{ hits: TextHit[]; truncated: boolean }> {
  await flushWorkspace();
  return rpc.workspaceSearch(params);
}

/** Pages related to a page by content (with the shared terms) and the places in other pages that name its title without a link. */
export async function workspaceRelated(params: WorkspaceRelatedParams): Promise<WorkspaceRelated> {
  await flushWorkspace();
  return rpc.workspaceRelated(params);
}
