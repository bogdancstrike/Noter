/**
 * Replace across notes (replaceacross.ts) beyond the Find dialog's happy
 * path (findinnotes.test.ts): scopes of folders and items, planning that
 * fails, edits refused (closed notes, changed notes, a failing disk),
 * and the way back (undo after typing, a closed note, a batch from disk
 * only, a failing undo).
 */
import { afterEach, beforeAll, expect, test } from "bun:test";
import { $, $$, backend, boot, click, settle, until } from "../../test/app";
import { closeAllDialogs, openPageWith, toasts } from "../../test/helpers/blockviews";
import { DEFAULT_OPTIONS } from "../shared/search";
import { emptyDoc, newPage, paragraph } from "../shared/document";
import type { NoteEdit } from "../shared/replaceplan";
import {
  applyEdits,
  canUndoReplace,
  openNotesInScope,
  previewReplace,
  scopeReachesDisk,
  undoLastReplace,
} from "./replaceacross";
import { activeNote, allNotes, edit, file, state, tabs } from "./state";

beforeAll(boot);
afterEach(async () => {
  closeAllDialogs();
  for (const el of $$("#toasts .toast")) el.remove();
  backend.reset();
  await settle(1);
});

const spec = (query: string, replacement: string) => ({ query, options: { ...DEFAULT_OPTIONS }, replacement });

function blockHtml(pageId: string): string {
  const page = state.doc.pages.find((entry) => entry.id === pageId)!;
  return page.blocks.map((block) => ("html" in block ? block.html : "")).join("|");
}

/** An edit of the first paragraph of `pageId` in the active note. */
function editOf(pageId: string, before: string, after: string, noteId = activeNote().id): NoteEdit {
  const page = state.doc.pages.find((entry) => entry.id === pageId)!;
  return {
    note: { path: null, noteId },
    path: null,
    format: "doc",
    title: "This note",
    count: 1,
    changes: [{ loc: { pageId, blockId: page.blocks[0]!.id, path: ["html"] }, before, after }],
  };
}

async function latestToast(match: string): Promise<string> {
  return until(() => toasts().findLast((text) => text.includes(match)), 3000, `a toast with ${match}`);
}

test("which notes a scope covers, and whether it reaches the disk", async () => {
  const page = await openPageWith([paragraph("a scoped kiwi")], "Scoped");
  const note = { path: activeNote().path, noteId: activeNote().id };
  expect(scopeReachesDisk({ scope: "everywhere" })).toBe(true);
  expect(scopeReachesDisk({ scope: "open" })).toBe(false);
  expect(scopeReachesDisk({ scope: "folder", refs: [] })).toBe(false);
  expect(scopeReachesDisk({ scope: "refs", refs: [{ kind: "page", note, pageId: page.id }] })).toBe(true);

  expect(openNotesInScope({ scope: "refs" }, null)).toEqual([]);
  const one = openNotesInScope({ scope: "refs", refs: [{ kind: "page", note, pageId: page.id }] }, null);
  expect(one.length).toBe(1);
  expect([...one[0]!.pageIds!]).toEqual([page.id]);
  // The whole note: every page, given as null.
  const whole = openNotesInScope({ scope: "refs", refs: [{ kind: "note", note }] }, null);
  expect(whole[0]!.pageIds).toBeNull();
  // A mask that leaves the note out.
  expect(openNotesInScope({ scope: "refs", refs: [{ kind: "note", note }] }, { include: ["nothing-like-this"], exclude: [] })).toEqual([]);
  expect(openNotesInScope({ scope: "open" }, { include: ["nothing-like-this"], exclude: [] })).toEqual([]);
  // This page: only the page in front.
  const front = openNotesInScope({ scope: "page" }, null);
  expect(front.length).toBe(1);
  expect([...front[0]!.pageIds!]).toEqual([page.id]);
});

test("the preview explains what cannot be planned", async () => {
  await openPageWith([paragraph("an emu")], "Emu");
  await previewReplace(spec("zzznothing", "x"), { scope: "open" }, null);
  expect(await latestToast("Nothing to replace")).toContain("diagrams, plans and timelines");

  await previewReplace({ query: "emu(", options: { ...DEFAULT_OPTIONS, regex: true }, replacement: "x" }, { scope: "open" }, null);
  expect(toasts().length).toBe(2);

  backend.on("planReplaceInFiles", () => {
    throw new Error("disk gone");
  });
  await previewReplace(spec("emu", "rhea"), { scope: "everywhere" }, null);
  expect(await latestToast("Could not plan the replace")).toContain("disk gone");

  backend.on("planReplaceInFiles", () => ({ notes: [], truncated: false, fileCount: 0, error: "Too many files" }));
  await previewReplace(spec("emu", "rhea"), { scope: "everywhere" }, null);
  await latestToast("Too many files");
  backend.on("planReplaceInFiles", () => {
    throw "plain failure";
  });
  await previewReplace(spec("emu", "rhea"), { scope: "everywhere" }, null);
  await latestToast("plain failure");

  backend.on("planReplaceInFiles", () => ({ notes: [], truncated: false, fileCount: 2, gaveUp: ["/v/Slow.md"] }));
  await previewReplace(spec("zzznothing", "x"), { scope: "everywhere" }, null);
  await latestToast("The pattern is slow; 1 note was not searched to the end: Slow.md");
  await previewReplace(spec("emu", "rhea"), { scope: "everywhere" }, null);
  await until(() => document.querySelector(".rep__summary"), 2000, "the preview");
  expect($(".fin__problem").textContent).toBe("The pattern is slow; 1 note was not searched to the end: Slow.md");
});

