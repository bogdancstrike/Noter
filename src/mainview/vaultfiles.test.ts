/**
 * vaultfiles.ts through its own functions, over the real back end and
 * files on disk: no rows, no drag events. What is refused, a name taken,
 * a move that half fails, undo, open tabs following their files, links,
 * and a note whose file goes to the Trash.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { backend, boot, byText, click, settle, until } from "../../test/app";
import { closeAllDialogs, seedVault, toasts, topDialog } from "../../test/helpers/explorer";
import { hold } from "../../test/helpers/hold";
import { clearCut, currentCut, cutFiles, filesCut, isCutFile, pasteFiles } from "./explorercut";
import { flushDrafts } from "./drafts";
import { activeNote, allNotes, edit, file, tabs, undo, type Session } from "./state";
import { makeFile, moveFiles, renameFile, setVaultFilesView, trashFiles, undoLastFileMove, type FileChange } from "./vaultfiles";

let root = "";
let changes: FileChange[] = [];
const p = (rel: string) => join(root, rel);
const put = (rel: string, text = "# x\n") => {
  mkdirSync(join(p(rel), ".."), { recursive: true });
  writeFileSync(p(rel), text);
};

beforeAll(async () => {
  root = seedVault({ "one.md": "" });
  await boot();
  // The module on its own: the explorer is not told.
  setVaultFilesView({ root: () => root, changed: (change) => void changes.push(structuredClone(change)) });
});

beforeEach(() => {
  rmSync(root, { recursive: true, force: true });
  for (const folder of ["A", "B", "B/deep"]) mkdirSync(p(folder), { recursive: true });
  changes = [];
  for (const toast of document.querySelectorAll("#toasts > *")) toast.remove();
});

afterEach(async () => {
  closeAllDialogs();
  backend.reset();
  for (const note of [...allNotes()]) {
    note.dirty = false;
    await tabs.close(note.id);
  }
  await settle();
});

/** A saved note in the vault, open in a tab. */
async function openNote(folder: string, name: string): Promise<Session> {
  const path = await makeFile("note", folder, name);
  await file.open(path!);
  expect(activeNote().path).toBe(path);
  return activeNote();
}

const type = (note: Session, title: string) => {
  tabs.select(note.id);
  edit((doc) => void (doc.pages[0]!.title = title));
};

describe("moving", () => {
  test("files and folders go into a folder; the report and the change say where they landed", async () => {
    put("one.md");
    put("C/in.md");
    const report = await moveFiles([p("one.md"), p("C"), p("C/in.md")], p("A"));
    const moves = [
      { from: p("one.md"), to: p("A/one.md") },
      { from: p("C"), to: p("A/C") },
    ];
    expect(report).toEqual({ landed: moves, clashes: [], failed: "" });
    expect(changes).toEqual([{ kind: "moved", moves, into: p("A") }]);
    expect(existsSync(p("A/C/in.md"))).toBe(true);
    expect(toasts().some((text) => text.startsWith("Moved 2 items to A"))).toBe(true);
  });

  test("a folder into itself is refused with why; what is already there asks nothing of the disk", async () => {
    expect((await moveFiles([p("B")], p("B/deep"))).failed).toBe("“B” can't go inside itself");
    expect(toasts()).toContain("“B” can't go inside itself");
    put("A/one.md");
    expect(await moveFiles([p("A/one.md")], p("A"))).toEqual({ landed: [], clashes: [], failed: "" });
    expect(backend.callsTo("vaultMove")).toHaveLength(0);
    expect(changes).toEqual([]);
  });

  test("a name taken there is never written over; Keep both lands it as Name 2, and undo gives the old name back", async () => {
    put("one.md", "mine");
    put("A/one.md", "theirs");
    const report = await moveFiles([p("one.md")], p("A"));
    expect(report).toEqual({ landed: [], clashes: [p("one.md")], failed: "" });
    expect(readFileSync(p("A/one.md"), "utf8")).toBe("theirs");
    click(byText("Keep both", "button"));
    await until(() => existsSync(p("A/one 2.md")), 2000, "kept both");
    await until(() => toasts().some((text) => text.startsWith("Moved one 2.md to A")), 2000, "the toast");
    expect(readFileSync(p("A/one 2.md"), "utf8")).toBe("mine");
    await undoLastFileMove();
    expect(readFileSync(p("one.md"), "utf8")).toBe("mine");
    expect(existsSync(p("A/one 2.md"))).toBe(false);
    expect(changes.at(-1)).toEqual({ kind: "back", moves: [{ from: p("A/one 2.md"), to: p("one.md") }] });
  });

  test("when some fail the rest still move, each with its reason, and undo takes back only what moved", async () => {
    put("one.md");
    put("two.md");
    put("A/two.md");
    const report = await moveFiles([p("one.md"), p("two.md"), p("gone.md")], p("A"));
    expect(report.landed).toEqual([{ from: p("one.md"), to: p("A/one.md") }]);
    expect(report.clashes).toEqual([p("two.md")]);
    expect(report.failed).toBe("gone.md is no longer there.");
    expect(toasts()).toContain("gone.md is no longer there.");
    await undoLastFileMove();
    expect(existsSync(p("one.md"))).toBe(true);
    expect(existsSync(p("two.md"))).toBe(true);
    // One step: nothing more to undo.
    expect(undoLastFileMove()).toBeNull();
  });

  test("nothing moves: the change is still told, so the explorer lists what is really there", async () => {
    await moveFiles([p("gone.md")], p("A"));
    expect(changes).toEqual([{ kind: "moved", moves: [], into: p("A") }]);
    expect(undoLastFileMove()).toBeNull();
  });
});

