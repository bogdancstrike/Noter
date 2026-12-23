/**
 * The tasks of every note, open or not (`api.vault`, plugins/api.ts;
 * the built-in Tasks view draws them). What a task is and what marking
 * it changes is shared/worklist.ts.
 *
 * An open note's tasks are those on screen, unsaved ones included. A
 * saved note's are read from its file (savedtasks.ts) with the stamp of
 * that version, so a change to one is written only over the version it
 * was made to.
 */
import { emptyDoc, newPage } from "../shared/document";
import { markdownToDoc } from "../shared/markdown";
import type { NoterDoc } from "../shared/types";
import { addWork, changeWork, putWorkBack, takeWork, workRefusal, type TakenWork, type WorkChange } from "../shared/workchange";
import { markMarkdownTask, type WorkItem } from "../shared/worklist";
import type { VaultAPI } from "./plugins/api";
import { toast } from "./dom";
import { changeNote } from "./opennote";
import { reveal } from "./reveal";
import { inTurn, nameOf, openAt, readTasks, saved, savedNote, stemOf, tasks, tasksPath, type Saved } from "./savedtasks";
import { activeNote, allNotes, file, paint, rpc, type Session } from "./state";
import { noteKeyOf } from "./workspace";

/** A change to an open note. Saved at once when it had nothing else unsaved: nothing goes with it that the person has not saved. */
export async function changeOpen(note: Session, mutate: (doc: NoterDoc) => void): Promise<true> {
  const clean = !note.dirty && !!note.path && note.format === "noter";
  changeNote(note, mutate);
  paint();
  if (clean) await file.save(note);
  return true;
}

/** What is done to a task's note: false when the task is not in it any more. */
type Mutate = (doc: NoterDoc) => boolean;

async function inOpen(note: Session, mutate: Mutate): Promise<boolean> {
  // Gone from the note since it was listed: not a step of its undo.
  if (!mutate(structuredClone(note.doc))) return false;
  return changeOpen(note, (doc) => void mutate(doc));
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

async function inFile(path: string, item: WorkItem, mutate: Mutate, done?: boolean): Promise<boolean> {
  const known = saved.get(path);
  if (!known) return changedMeanwhile(path);
  if (known.markdown !== undefined) {
    const markdown = done === undefined ? null : markMarkdownTask(known.markdown, item.nth, done);
    if (markdown === null) {
      toast(done === undefined ? `Tasks of a Markdown file can only be ticked here. Open ${nameOf(path)} to change this one.` : `This one is not written as a task in ${nameOf(path)}. Open the file to change it.`, "info");
      return false;
    }
    return landed(path, await rpc.writeNoteFile({ path, seen: known.stamp, markdown }), (stamp) => savedNote(path, stamp, markdownToDoc(markdown, stemOf(path)), markdown));
  }
  const { doc, stamp } = await rpc.readForImport({ path });
  if (!doc || stamp !== known.stamp || !mutate(doc)) return changedMeanwhile(path);
  return landed(path, await rpc.writeNoteFile({ path, seen: known.stamp, doc }), (now) => savedNote(path, now, doc));
}

/** Changes a task's note where it is now: on screen, or in its file. `done`: the change is only a tick, which a Markdown file can take. */
function inNote(item: WorkItem, mutate: Mutate, done?: boolean): Promise<boolean> {
  const open = () => allNotes().find((note) => note.id === item.note.noteId) ?? openAt(item.note.path);
  return told(async () => {
    const note = open();
    if (note) return inOpen(note, mutate);
    return inTurn(async () => {
      // Opened while this waited its turn: then it is the open note's to change.
      const now = open();
      if (now) return inOpen(now, mutate);
      return item.note.path ? inFile(item.note.path, item, mutate, done) : false;
    });
  });
}

async function changeTask(item: WorkItem, change: WorkChange): Promise<boolean> {
  const why = workRefusal(item, change);
  if (why) {
    toast(why, "info");
    return false;
  }
  const tick = change.status && change.text === undefined && change.deadline === undefined ? change.status === "done" : undefined;
  return inNote(item, (doc) => changeWork(doc, item, change), tick);
}

/**
 * Puts a deleted task back. In a file that is not open this is into the
 * file as it is now, not the version the task was listed from: its place
 * is known by its list, and a note left without tasks is listed no more.
 */
function putBack(item: WorkItem, taken: TakenWork): Promise<boolean> {
  const mutate: Mutate = (doc) => putWorkBack(doc, structuredClone(taken));
  const noPlace = (): false => {
    toast(`\u201c${item.text}\u201d could not be put back: the list or board it was on is gone.`, "error");
    return false;
  };
  return told(() =>
    inTurn(async () => {
      const { path } = item.note;
      const open = allNotes().find((note) => note.id === item.note.noteId) ?? openAt(path);
      if (open) return (await inOpen(open, mutate)) || noPlace();
      if (!path) return noPlace();
      const { doc, stamp } = await rpc.readForImport({ path });
      if (!doc || !stamp || !mutate(doc)) return noPlace();
      return landed(path, await rpc.writeNoteFile({ path, seen: stamp, doc }), (now) => savedNote(path, now, doc));
    }),
  );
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
  setTask: (item, done) => (item.fixed ? Promise.resolve(false) : changeTask(item, { status: done ? "done" : "todo" })),
  changeTask,
  async removeTask(item) {
    let taken: TakenWork | null = null;
    const gone = await inNote(item, (doc) => !!(taken = takeWork(doc, item)));
    if (!gone || !taken) return null;
    const back = taken;
    return () => putBack(item, back);
  },
  addTask: (text, options) =>
    told(async () => {
      if (!text.trim()) return false;
      const path = await tasksPath();
      return inTurn(async () => {
        const open = openAt(path);
        if (open) return changeOpen(open, (doc) => addWork(doc, text, options));
        const read = await rpc.readForImport({ path });
        const doc = read.doc ?? { ...emptyDoc("Tasks"), pages: [newPage("Tasks")] };
        addWork(doc, text, options);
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