test("a cut plan says so; a match in a folder scope; the replacement can be empty; preserve case and links are named", async () => {
  await openPageWith([paragraph("a Quoll and a quoll")], "Quoll");
  const note = { path: activeNote().path, noteId: activeNote().id };
  backend.on("planReplaceInFiles", () => ({ notes: [], truncated: true, fileCount: 3 }));
  await previewReplace(
    { query: "quoll", options: { ...DEFAULT_OPTIONS }, replacement: "", preserveCase: true, includeLinks: true },
    { scope: "refs", refs: [{ kind: "note", note }] },
    null,
  );
  await until(() => document.querySelector(".rep__summary"), 2000, "the preview");
  expect($(".rep__summary").textContent).toContain("the first matches only");
  expect($(".rep__what").textContent).toContain("(nothing)");
  expect($(".rep__what").textContent).toContain("preserving case");
  expect($(".rep__what").textContent).toContain("link targets too");
  expect(backend.callsTo("planReplaceInFiles")[0].refs).toEqual([{ kind: "note", note }]);
});

test("apply: an open note changes as one undo step; Undo after typing puts back just the changed words", async () => {
  const page = await openPageWith([paragraph("the potoroo sleeps")], "Potoroo");
  const report = await applyEdits([editOf(page.id, "the potoroo sleeps", "the bettong sleeps")], "Replace potoroo");
  expect(report).toEqual({ count: 1, notes: 1, refused: [] });
  expect(blockHtml(page.id)).toBe("the bettong sleeps");
  expect(canUndoReplace()).toBe(true);
  expect(await latestToast("Replaced")).toContain("Undo");
  // Typing since: the undo writes the field back rather than stepping history.
  edit((doc) => void doc.pages.find((entry) => entry.id === page.id)!.blocks.push(paragraph("typed since")), "doc");
  await undoLastReplace();
  expect(blockHtml(page.id)).toBe("the potoroo sleeps|typed since");
  expect(await latestToast("Undone")).toContain("Replaced");
  expect(canUndoReplace()).toBe(false);
});

test("apply refuses changed notes and notes no longer open; the undo reports a field edited since", async () => {
  const page = await openPageWith([paragraph("a bandicoot")], "Bandicoot");
  const report = await applyEdits(
    [
      editOf(page.id, "not what it says", "x"),
      { ...editOf(page.id, "a", "b", "gone-note"), title: "Closed note" },
    ],
    "Two refusals",
  );
  expect(report.count).toBe(0);
  expect(report.refused.map((item) => item.reason)).toEqual(["It changed since the preview.", "It is no longer open."]);
  expect(await latestToast("Skipped 2")).toContain("Closed note: It is no longer open.");
  expect(toasts().join(" ")).not.toContain("Nothing was changed");

  // Nothing at all: says so.
  await applyEdits([], "Nothing");
  await latestToast("Nothing was changed.");

  // Applied, then the words edited by hand: the undo cannot put them back.
  await applyEdits([editOf(page.id, "a bandicoot", "a bilby", activeNote().id)], "Bilby", "Renamed", "link");
  await latestToast("Renamed");
  edit((doc) => {
    const block = doc.pages.find((entry) => entry.id === page.id)!.blocks[0]!;
    if ("html" in block) block.html = "rewritten by hand";
  }, "doc");
  await undoLastReplace();
  expect(await latestToast("Not undone")).toContain("was edited since");
});