describe("open tabs follow their files", () => {
  test("a file moved, renamed and undone: Save writes it where it is now", async () => {
    const note = await openNote(root, "Plan");
    await moveFiles([p("Plan.noter.html")], p("A"));
    expect(note.path).toBe(p("A/Plan.noter.html"));
    expect(await renameFile(note.path!, "Road map", false)).toBe(p("A/Road map.noter.html"));
    expect(note.path).toBe(p("A/Road map.noter.html"));
    type(note, "Written after");
    expect(await file.save()).toBe(true);
    expect(readFileSync(p("A/Road map.noter.html"), "utf8")).toContain("Written after");
    expect(existsSync(p("Plan.noter.html"))).toBe(false);
    await undoLastFileMove();
    expect(note.path).toBe(p("A/Plan.noter.html"));
  });

  test("a folder moved or renamed takes every open note in it along, not one beside it", async () => {
    const deep = await openNote(p("B/deep"), "Deep");
    const beside = await openNote(root, "B side");
    await moveFiles([p("B")], p("A"));
    expect(deep.path).toBe(p("A/B/deep/Deep.noter.html"));
    await renameFile(p("A/B"), "Bee", true);
    expect(deep.path).toBe(p("A/Bee/deep/Deep.noter.html"));
    expect(beside.path).toBe(p("B side.noter.html"));
  });

  test("the draft of unsaved changes names the new place", async () => {
    const note = await openNote(root, "Drafted");
    type(note, "Not saved");
    await flushDrafts();
    await moveFiles([p("Drafted.noter.html")], p("A"));
    await flushDrafts();
    expect(backend.callsTo("saveDraft").at(-1)).toMatchObject({ key: note.draftKey, path: p("A/Drafted.noter.html") });
    expect(note.dirty).toBe(true);
  });
});

describe("renaming", () => {
  test("a file keeps its ending; the same name does nothing; a failure says why", async () => {
    put("one.md");
    put("two.md");
    expect(await renameFile(p("one.md"), "One", false)).toBe(p("One.md"));
    expect(changes).toEqual([{ kind: "renamed", moves: [{ from: p("one.md"), to: p("One.md") }] }]);
    expect(await renameFile(p("One.md"), "One.md", false)).toBe(p("One.md"));
    expect(backend.callsTo("vaultRename")).toHaveLength(1);
    expect(await renameFile(p("One.md"), "two", false)).toBeNull();
    expect(toasts()).toContain("two.md already exists there.");
  });
});

describe("links to what moves", () => {
  test("Update links rewrites them; Cancel moves nothing", async () => {
    put("target.md");
    put("index.md", "[t](target.md)\n");
    let done = moveFiles([p("target.md")], p("A"));
    await until(topDialog, 2000, "the question about links");
    click(byText("Cancel", "button", topDialog()!));
    expect(await done).toEqual({ landed: [], clashes: [], failed: "" });
    expect(existsSync(p("target.md"))).toBe(true);
    expect(changes).toEqual([]);

    done = moveFiles([p("target.md")], p("A"));
    await until(topDialog, 2000, "the question about links");
    click(byText("Update links", "button", topDialog()!));
    await done;
    expect(readFileSync(p("index.md"), "utf8")).toBe("[t](A/target.md)\n");
  });
});

