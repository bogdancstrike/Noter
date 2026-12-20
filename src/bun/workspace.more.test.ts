import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultPrint, newPage, paragraph } from "../shared/document";
import { toHtml } from "../shared/serialize";
import { DOC_VERSION, type NoterDoc } from "../shared/types";
import { DEFAULT_LIMITS, isWorkspaceNote, readNoteFile, WorkspaceStore } from "./workspace";

const dirs: string[] = [];
const locked: string[] = [];
function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), "noter-workspace-more-"));
  dirs.push(dir);
  return dir;
}
afterAll(() => {
  locked.forEach((dir) => chmodSync(dir, 0o755));
  dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true }));
});

function doc(title: string, text = "words"): NoterDoc {
  return { version: DOC_VERSION, title, print: defaultPrint(), pages: [newPage(`${title} page`, [paragraph(text)])] };
}

function put(path: string, text: string): string {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
  return path;
}

describe("what the workspace reads", () => {
  test("notes and Markdown only", () => {
    expect(isWorkspaceNote("a.noter.html")).toBe(true);
    expect(isWorkspaceNote("a.MD")).toBe(true);
    expect(isWorkspaceNote("a.markdown")).toBe(true);
    expect(isWorkspaceNote("a.html")).toBe(false);
  });

  test("readNoteFile: Markdown as one page each, a note by its document, other HTML as nothing", () => {
    const root = scratch();
    const md = readNoteFile(put(join(root, "Ideas.markdown"), "# Ideas\n\nOne"));
    expect(md?.title).toBe("Ideas");
    expect(readNoteFile(put(join(root, "n.noter.html"), toHtml(doc("Note"))))?.title).toBe("Note");
    expect(readNoteFile(put(join(root, "x.noter.html"), "<p>no</p>"))).toBeNull();
  });
});

describe("walking", () => {
  test("follows linked folders, skips broken links and folders it may not read", () => {
    const root = scratch();
    const elsewhere = scratch();
    put(join(elsewhere, "linked.noter.html"), toHtml(doc("Linked")));
    symlinkSync(elsewhere, join(root, "link"));
    symlinkSync(join(root, "gone"), join(root, "broken"));
    const shut = join(root, "shut");
    put(join(shut, "inside.noter.html"), toHtml(doc("Inside")));
    chmodSync(shut, 0o000);
    locked.push(shut);
    put(join(root, "node_modules", "dep.md"), "x");
    const store = new WorkspaceStore(() => ({ roots: [root] }));
    expect(store.listFiles()).toEqual([join(root, "link", "linked.noter.html")]);
  });

  test("stops at the file limit and the depth limit; extra files count toward the limit", () => {
    const root = scratch();
    for (let i = 0; i < 5; i += 1) put(join(root, `n${i}.md`), "x");
    let deep = root;
    for (let i = 0; i < 4; i += 1) deep = join(deep, `d${i}`);
    put(join(deep, "deep.md"), "x");
    const extra = put(join(scratch(), "extra.md"), "x");

    const limited = new WorkspaceStore(() => ({ roots: [root], files: [extra, "/nope/image.png"] }), { ...DEFAULT_LIMITS, maxFiles: 3 });
    expect(limited.listFiles()).toHaveLength(3);
    expect(limited.listFiles()).not.toContain(extra);

    const shallow = new WorkspaceStore(() => ({ roots: [root], files: [extra] }), { ...DEFAULT_LIMITS, maxDepth: 2 });
    const found = shallow.listFiles();
    expect(found).toContain(extra);
    expect(found).not.toContain(join(deep, "deep.md"));
    expect(found).toHaveLength(6);
  });

  test("by default there is no cap: every note at any depth is found", () => {
    const root = scratch();
    for (let i = 0; i < 2100; i += 1) put(join(root, `f${i % 7}`, `n${i}.md`), "x");
    let deep = root;
    for (let i = 0; i < 12; i += 1) deep = join(deep, `d${i}`);
    put(join(deep, "deep.md"), "x");
    const found = new WorkspaceStore(() => ({ roots: [root] })).listFiles();
    expect(found).toHaveLength(2101);
    expect(found).toContain(join(deep, "deep.md"));
  });

  test("a link back up the tree, and roots that overlap, are walked once", () => {
    const root = scratch();
    put(join(root, "a", "one.md"), "x");
    symlinkSync(root, join(root, "a", "loop"));
    const found = new WorkspaceStore(() => ({ roots: [root, join(root, "a")] })).listFiles();
    expect(found).toEqual([join(root, "a", "one.md")]);
  });
});