test("apply sends saved notes to the back end; its refusals and failures are listed, and more than three are cut", async () => {
  const files = (n: number): NoteEdit[] =>
    Array.from({ length: n }, (_, i) => ({
      note: { path: `/tmp/n${i}.noter.html`, noteId: "" },
      path: `/tmp/n${i}.noter.html`,
      format: "doc" as const,
      title: `File ${i}`,
      count: 2,
      changes: [],
    }));
  backend.on("replaceInFiles", ({ edits }: { edits: NoteEdit[] }) => ({
    id: "batch-1",
    applied: [{ path: edits[0]!.path, count: 2 }],
    refused: edits.slice(1).map((item) => ({ path: item.path, reason: "changed on disk" })),
  }));
  const report = await applyEdits(files(5), "Five files");
  expect(report.count).toBe(2);
  expect(report.notes).toBe(1);
  expect(report.refused.length).toBe(4);
  expect(await latestToast("Skipped 4")).toMatch(/File 1: changed on disk.* …$/);
  expect(toasts().some((text) => text.includes("4 skipped"))).toBe(true);
  // A refusal for a path the edits do not name is listed by its path.
  backend.on("replaceInFiles", () => ({ id: null, applied: [], refused: [{ path: "/tmp/other.noter.html", reason: "locked" }] }));
  await applyEdits(files(1), "Odd");
  await latestToast("/tmp/other.noter.html: locked");

  backend.on("replaceInFiles", () => {
    throw new Error("the disk is busy");
  });
  const failed = await applyEdits(files(2), "Failing");
  expect(failed.refused).toEqual([{ title: "2 saved notes", reason: "the disk is busy" }]);
  backend.on("replaceInFiles", () => {
    throw "odd";
  });
  expect((await applyEdits(files(1), "Failing")).refused).toEqual([{ title: "1 saved note", reason: "odd" }]);

  // Undo of the batch: the back end restores the files, reports what it could not.
  backend.on("replaceInFiles", () => ({ id: "batch-2", applied: [{ path: "/tmp/n0.noter.html", count: 2 }], refused: [] }));
  await applyEdits(files(1), "Batch");
  backend.on("undoReplace", ({ id }: { id: string }) => ({ ok: true, restored: [id], refused: [{ path: "/a/b/kept.noter.html", reason: "edited" }], message: "" }));
  await undoLastReplace();
  expect(await latestToast("Not undone")).toContain("kept.noter.html: edited");
  expect(backend.callsTo("undoReplace")[0]).toEqual({ id: "batch-2" });
});

test("Undo with nothing remembered offers the newest batch on disk, or says there is none", async () => {
  // Leave nothing remembered from this session.
  while (canUndoReplace()) {
    backend.on("undoReplace", () => ({ ok: true, restored: [], refused: [], message: "" }));
    await undoLastReplace();
  }
  for (const el of $$("#toasts .toast")) el.remove();
  backend.on("lastReplace", () => ({ id: null }));
  await undoLastReplace();
  await latestToast("There is no replace across notes to undo.");

  backend.on("lastReplace", () => ({ id: "old-batch" }));
  backend.on("undoReplace", () => ({ ok: true, restored: ["/x.noter.html", "/y.noter.html"], refused: [], message: "" }));
  await undoLastReplace();
  await latestToast("Undone: restored 2 files");
  backend.on("undoReplace", () => ({ ok: true, restored: ["/x.noter.html"], refused: [], message: "" }));
  await undoLastReplace();
  await latestToast("Undone: restored 1 file");

  backend.on("undoReplace", () => ({ ok: false, restored: [], refused: [], message: "The backup is gone." }));
  await undoLastReplace();
  expect(await latestToast("Not undone")).toContain("The backup is gone.");
  for (const el of $$("#toasts .toast")) el.remove();
  backend.on("undoReplace", () => {
    throw new Error("no answer");
  });
  await undoLastReplace();
  expect(await latestToast("Not undone")).toContain("no answer");
  backend.on("undoReplace", () => {
    throw "bare";
  });
  await undoLastReplace();
  expect(await latestToast("Undid 0 notes")).toContain("bare");
});

test("Undo reports a note closed since; the caret leaves the page first", async () => {
  const doc = emptyDoc("Closing note");
  doc.pages = [newPage("Only", [paragraph("a quokka")])];
  file.openDoc(doc);
  await settle(2);
  const id = activeNote().id;
  const pageId = activeNote().doc.pages[0]!.id;
  // A focused field is blurred before the change.
  const field = document.createElement("div");
  field.contentEditable = "true";
  document.body.appendChild(field);
  field.focus();
  await applyEdits([editOf(pageId, "a quokka", "a wallaby", id)], "Wallaby");
  field.remove();
  expect(JSON.stringify(activeNote().doc)).toContain("a wallaby");
  // Saved in place, then closed: nothing to ask.
  activeNote().past.length = 0;
  activeNote().dirty = false;
  await tabs.close(id);
  await settle(2);
  if (allNotes().some((note) => note.id === id)) {
    // A save prompt: say "don't save".
    const dont = $$("#modal-root button").find((el) => /don.t save|discard/i.test(el.textContent ?? ""));
    if (dont) click(dont);
    await until(() => !allNotes().some((note) => note.id === id), 2000, "the note to close");
  }
  await undoLastReplace();
  expect(await latestToast("Not undone")).toContain("Closing note was closed");
});