describe("cut and paste", () => {
  test("backing out of the question about links keeps what was cut; the paste after it moves it", async () => {
    put("target.md");
    put("index.md", "[t](target.md)\n");
    cutFiles([p("target.md")]);
    let done = pasteFiles(p("A"));
    await until(topDialog, 2000, "the question about links");
    click(byText("Cancel", "button", topDialog()!));
    await done;
    expect(isCutFile(p("target.md"))).toBe(true);
    done = pasteFiles(p("A"));
    await until(topDialog, 2000, "the question about links");
    click(byText("Move only", "button", topDialog()!));
    await done;
    expect(existsSync(p("A/target.md"))).toBe(true);
    expect(filesCut()).toBe(false);
  });

  test("what could not move stays cut; something cut meanwhile is not forgotten", async () => {
    for (const rel of ["one.md", "two.md", "A/two.md", "three.md"]) put(rel);
    cutFiles([p("one.md"), p("two.md")]);
    await pasteFiles(p("A"));
    expect(currentCut()).toEqual({ kind: "files", paths: [p("two.md")] });
    const held = hold("vaultMove");
    const done = pasteFiles(p("B"));
    await settle();
    cutFiles([p("three.md")]);
    held.release();
    await done;
    expect(currentCut()).toEqual({ kind: "files", paths: [p("three.md")] });
    clearCut();
  });
});

describe("making", () => {
  test("a folder or a note: the path it got, a number when the name is taken, null and why when it fails", async () => {
    expect(await makeFile("folder", root, "A")).toBe(p("A 2"));
    expect(await makeFile("note", p("A"), "Plan")).toBe(p("A/Plan.noter.html"));
    expect(changes).toEqual([
      { kind: "made", path: p("A 2"), what: "folder", into: root },
      { kind: "made", path: p("A/Plan.noter.html"), what: "note", into: p("A") },
    ]);
    expect(await makeFile("folder", "/elsewhere", "X")).toBeNull();
    expect(toasts()).toContain("That folder is not inside the vault.");
  });
});

describe("the Trash", () => {
  /** The desktop's Trash: the file is really gone from the vault. */
  const trash = () =>
    backend.on("vaultTrash", ({ path }: { path: string }) => {
      rmSync(path, { recursive: true });
      return { ok: true, message: "" };
    });

  test("a note open in a tab stays open, unsaved: closing it asks, and undoing its changes does not make it saved", async () => {
    const note = await openNote(p("B/deep"), "Plan");
    const kept = note.doc.pages[0]!.title;
    trash();
    expect(await trashFiles([p("B"), p("B/deep")])).toEqual([p("B")]);
    expect(note.path).toBeNull();
    expect(note.dirty).toBe(true);
    expect(toasts().some((text) => text.startsWith("Still open, now unsaved: Plan"))).toBe(true);
    type(note, "Changed");
    undo();
    expect(note.dirty).toBe(true);
    // Discard changes still goes back to what was saved, and it is still unsaved.
    type(note, "Changed");
    file.revert();
    expect(note.doc.pages[0]!.title).toBe(kept);
    expect(note.dirty).toBe(true);
    backend.on("confirmDiscard", () => ({ choice: "cancel" }));
    expect(await tabs.close(note.id)).toBe(false);
    expect(allNotes()).toContain(note);
  });

  test("Save asks where: the trashed file is not put back, nor one restored since written over", async () => {
    const note = await openNote(root, "Plan");
    trash();
    await trashFiles([note.path!]);
    // Restored from the Trash meanwhile.
    writeFileSync(p("Plan.noter.html"), "restored");
    type(note, "Mine");
    backend.on("saveFileAs", () => ({ cancelled: true, path: null, message: "" }));
    backend.on("pickFolder", () => ({ path: null }));
    void file.save();
    await settle();
    expect(backend.callsTo("saveFile").at(-1)).toMatchObject({ path: null });
    expect(readFileSync(p("Plan.noter.html"), "utf8")).toBe("restored");
    expect(note.dirty).toBe(true);
  });

  test("its draft is kept with no file, so it comes back after a restart", async () => {
    const note = await openNote(root, "Plan");
    trash();
    await trashFiles([note.path!]);
    await flushDrafts();
    expect(backend.callsTo("saveDraft").at(-1)).toMatchObject({ key: note.draftKey, path: null });
  });

  test("what could not be trashed says why, and its tab keeps its file", async () => {
    const note = await openNote(root, "Plan");
    backend.on("vaultTrash", () => ({ ok: false, message: "It is busy" }));
    expect(await trashFiles([note.path!])).toEqual([]);
    expect(toasts()).toContain("It is busy");
    expect(note.path).toBe(p("Plan.noter.html"));
    expect(note.dirty).toBe(false);
  });
});