describe("refreshing", () => {
  test("a young refresh is reused; files too big, unreadable or not notes fail; a vanished extra file is dropped", () => {
    const root = scratch();
    put(join(root, "good.noter.html"), toHtml(doc("Good")));
    put(join(root, "big.md"), "x".repeat(600_000));
    put(join(root, "bad.noter.html"), "<p>not a note</p>");
    const extra = put(join(scratch(), "extra.md"), "# Extra");
    const files = [extra];
    const store = new WorkspaceStore(() => ({ roots: [root], files }), { ...DEFAULT_LIMITS, maxBytes: 500_000 });

    const first = store.refresh(60_000)!;
    expect(first).toMatchObject({ files: 2, read: 2, failed: 2, removed: 0 });
    // Within a minute of that, the same refresh is skipped.
    expect(store.refresh(60_000)).toBeNull();

    rmSync(extra);
    const second = store.refresh()!;
    expect(second.removed).toBe(1);
    expect(second.files).toBe(1);
    // Still listed but gone, and not known: nothing to drop.
    expect(store.refresh()!.removed).toBe(0);
    expect(store.records().map((record) => record.outline.title)).toEqual(["Good"]);
  });
});

describe("open notes", () => {
  test("setOpen needs an id; keepOpen lets go of closed tabs; note() finds the open copy first", () => {
    const root = scratch();
    const path = put(join(root, "a.noter.html"), toHtml(doc("On disk")));
    const store = new WorkspaceStore(() => ({ roots: [root] }));
    store.refresh();

    store.setOpen({ path, noteId: "" }, doc("ignored"));
    expect(store.entries()).toHaveLength(1);
    expect(store.note({ path, noteId: null as never })?.entry.path).toBe(path);
    expect(store.note({ path: null, noteId: "missing" })).toBeNull();

    store.setOpen({ path, noteId: "tab-1" }, doc("Live copy"));
    store.setOpen({ path: null, noteId: "tab-2" }, doc("Untitled"));
    expect(store.entries()).toHaveLength(2);
    expect(store.note({ path: null, noteId: "tab-1" })?.entry.title).toBe("Live copy");
    // The file is shadowed by its open copy: by path, the open copy answers.
    expect(store.note({ path, noteId: "other" })?.entry.title).toBe("Live copy");

    const before = store.workspace();
    expect(store.workspace()).toBe(before);
    store.keepOpen(["tab-1", "tab-2"]);
    expect(store.workspace()).toBe(before);
    store.keepOpen(["tab-2"]);
    expect(store.workspace()).not.toBe(before);
    expect(store.note({ path, noteId: "other" })?.entry.title).toBe("On disk");
    store.setOpen({ path: null, noteId: "tab-2" }, null);
    expect(store.entries()).toHaveLength(1);
  });

  test("an open note's file that is shadowed cannot be found by a path-only key from another note", () => {
    const root = scratch();
    const path = put(join(root, "a.noter.html"), toHtml(doc("Disk")));
    const store = new WorkspaceStore(() => ({ roots: [root] }));
    store.refresh();
    store.setOpen({ path, noteId: "tab-1" }, doc("Live"));
    // A key with another id and no path matches nothing.
    expect(store.note({ path: null, noteId: "tab-9" })).toBeNull();
  });
});
