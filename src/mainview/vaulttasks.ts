/**
 * The tasks of every note, open or not (`api.vault`, plugins/api.ts;
 * the built-in Tasks view draws them). What a task is and what marking
 * it changes is shared/worklist.ts.
 *
 * An open note's tasks are those on screen, unsaved ones included. A
 * saved note's are read from its file (`workspaceTasks`) and kept with
 * the stamp of that version, so a change to one is written only over
 * the version it was made to.
 */
import { emptyDoc, newPage } from "../shared/document";
import { fromHtml } from "../shared/serialize";
import { markdownToDoc } from "../shared/markdown";
import type { NoterDoc } from "../shared/types";
import { addTodo, markMarkdownTask, setWorkDone, workOf, type WorkItem } from "../shared/worklist";
import type { VaultAPI } from "./plugins/api";
import { toast } from "./dom";
import { changeNote } from "./opennote";
import { reveal } from "./reveal";
import { activeNote, allNotes, file, paint, rpc, type Session } from "./state";
import { noteKeyOf } from "./workspace";

interface Saved {
  stamp: string;
  title: string;
  items: WorkItem[];
  /** A Markdown file's text. */
  markdown?: string;
}

const saved = new Map<string, Saved>();
let folder = "";

const nameOf = (path: string) => path.split(/[\\/]/).pop() ?? path;
const stemOf = (path: string) => nameOf(path).replace(/(\.noter)?\.(html|md|markdown)$/i, "");
const norm = (path: string) => path.replace(/\\/g, "/");
const openAt = (path: string | null) => (path ? allNotes().find((note) => note.path && norm(note.path) === norm(path)) : undefined);

function savedNote(path: string, stamp: string, doc: NoterDoc, markdown?: string): Saved {
  const title = doc.title.trim() || stemOf(path);
  return { stamp, title, items: workOf(doc, { path, noteId: "" }, title), ...(markdown === undefined ? {} : { markdown }) };
}

function tasks(): WorkItem[] {
  const open = allNotes().flatMap((note) => workOf(note.doc, noteKeyOf(note), note.doc.title.trim() || "Untitled note"));
  const files = [...saved].filter(([path]) => !openAt(path)).sort(([a, x], [b, y]) => x.title.localeCompare(y.title) || a.localeCompare(b));
  return [...open, ...files.flatMap(([, note]) => note.items)];
}

let reading: Promise<boolean> | null = null;

function readTasks(): Promise<boolean> {
  reading ??= inTurn(async () => {
    const answer = await rpc.workspaceTasks({ known: Object.fromEntries([...saved].map(([path, note]) => [path, note.stamp])) });
    folder = answer.folder;
    let changed = false;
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
function inTurn<T>(run: () => Promise<T>): Promise<T> {
  const next = last.then(run, run);
  last = next.catch(() => {});
  return next;
}

/** A change to an open note. Saved at once when it had nothing else unsaved: nothing goes with it that the person has not saved. */
export async function changeOpen(note: Session, mutate: (doc: NoterDoc) => void): Promise<true> {
  const clean = !note.dirty && !!note.path && note.format === "noter";
  changeNote(note, mutate);
  paint();
  if (clean) await file.save(note);
  return true;
}

async function markOpen(note: Session, item: WorkItem, done: boolean): Promise<boolean> {
  // Gone from the note since it was listed: not a step of its undo.
  const there = workOf(note.doc, item.note).find((one) => one.itemId === item.itemId && one.blockId === item.blockId);
  if (!there || there.fixed) return false;
  return changeOpen(note, (doc) => void setWorkDone(doc, item, done));
}

function changedMeanwhile(path: string): false {
  toast(`${nameOf(path)} changed on disk meanwhile, so nothing was written to it. The list now shows it as it is.`, "info");
  void inTurn(async () => saved.delete(path)).then(readTasks);
  return false;
}

/** What a write answered: kept as the version known now, or said. */
function landed(path: string, answer: { stamp?: string; changed?: string | null; error?: string }, keep: (stamp: string) => Saved): boolean {
  if (answer.stamp) {
    saved.set(path, keep(answer.stamp));
    return true;
  }
  if (answer.error === undefined) return changedMeanwhile(path);
  toast(`${nameOf(path)} could not be written: ${answer.error}`, "error");
  return false;
}

async function changeFile(path: string, item: WorkItem, done: boolean): Promise<boolean> {
  const known = saved.get(path);
  if (!known) return changedMeanwhile(path);
  if (known.markdown !== undefined) {
    const markdown = markMarkdownTask(known.markdown, item.nth, done);
    if (markdown === null) {
      toast(`This one is not written as a task in ${nameOf(path)}. Open the file to change it.`, "info");
      return false;
    }
    return landed(path, await rpc.writeNoteFile({ path, seen: known.stamp, markdown }), (stamp) => savedNote(path, stamp, markdownToDoc(markdown, stemOf(path)), markdown));
  }
  const { doc, stamp } = await rpc.readForImport({ path });
  if (!doc || stamp !== known.stamp || !setWorkDone(doc, item, done)) return changedMeanwhile(path);
  return landed(path, await rpc.writeNoteFile({ path, seen: known.stamp, doc }), (now) => savedNote(path, now, doc));
}

/** Runs one change; what goes wrong on the way is said, never thrown at the view. */
async function told(run: () => Promise<boolean>): Promise<boolean> {
  try {
    return await run();
  } catch (error) {
    toast(`That could not be saved: ${error instanceof Error ? error.message : String(error)}`, "error");
    return false;
  }
}

export const vaultApi: Omit<VaultAPI, "showBase"> = {
  front: () => noteKeyOf(activeNote()),
  tasks,
  readTasks,
  setTask: (item, done) =>
    told(async () => {
      const open = () => allNotes().find((note) => note.id === item.note.noteId) ?? openAt(item.note.path);
      const note = open();
      if (note) return markOpen(note, item, done);
      return inTurn(async () => {
        // Opened while this waited its turn: then it is the open note's to change.
        const now = open();
        if (now) return markOpen(now, item, done);
        return item.note.path ? changeFile(item.note.path, item, done) : false;
      });
    }),
  addTask: (text) =>
    told(async () => {
      if (!text.trim()) return false;
      if (!folder) await readTasks();
      const path = `${folder.replace(/[\\/]$/, "")}/Tasks.noter.html`;
      return inTurn(async () => {
        const open = openAt(path);
        if (open) return changeOpen(open, (doc) => addTodo(doc, text));
        const read = await rpc.readForImport({ path });
        const doc = read.doc ?? { ...emptyDoc("Tasks"), pages: [newPage("Tasks")] };
        addTodo(doc, text);
        const answer = await rpc.writeNoteFile({ path, seen: read.stamp ?? null, doc });
        if (!read.doc && answer.changed) {
          // `seen: null` is for no file: one that is there but does not read is left as it is.
          toast(`${nameOf(path)} could not be read, so nothing was added to it.`, "error");
          return false;
        }
        return landed(path, answer, (stamp) => savedNote(path, stamp, doc));
      });
    }),
  async showTask(item) {
    const { path } = item.note;
    // A Markdown file opens as a note of its own: its ids are not these.
    if (path && !openAt(path) && saved.get(path)?.markdown !== undefined) await file.open(path);
    else await reveal({ kind: "block", note: item.note, pageId: item.pageId, blockId: item.blockId, item: item.itemId });
  },
};
