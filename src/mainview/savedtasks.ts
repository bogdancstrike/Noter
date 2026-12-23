/**
 * The tasks of the notes that are not open, as last read from their
 * files (`workspaceTasks`), each with the stamp of the version it was
 * read from; and all tasks, open notes' included. Changing them:
 * vaulttasks.ts.
 */
import { fromHtml } from "../shared/serialize";
import { markdownToDoc } from "../shared/markdown";
import type { NoterDoc } from "../shared/types";
import { workOf, type WorkItem } from "../shared/worklist";
import { allNotes, rpc } from "./state";
import { noteKeyOf } from "./workspace";

export interface Saved {
  stamp: string;
  title: string;
  items: WorkItem[];
  /** A Markdown file's text. */
  markdown?: string;
}

/** The notes read, by path. */
export const saved = new Map<string, Saved>();
let folder = "";

export const nameOf = (path: string) => path.split(/[\\/]/).pop() ?? path;
export const stemOf = (path: string) => nameOf(path).replace(/(\.noter)?\.(html|md|markdown)$/i, "");
const norm = (path: string) => path.replace(/\\/g, "/");
const tasksNote = () => `${folder.replace(/[\\/]$/, "")}/Tasks.noter.html`;
/** Where added tasks go: one note for the person, whichever folder is the vault. */
export async function tasksPath(): Promise<string> {
  if (!folder) await readTasks();
  return tasksNote();
}
const isTasksNote = (path: string | null) => !!path && !!folder && norm(path) === norm(tasksNote());
export const openAt = (path: string | null) => (path ? allNotes().find((note) => note.path && norm(note.path) === norm(path)) : undefined);

export function savedNote(path: string, stamp: string, doc: NoterDoc, markdown?: string): Saved {
  const title = doc.title.trim() || stemOf(path);
  const items = workOf(doc, { path, noteId: "" }, title, isTasksNote(path));
  return markdown === undefined ? { stamp, title, items } : { stamp, title, items: items.map((item) => ({ ...item, tickOnly: true })), markdown };
}

export function tasks(): WorkItem[] {
  const open = allNotes().flatMap((note) => workOf(note.doc, noteKeyOf(note), note.doc.title.trim() || "Untitled note", isTasksNote(note.path)));
  const files = [...saved].filter(([path]) => !openAt(path)).sort(([a, x], [b, y]) => x.title.localeCompare(y.title) || a.localeCompare(b));
  // An empty line of a list is where the next task goes, not one.
  return [...open, ...files.flatMap(([, note]) => note.items)].filter((item) => item.text);
}

let reading: Promise<boolean> | null = null;

export function readTasks(): Promise<boolean> {
  reading ??= inTurn(async () => {
    const answer = await rpc.workspaceTasks({ known: Object.fromEntries([...saved].map(([path, note]) => [path, note.stamp])) });
    let changed = folder !== answer.folder;
    folder = answer.folder;
    const there = new Set<string>();
    for (const note of answer.notes) {
      there.add(note.path);
      if (saved.get(note.path)?.stamp === note.stamp) continue;
      changed = true;
      try {
        const doc = note.markdown !== undefined ? markdownToDoc(note.markdown, stemOf(note.path)) : note.docText !== undefined ? fromHtml(note.docText) : null;
        if (doc) saved.set(note.path, savedNote(note.path, note.stamp, doc, note.markdown));
        else saved.delete(note.path);
      } catch (error) {
        // One note that does not read leaves the others listed.
        console.error(`the tasks of ${note.path} could not be read`, error);
        saved.delete(note.path);
      }
    }
    for (const path of [...saved.keys()]) if (!there.has(path)) changed = saved.delete(path);
    return changed;
  }).finally(() => (reading = null));
  return reading;
}

/** Reads and writes of the files, one after the other: a change is made to what the one before it left. */
let last: Promise<unknown> = Promise.resolve();
export function inTurn<T>(run: () => Promise<T>): Promise<T> {
  const next = last.then(run, run);
  last = next.catch(() => {});
  return next;
}
