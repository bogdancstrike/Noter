import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { NoteEdit } from "../shared/replaceplan";
import { lastReplaceId, replaceInFiles, undoReplace, UNDO_ROOT, writeAtomic } from "./replacefiles";

/*
 * The edges of replace and undo on disk: files that cannot be read or
 * written, batches whose manifest or backups are damaged, and pruning.
 * Markdown edits are plain text changes, so the edits are written out
 * by hand here.
 */

let dir = "";
let undoRoot = "";
const locked: string[] = [];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "noter-replace-more-"));
  undoRoot = join(dir, ".undo");
});

afterEach(() => {
  locked.splice(0).forEach((path) => chmodSync(path, 0o755));
  rmSync(dir, { recursive: true, force: true });
});

/** An edit of a Markdown file's whole text: `before` becomes `after`. */
function edit(path: string, before: string, after: string): NoteEdit {
  return { note: { path, noteId: "" }, path, format: "md", title: "x", count: 1, changes: [{ loc: { path: ["$text"] }, before, after }] } as unknown as NoteEdit;
}

function md(name: string, text: string): string {
  const path = join(dir, name);
  writeFileSync(path, text);
  return path;
}

describe("replaceInFiles refuses", () => {
  test("a file named twice, a missing one, a folder, a note without a document, and skips edits without a path or change", () => {
    const a = md("a.md", "old");
    const folder = join(dir, "folder.noter.html");
    mkdirSync(folder);
    const notNote = md("plain.noter.html", "<p>no document</p>");
    const result = replaceInFiles(
      [
        edit(a, "old", "new"),
        edit(a, "old", "newer"),
        edit(join(dir, "gone.md"), "x", "y"),
        { ...edit(folder, "x", "y"), format: "doc" } as NoteEdit,
        { ...edit(notNote, "x", "y"), format: "doc" } as NoteEdit,
        { ...edit(a, "x", "y"), path: null } as unknown as NoteEdit,
      ],
      "test",
      undoRoot,
    );
    expect(result.applied.map((entry) => entry.path)).toEqual([a]);
    expect(readFileSync(a, "utf8")).toBe("new");
    const reasons = Object.fromEntries(result.refused.map((entry) => [entry.path, entry.reason]));
    expect(reasons[a]).toBe("The file was named twice in one replace.");
    expect(reasons[join(dir, "gone.md")]).toBe("The file is no longer there.");
    expect(reasons[folder]).toMatch(/EISDIR|directory/i);
    expect(reasons[notNote]).toBe("The file does not carry a Noter document.");
  });

  test("Markdown whose text moved on since the preview", () => {
    const a = md("a.md", "something else entirely");
    const result = replaceInFiles([edit(a, "old", "new")], "test", undoRoot);
    expect(result.refused[0]!.reason).toBe("The file's text is not what the preview read.");
  });

  test("an edit that changes nothing writes nothing and leaves no batch", () => {
    const a = md("a.md", "same");
    const result = replaceInFiles([edit(a, "same", "same")], "test", undoRoot);
    expect(result).toEqual({ id: null, applied: [], refused: [] });
    expect(existsSync(undoRoot)).toBe(false);
  });

  test("a file in a folder that cannot be written is refused, and its empty batch removed", () => {
    const shut = join(dir, "shut");
    mkdirSync(shut);
    const a = join(shut, "a.md");
    writeFileSync(a, "old");
    chmodSync(shut, 0o555);
    locked.push(shut);
    const result = replaceInFiles([edit(a, "old", "new")], "test", undoRoot);
    expect(result.id).toBeNull();
    expect(result.applied).toEqual([]);
    expect(result.refused[0]!.reason).toMatch(/EACCES|permission/i);
    expect(readFileSync(a, "utf8")).toBe("old");
    expect(readdirSync(undoRoot)).toEqual([]);
  });

  test("the default undo folder is in the per-user cache", () => {
    expect(UNDO_ROOT.endsWith(join(".cache", "noter", "replace-undo"))).toBe(true);
  });
});

describe("undoReplace", () => {
  test("nothing to undo, a bad id, a damaged manifest", () => {
    expect(lastReplaceId(undoRoot)).toBeNull();
    expect(undoReplace(undefined, undoRoot).message).toBe("There is no replace to undo.");
    expect(undoReplace("../etc", undoRoot).ok).toBe(false);
    mkdirSync(join(undoRoot, "20260101-000000-bad"), { recursive: true });
    writeFileSync(join(undoRoot, "20260101-000000-bad", "manifest.json"), "{ not json");
    expect(lastReplaceId(undoRoot)).toBeNull();
    expect(undoReplace("20260101-000000-bad", undoRoot).message).toBe("There is no replace to undo.");
  });

  test("a missing backup, a vanished file and a file that cannot be written back are reported; the rest restored", () => {
    const a = md("a.md", "old");
    const b = md("b.md", "old");
    const c = md("c.md", "old");
    const shut = join(dir, "shut");
    mkdirSync(shut);
    const d = join(shut, "d.md");
    writeFileSync(d, "old");
    const e = md("e.md", "old");
    const result = replaceInFiles([a, b, c, d, e].map((path) => edit(path, "old", "new")), "test", undoRoot);
    expect(result.applied).toHaveLength(5);
    const batch = join(undoRoot, result.id!);

    rmSync(join(batch, "1-a.md"));
    rmSync(b);
    chmodSync(shut, 0o555);
    locked.push(shut);

    const undone = undoReplace(null, undoRoot);
    expect(undone.ok).toBe(true);
    expect(undone.restored).toEqual([c, e]);
    const reasons = Object.fromEntries(undone.refused.map((entry) => [entry.path, entry.reason]));
    expect(reasons[a]).toBe("Its backup is missing.");
    expect(reasons[b]).toBe(`It is no longer there; its backup is kept at ${join(batch, "2-b.md")}.`);
    expect(reasons[d]).toMatch(/EACCES|permission/i);
    expect(undone.message).toBe("Restored 2 files; 3 could not be restored.");
    expect(readFileSync(c, "utf8")).toBe("old");
    expect(undoReplace(result.id, undoRoot).message).toBe("That replace was already undone.");
  });

  test("one file restored is said in the singular", () => {
    const a = md("a.md", "old");
    const result = replaceInFiles([edit(a, "old", "new")], "test", undoRoot);
    expect(undoReplace(result.id, undoRoot).message).toBe("Restored 1 file.");
  });
});

describe("keeping batches", () => {
  test("only the newest 30 batches are kept", () => {
    const a = md("a.md", "x0");
    for (let i = 0; i < 32; i += 1) {
      const result = replaceInFiles([edit(a, `x${i}`, `x${i + 1}`)], "test", undoRoot);
      expect(result.applied).toHaveLength(1);
      // Batch ids sort by time; same-second ids differ in their random tail.
      writeFileSync(join(undoRoot, result.id!, "order"), String(i));
    }
    expect(readdirSync(undoRoot)).toHaveLength(30);
  });
});

describe("writeAtomic", () => {
  test("a new file gets the default mode", () => {
    const path = join(dir, "new.md");
    writeAtomic(path, "hello");
    expect(readFileSync(path, "utf8")).toBe("hello");
    expect(statSync(path).mode & 0o777).toBe(0o644 & ~process.umask());
  });

  test("when the rename fails the temporary file is removed and the error passed on", () => {
    const target = join(dir, "occupied");
    mkdirSync(target);
    writeFileSync(join(target, "inside"), "x");
    expect(() => writeAtomic(target, "data")).toThrow();
    expect(readdirSync(dir).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });
});
