import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { emptyDoc, newPage, paragraph } from "../shared/document";
import { allMatchIds, noteEditOf, planDocReplace, planMarkdownReplace, type NoteEdit, type PlannedNote, type ReplaceSpec } from "../shared/replaceplan";
import { planFileMove } from "../shared/renameplan";
import { DEFAULT_OPTIONS } from "../shared/search";
import { fromHtml, toHtml } from "../shared/serialize";
import { lastReplaceId, replaceInFiles, undoReplace, writeAtomic } from "./replacefiles";
import { statSync } from "node:fs";

let dir = "";
let undoRoot = "";

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "noter-replace-"));
  undoRoot = join(dir, ".undo");
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const spec: ReplaceSpec = { query: "billing", replacement: "payments", options: { ...DEFAULT_OPTIONS }, preserveCase: true };

function writeNote(name: string, html: string[]): string {
  const doc = emptyDoc(name);
  doc.pages = [newPage("Billing", html.map((value) => paragraph(value)))];
  const path = join(dir, `${name}.noter.html`);
  writeFileSync(path, toHtml(doc));
  return path;
}

/** Plans a file as the Bun side does: from what is on disk now. */
function planFile(path: string): NoteEdit {
  const text = readFileSync(path, "utf8");
  const mtime = statSync(path).mtimeMs;
  const md = path.endsWith(".md");
  const fields = md ? planMarkdownReplace(text, spec) : planDocReplace(fromHtml(text)!, spec);
  if ("error" in fields) throw new Error(fields.error);
  const note: PlannedNote = { note: { path, noteId: "" }, path, mtime, format: md ? "md" : "doc", title: "x", open: false, fields, count: 0 };
  // Shipped over the RPC: no plan kept in memory.
  const shipped = JSON.parse(JSON.stringify(note)) as PlannedNote;
  return noteEditOf(shipped, allMatchIds(shipped), spec)!;
}

describe("replaceInFiles", () => {
  test("writes atomically, backs up, and undo restores the exact bytes", () => {
    const note = writeNote("Ops", ["The <b>billing</b> service", "Billing runs nightly"]);
    const md = join(dir, "readme.md");
    writeFileSync(md, "# Billing\n\nSee [billing](billing.md) and [[Billing]].\n");
    const originals = [readFileSync(note, "utf8"), readFileSync(md, "utf8")];

    const result = replaceInFiles([planFile(note), planFile(md)], "test", undoRoot);
    expect(result.refused).toEqual([]);
    expect(result.applied.map((entry) => entry.count)).toEqual([3, 2]);
    expect(result.id).not.toBeNull();

    const doc = fromHtml(readFileSync(note, "utf8"))!;
    expect(doc.pages[0]!.title).toBe("Payments");
    expect(doc.pages[0]!.blocks.map((block) => (block as { html: string }).html)).toEqual(["The <b>payments</b> service", "Payments runs nightly"]);
    // The link destination and the wikilink target are left alone.
    expect(readFileSync(md, "utf8")).toBe("# Payments\n\nSee [payments](billing.md) and [[Billing]].\n");
    // No temporary files left beside the notes.
    expect(readdirSync(dir).filter((name) => name.endsWith(".tmp"))).toEqual([]);
    // A backup per file and a manifest.
    const batch = join(undoRoot, result.id!);
    expect(readdirSync(batch).sort()).toEqual(["1-Ops.noter.html", "2-readme.md", "manifest.json"]);
    expect(lastReplaceId(undoRoot)).toBe(result.id);

    const undone = undoReplace(result.id, undoRoot);
    expect(undone.ok).toBe(true);
    expect(undone.restored).toHaveLength(2);
    expect([readFileSync(note, "utf8"), readFileSync(md, "utf8")]).toEqual(originals);
    expect(lastReplaceId(undoRoot)).toBeNull();
    expect(undoReplace(result.id, undoRoot).ok).toBe(false);
  });

  test("a file changed since the preview is refused and left alone", () => {
    const note = writeNote("Ops", ["billing"]);
    const edit = planFile(note);
    // Someone saves the note after the preview.
    const later = new Date(Date.now() + 5000);
    utimesSync(note, later, later);
    const before = readFileSync(note, "utf8");
    const result = replaceInFiles([edit], "test", undoRoot);
    expect(result.applied).toEqual([]);
    expect(result.refused[0]!.reason).toContain("changed since the preview");
    expect(readFileSync(note, "utf8")).toBe(before);
    expect(result.id).toBeNull();
  });

  test("a field that no longer holds what was planned refuses the file", () => {
    const note = writeNote("Ops", ["billing"]);
    const edit = planFile(note);
    edit.changes[edit.changes.length - 1]!.before = "something else";
    delete edit.mtime;
    const result = replaceInFiles([edit], "test", undoRoot);
    expect(result.applied).toEqual([]);
    expect(result.refused).toHaveLength(1);
  });

  test("undo leaves a file edited after the replace, and keeps its backup", () => {
    const md = join(dir, "a.md");
    writeFileSync(md, "billing\n");
    const result = replaceInFiles([planFile(md)], "test", undoRoot);
    writeFileSync(md, "payments, then more typing\n");
    const later = new Date(Date.now() + 5000);
    utimesSync(md, later, later);
    const undone = undoReplace(result.id, undoRoot);
    expect(undone.restored).toEqual([]);
    expect(undone.refused[0]!.reason).toContain("changed after the replace");
    expect(readFileSync(md, "utf8")).toBe("payments, then more typing\n");
    expect(existsSync(join(undoRoot, result.id!, "1-a.md"))).toBe(true);
  });

  test("a file move's link edits, applied after the move", () => {
    const target = join(dir, "Spec.md");
    writeFileSync(target, "# Spec\n");
    const linking = join(dir, "index.md");
    writeFileSync(linking, "See [the spec](Spec.md) and [[Spec]].\n");
    const sources = [linking, target].map((path) => ({ note: { path, noteId: "" }, path, mtime: statSync(path).mtimeMs, title: "x", markdown: readFileSync(path, "utf8") }));
    const moved = join(dir, "Design.md");
    const edits = planFileMove(sources, target, moved);
    expect(edits).toHaveLength(1);
    const result = replaceInFiles(edits, "rename", undoRoot);
    expect(result.applied).toHaveLength(1);
    expect(readFileSync(linking, "utf8")).toBe("See [the spec](Design.md) and [[Design]].\n");
  });

  test("writeAtomic keeps the mode and replaces in one step", () => {
    const path = join(dir, "x.md");
    writeFileSync(path, "a", { mode: 0o600 });
    writeAtomic(path, "b");
    expect(readFileSync(path, "utf8")).toBe("b");
    expect(statSync(path).mode & 0o777).toBe(0o600);
  });
});
