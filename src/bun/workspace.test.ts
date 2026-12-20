import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultPrint, newPage, paragraph } from "../shared/document";
import { toHtml } from "../shared/serialize";
import { DOC_VERSION, type DocPage, type NoterDoc } from "../shared/types";
import { pageNodeId, workspaceGraph } from "../shared/workspaceindex";
import { WorkspaceStore } from "./workspace";

const dirs: string[] = [];
function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), "noter-workspace-"));
  dirs.push(dir);
  return dir;
}
afterAll(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

function note(title: string, pages: DocPage[]): NoterDoc {
  return { version: DOC_VERSION, title, print: defaultPrint(), pages };
}

function put(path: string, text: string): void {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
}

describe("the workspace store", () => {
  test("reads each file once, then only what changed; drops what is gone", () => {
    const root = scratch();
    const pageA = newPage("Alpha page", [paragraph("hello world")]);
    put(join(root, "a.noter.html"), toHtml(note("A", [pageA])));
    put(join(root, "sub", "b.noter.html"), toHtml(note("B", [newPage("Beta page", [paragraph("[[A#Alpha page]]")])])));
    put(join(root, "sub", "c.md"), "# C\n\nLinks to [[Beta page]].\n");
    put(join(root, ".hidden", "x.noter.html"), toHtml(note("X", [newPage("Hidden")])));
    put(join(root, "templates", "t.noter.html"), toHtml(note("T", [newPage("Template")])));
    put(join(root, "picture.png"), "not a note");

    const store = new WorkspaceStore(() => ({ roots: [root], skip: [join(root, "templates")] }));
    const first = store.refresh()!;
    expect(first).toMatchObject({ files: 3, read: 3, unchanged: 0, removed: 0, failed: 0 });
    expect(store.entries().map((entry) => entry.title).sort()).toEqual(["A", "B", "c"]);

    const second = store.refresh()!;
    expect(second).toMatchObject({ files: 3, read: 0, unchanged: 3 });
    const built = store.workspace();
    expect(store.workspace()).toBe(built); // cached while nothing changes

    // Change one file (a new size and mtime): only it is read again.
    const bPath = join(root, "sub", "b.noter.html");
    put(bPath, toHtml(note("B2", [newPage("Beta page", [paragraph("changed, and longer than before")])])));
    utimesSync(bPath, new Date(), new Date(Date.now() + 5000));
    const third = store.refresh()!;
    expect(third).toMatchObject({ read: 1, unchanged: 2 });
    expect(store.workspace()).not.toBe(built);
    expect(store.entries().map((entry) => entry.title).sort()).toEqual(["A", "B2", "c"]);

    unlinkSync(join(root, "sub", "c.md"));
    expect(store.refresh()).toMatchObject({ files: 2, removed: 1, read: 0 });

    // A refresh younger than maxAge is reused.
    expect(store.refresh(60_000)).toBeNull();
  });

  test("Markdown [[links]] resolve to notes, and an open note stands in for its file", () => {
    const root = scratch();
    const alpha = newPage("Alpha page", [paragraph("hello")]);
    const aPath = join(root, "a.noter.html");
    put(aPath, toHtml(note("A", [alpha])));
    put(join(root, "m.md"), "Links to [[A#Alpha page]] and [[A]].\n");
    const store = new WorkspaceStore(() => ({ roots: [root] }));
    store.refresh();

    const fileKey = { path: aPath, noteId: "" };
    let ws = store.workspace();
    const target = pageNodeId(fileKey, alpha.id);
    expect(ws.inbound.get(target)).toBe(1);

    // The note is opened and edited in the view: a new page linking to the first one.
    const fresh = newPage("Fresh", [paragraph(`<a href="#${alpha.id}">back</a>`)]);
    const openKey = { path: aPath, noteId: "s1" };
    store.setOpen(openKey, note("A (edited)", [alpha, fresh]));
    expect(store.entries().filter((entry) => entry.path === aPath).map((entry) => entry.title)).toEqual(["A (edited)"]);
    ws = store.workspace();
    expect(ws.inbound.get(pageNodeId(openKey, alpha.id))).toBe(2);
    const graph = workspaceGraph(ws, { refs: [{ kind: "note", note: fileKey }], depth: 1, tags: false });
    expect(graph.nodes.map((node) => node.title).sort()).toEqual(["Alpha page", "Fresh", "m"]);

    // Closed: the file's copy is back.
    store.keepOpen([]);
    expect(store.entries().map((entry) => entry.title).sort()).toEqual(["A", "m"]);
  });
});

describe("the index kept on disk", () => {
  const searchable = (store: WorkspaceStore, word: string) =>
    store.records().filter((record) => record.index.words.length && record.units.some((unit) => unit.text.includes(word))).map((record) => record.outline.title);

  test("a new store reads the index back: only changed files are read again, deleted ones dropped", async () => {
    const root = scratch();
    const cache = scratch();
    for (let i = 0; i < 40; i += 1) put(join(root, `d${i % 3}`, `n${i}.md`), `# N${i}\n\nword${i} shared text`);
    put(join(root, "a.noter.html"), toHtml(note("A", [newPage("Alpha", [paragraph("alpha words")])])));
    const first = new WorkspaceStore(() => ({ roots: [root] }), undefined, cache);
    expect(first.refresh()).toMatchObject({ files: 41, read: 41 });
    await first.flush();

    const again = new WorkspaceStore(() => ({ roots: [root] }), undefined, cache);
    expect(again.refresh()).toMatchObject({ files: 41, read: 0, unchanged: 41 });
    expect(searchable(again, "alpha words")).toEqual(["A"]);
    expect(again.workspace().entries.length).toBe(41);
    expect(again.workspace().edges.length).toBe(0);

    put(join(root, "d0", "n0.md"), "# N0\n\nchanged since, and longer");
    unlinkSync(join(root, "d1", "n1.md"));
    expect(again.refresh()).toMatchObject({ files: 40, read: 1, removed: 1 });
    await again.flush();

    const third = new WorkspaceStore(() => ({ roots: [root] }), undefined, cache);
    expect(third.refresh()).toMatchObject({ files: 40, read: 0, unchanged: 40 });
    expect(searchable(third, "changed since")).toEqual(["n0"]);
  });

  test("a shard written by another build is ignored: its notes are read again", async () => {
    const root = scratch();
    const cache = scratch();
    for (let i = 0; i < 10; i += 1) put(join(root, `n${i}.md`), `# N${i}`);
    const first = new WorkspaceStore(() => ({ roots: [root] }), undefined, cache);
    first.refresh();
    await first.flush();
    const { readdirSync, readFileSync } = await import("node:fs");
    for (const name of readdirSync(cache)) {
      const shard = JSON.parse(readFileSync(join(cache, name), "utf8"));
      writeFileSync(join(cache, name), JSON.stringify({ ...shard, stamp: "older build" }));
    }
    writeFileSync(join(cache, "workspace-0.json"), "{ broken");
    const again = new WorkspaceStore(() => ({ roots: [root] }), undefined, cache);
    expect(again.refresh()).toMatchObject({ files: 10, read: 10 });
  });

  test("an async refresh is shared by its callers, matches the sync one, and the request's own refresh reuses it", async () => {
    const root = scratch();
    for (let i = 0; i < 60; i += 1) put(join(root, `n${i}.md`), `# N${i}\n\n[[N${(i + 1) % 60}]] text ${i}`);
    const store = new WorkspaceStore(() => ({ roots: [root] }));
    const [one, two] = await Promise.all([store.refreshAsync(), store.refreshAsync()]);
    expect(one).toBe(two);
    expect(one).toMatchObject({ files: 60, read: 60 });
    // In the same turn, the sync refresh of the request is skipped …
    expect(store.refresh()).toBeNull();
    // … and in the next one it walks the disk again.
    await new Promise((done) => setTimeout(done, 1));
    expect(store.refresh()).toMatchObject({ files: 60, read: 0, unchanged: 60 });

    const sync = new WorkspaceStore(() => ({ roots: [root] }));
    sync.refresh();
    expect(store.workspace().entries.map((e) => e.title).sort()).toEqual(sync.workspace().entries.map((e) => e.title).sort());
    expect(store.workspace().edges.length).toBe(sync.workspace().edges.length);
    expect(store.workspace().edges.length).toBe(60);
    expect(store.refreshAsync(60_000)).resolves.toBeNull();
  });
});
