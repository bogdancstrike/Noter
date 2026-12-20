import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { diagramBlock, emptyDoc, image, newPage, paragraph } from "../shared/document";
import { emptyDiagram, makeNode } from "../shared/diagram";
import { toHtml } from "../shared/serialize";
import { fileInfo } from "./files";
import {
  createInVault,
  exportTarget,
  isVaultSource,
  listVault,
  moveInVault,
  readCanvasFile,
  readForImport,
  readVaultFolder,
  readVaultSource,
  renameInVault,
  trashInVault,
  VAULT_FILE_LIMIT,
  VAULT_PICTURE_BUDGET,
  writeCanvasFile,
  writeMarkdownFile,
  writeMarkdownVault,
} from "./vault";

const dirs: string[] = [];
function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), "noter-vault-more-"));
  dirs.push(dir);
  return dir;
}
const locked: string[] = [];
afterAll(() => {
  for (const dir of locked) chmodSync(dir, 0o755);
  dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true }));
});

const realSpawnSync = Bun.spawnSync;
afterEach(() => {
  (Bun as { spawnSync: unknown }).spawnSync = realSpawnSync;
});

function put(root: string, path: string, text: string | Uint8Array): string {
  const full = join(root, path);
  mkdirSync(join(full, ".."), { recursive: true });
  writeFileSync(full, text);
  return full;
}

/** A folder nobody may list. */
function lockedDir(root: string, path: string): string {
  const full = join(root, path);
  mkdirSync(full, { recursive: true });
  writeFileSync(join(full, "inside.md"), "hidden");
  chmodSync(full, 0o000);
  locked.push(full);
  return full;
}

const PNG = new Uint8Array(Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
));
const CANVAS = JSON.stringify({ nodes: [{ id: "a", type: "text", text: "Box", x: 0, y: 0, width: 100, height: 60 }], edges: [] });

describe("what opens as a vault source", () => {
  test("Markdown, canvases and folders; not other files or missing paths", () => {
    const root = scratch();
    expect(isVaultSource(join(root, "x.MD"))).toBe(true);
    expect(isVaultSource(join(root, "x.canvas"))).toBe(true);
    expect(isVaultSource(root)).toBe(true);
    expect(isVaultSource(put(root, "a.txt", "x"))).toBe(false);
    expect(isVaultSource(join(root, "missing"))).toBe(false);
  });
});

describe("reading", () => {
  test("embeds: canvases, folder notes beside a folder, pictures out of budget or not pictures, and broken entries", () => {
    const root = scratch();
    put(root, "Board.canvas", CANVAS);
    put(root, "Broken.canvas", "{ not json");
    put(root, "Beta.md", "---\nkind: Area\n---\nBeta's folder note.\n");
    put(root, "Beta/Child.md", "In Beta.\n");
    put(root, "Embeds.md", [
      "![[Board.canvas]]",
      "",
      "![[Broken.canvas]]",
      "",
      "![[Nowhere.canvas]]",
      "",
      "![[huge.png]]",
      "",
      "![](notes.txt)",
      "",
      "![](#only-a-fragment)",
      "",
      "![](../../../../outside.png)",
      "",
      "![[logo.png|small]]",
    ].join("\n"));
    put(root, "notes.txt", "plain text");
    put(root, "assets/logo.png", PNG);
    const huge = put(root, "big/huge.png", "");
    truncateSync(huge, VAULT_PICTURE_BUDGET + 1);
    symlinkSync(join(root, "gone"), join(root, "dangling"));
    lockedDir(root, "Private");
    let deep = root;
    for (let i = 0; i < 14; i += 1) deep = join(deep, `d${i}`);
    put(deep, "deep.png", PNG);

    const { doc, stats } = readVaultFolder(root);
    const titles = doc.pages.map((page) => [page.title, page.level, page.folderKind ?? ""]);
    expect(titles).toContainEqual(["Beta", 0, "Area"]);
    expect(titles).toContainEqual(["Child", 1, ""]);
    expect(titles).toContainEqual(["Board", 0, ""]);
    // The broken canvas file is counted as missing, not a page.
    expect(titles.map((entry) => entry[0])).not.toContain("Broken");

    const embeds = doc.pages.find((page) => page.title === "Embeds")!;
    const kinds = embeds.blocks.map((block) => block.kind);
    expect(kinds.filter((kind) => kind === "diagram")).toHaveLength(1);
    expect(kinds.filter((kind) => kind === "image")).toHaveLength(1);
    expect(stats.pictures).toBe(1);
    // notes.txt (not a picture), the fragment, outside.png and the broken canvas.
    expect(stats.missing).toBeGreaterThanOrEqual(4);
    expect(doc.pages.find((page) => page.title === "Board")!.orientation).toBe("landscape");
  });

  test("an import has no file cap: every note is read, nothing left out", () => {
    const root = scratch();
    for (let i = 0; i < 2100; i += 1) put(root, `A/n${i}.md`, "x");
    put(root, "B.md", "B's folder note");
    put(root, "B/inner.md", "inside B");
    put(root, "zz.md", "last");
    put(root, "zz.canvas", CANVAS);
    const read = readVaultSource(root);
    // A and B folder pages, 2,100 notes in A, B's inner note, zz.md and zz.canvas.
    expect(read.doc.pages.length).toBe(2 + 2100 + 1 + 2);
    expect(read.doc.pages.map((page) => page.title)).toContain("B");
    expect(read.message).toMatch(/^Read noter-vault-more-\w+: 2105 pages, 2 folders\./);
    expect(read.message).not.toMatch(/left out/);
  });

  test("a folder with nothing to read is refused", () => {
    const root = scratch();
    put(root, "readme.txt", "x");
    expect(() => readVaultFolder(root)).toThrow("has no Markdown notes in it.");
  });

  test("readVaultSource: a Markdown file, a canvas and a folder, each remembered and described", () => {
    const root = scratch();
    const md = put(root, "Plan.md", "# Plan\n\n![[pic.png]]\n\n[[Other]] and [[Missing]]\n");
    put(root, "pic.png", PNG);
    put(root, "Other.md", "x");
    put(root, "Folder/Folder.md", "x");
    put(root, "Folder/Inner.md", "y");
    const canvas = put(root, "Map.canvas", CANVAS);

    const one = readVaultSource(md);
    expect(one.message).toBe("Opened Plan.md. Saving makes a Noter note; the Markdown is left as it is.");
    expect(one.doc.title).toBe("Plan");
    expect(fileInfo().recent[0]).toBe(md);

    const drawing = readVaultSource(canvas);
    expect(drawing.message).toBe("Opened Map.canvas as a drawing. Saving makes a Noter note.");
    expect(drawing.doc.pages[0]!.blocks[0]!.kind).toBe("diagram");
    expect(fileInfo().recent[0]).toBe(canvas);

    const folder = readVaultSource(root);
    expect(folder.message).toContain(": 5 pages, 1 folder, 1 picture, 1 link to missing notes.");
    expect(folder.message).toEndWith("Save it to keep it.");
  });

  test("readVaultSource counts in the plural", () => {
    const root = scratch();
    put(root, "A/A.md", "[[Nope]] [[Neither]]\n\n![[x.png]]\n\n![[y.png]]");
    put(root, "B/B.md", "![[p.png]]\n\n![[q.png]]");
    put(root, "p.png", PNG);
    put(root, "q.png", PNG);
    const { message } = readVaultSource(root);
    // The two missing pictures stay as `![[…]]` text, so they also count as links.
    expect(message).toContain(": 2 pages, 2 folders, 2 pictures, 4 links to missing notes, 2 embeds not found.");
  });

  test("readCanvasFile refuses what is not a canvas", () => {
    const root = scratch();
    expect(() => readCanvasFile(put(root, "bad.canvas", "[]"))).toThrow();
  });

  test("readForImport: notes by their embedded document, everything else as a vault source", () => {
    const root = scratch();
    const doc = emptyDoc("Saved");
    const saved = put(root, "saved.noter.html", toHtml(doc));
    expect(readForImport(saved)).toMatchObject({ message: "Imported saved.noter.html" });
    expect(readForImport(saved).doc.title).toBe("Saved");
    const plain = put(root, "plain.html", "<p>no note</p>");
    expect(() => readForImport(plain)).toThrow("plain.html does not carry a Noter document.");
    const md = put(root, "x.md", "hello");
    expect(readForImport(md)).toMatchObject({ message: "Imported x.md" });
  });
});

describe("writing", () => {
  test("pictures go to attachments as bytes; two pages of one name are linked by their path", () => {
    const doc = emptyDoc("Two");
    const a = newPage("A", [paragraph("a")], "content", 0);
    const aNotes = newPage("Notes", [image(`data:image/png;base64,${Buffer.from(PNG).toString("base64")}`, "dot")], "content", 1);
    const b = newPage("B", [paragraph("b")], "content", 0);
    const bNotes = newPage("Notes", [paragraph(`See <a href="#${aNotes.id}">the other</a>`)], "content", 1);
    doc.pages = [a, aNotes, b, bNotes];
    const out = scratch();
    const result = writeMarkdownVault(doc, out);
    expect(result.attachments).toBe(1);
    const attached = readFileSync(join(result.folder, "attachments", "dot.png"));
    expect(new Uint8Array(attached)).toEqual(PNG);
    expect(readFileSync(join(result.folder, "B", "Notes.md"), "utf8")).toContain("[[A/Notes|the other]]");
  });

  test("a branch exported on its own: its top page's folder is the export's folder, not one more inside it", () => {
    const doc = emptyDoc("Project");
    const top = newPage("Project", [paragraph("Project words")], "content", 0);
    const module = newPage("Module", [paragraph("Module words")], "content", 1);
    const deep = newPage("Deep", [paragraph("Deep words")], "content", 2);
    doc.pages = [top, module, deep];
    const out = scratch();
    const result = writeMarkdownVault(doc, out);
    expect(result.folder).toBe(join(out, "Project"));
    expect(readFileSync(join(out, "Project", "Project.md"), "utf8")).toContain("Project words");
    expect(readFileSync(join(out, "Project", "Module", "Deep.md"), "utf8")).toContain("Deep words");
    expect(existsSync(join(out, "Project", "Project", "Module"))).toBe(false);
    // A note whose one top page has another name keeps that page's folder.
    const other = emptyDoc("Notes");
    other.pages = [newPage("Project", [paragraph("p")], "content", 0), newPage("Module", [paragraph("m")], "content", 1)];
    const elsewhere = writeMarkdownVault(other, scratch());
    expect(existsSync(join(elsewhere.folder, "Project", "Module.md"))).toBe(true);
  });

  test("the whole note as one Markdown file", () => {
    const doc = emptyDoc("One");
    doc.pages = [newPage("First", [paragraph("Hello <b>world</b>")])];
    const out = scratch();
    const path = writeMarkdownFile(doc, join(out, "sub", "one.md"));
    expect(readFileSync(path, "utf8")).toContain("**world**");
  });

  test("a canvas export needs a drawing, and the one asked for", () => {
    const doc = emptyDoc("C");
    const first = diagramBlock({ ...emptyDiagram(), elements: [makeNode({ label: "First" })] });
    const second = diagramBlock({ ...emptyDiagram(), elements: [makeNode({ label: "Second" })] });
    doc.pages[0]!.blocks = [first, second];
    const out = scratch();
    const path = writeCanvasFile(doc, second.id, join(out, "c.canvas"));
    expect(JSON.parse(readFileSync(path, "utf8")).nodes[0].text).toBe("Second");
    expect(() => writeCanvasFile(emptyDoc("none"), undefined, join(out, "n.canvas"))).toThrow("This note has no drawing to export.");
  });

  test("exportTarget never names an existing file", () => {
    const out = scratch();
    expect(exportTarget(out, "Report.md", ".md")).toBe(join(out, "Report.md"));
    put(out, "Report.md", "x");
    expect(exportTarget(out, "Report.MD", ".md")).toBe(join(out, "Report 2.md"));
    expect(exportTarget(out, "", ".md")).toBe(join(out, "note.md"));
  });
});

describe("the explorer's listing", () => {
  test("a missing root; links, locked folders, very deep trees and links back up the tree", () => {
    const root = scratch();
    expect(listVault(join(root, "nope"))).toEqual({ root: join(root, "nope"), exists: false, tree: [], truncated: false });
    symlinkSync(join(root, "gone.md"), join(root, "dangling.md"));
    lockedDir(root, "Locked");
    let deep = root;
    for (let i = 0; i < 10; i += 1) deep = join(deep, `l${i}`);
    put(deep, "deep.md", "x");
    symlinkSync(root, join(root, "l0", "back"));
    const listing = listVault(root);
    expect(listing.truncated).toBe(false);
    expect(listing.tree.map((node) => node.name)).toEqual(["l0", "Locked"]);
    expect(listing.tree[1]!.children).toEqual([]);
    // Ten levels down, nothing cut off.
    let node = listing.tree[0]!;
    for (let i = 1; i < 10; i += 1) node = node.children!.find((child) => child.name === `l${i}`)!;
    expect(node.children!.map((child) => child.name)).toEqual(["deep.md"]);
    // The link back to the root is a folder listed empty, not a loop.
    expect(listing.tree[0]!.children!.find((child) => child.name === "back")).toMatchObject({ kind: "folder", children: [] });
  });

  test("no cap on entries; files that are not notes are left out", () => {
    const root = scratch();
    for (let i = 0; i < 5001; i += 1) writeFileSync(join(root, `n${i}.md`), "");
    writeFileSync(join(root, "picture.png"), "");
    const listing = listVault(root);
    expect(listing.truncated).toBe(false);
    expect(listing.tree).toHaveLength(5001);
    expect(listing.tree.slice(0, 3).map((node) => node.name)).toEqual(["n0.md", "n1.md", "n2.md"]);
  });

  test("new folders, and names that are taken", () => {
    const root = scratch();
    expect(createInVault(root, root, "folder", "")).toBe(join(root, "New folder"));
    expect(createInVault(root, root, "folder", "")).toBe(join(root, "New folder 2"));
    expect(createInVault(root, join(root, "made"), "note", "Plan.noter.html")).toBe(join(root, "made", "Plan.noter.html"));
    expect(createInVault(root, root, "note", "")).toBe(join(root, "Untitled note.noter.html"));
  });
});

describe("moving, renaming and deleting", () => {
  test("moving: the root, a vanished file, a target that is no folder, and moving in place", () => {
    const root = scratch();
    const file = put(root, "a.md", "x");
    put(root, "dir/b.md", "y");
    expect(() => moveInVault(root, root, join(root, "dir"))).toThrow("The vault folder itself cannot be moved.");
    expect(() => moveInVault(root, join(root, "gone.md"), join(root, "dir"))).toThrow("gone.md is no longer there.");
    expect(() => moveInVault(root, file, join(root, "dir", "b.md"))).toThrow("b.md is not a folder.");
    expect(moveInVault(root, file, root)).toBe(file);
  });

  test("renaming: the root, a vanished file, an empty name, the same name, a case change", () => {
    const root = scratch();
    const file = put(root, "Note.md", "x");
    expect(() => renameInVault(root, root, "x")).toThrow("Only files inside the vault can be renamed.");
    expect(() => renameInVault(root, join(root, "gone.md"), "x")).toThrow("gone.md is no longer there.");
    expect(() => renameInVault(root, file, "  ")).toThrow("The name cannot be empty.");
    expect(renameInVault(root, file, "Note")).toBe(file);
    expect(renameInVault(root, file, "NOTE")).toBe(join(root, "NOTE.md"));
    expect(existsSync(join(root, "NOTE.md"))).toBe(true);
  });

  test("delete goes to the Trash through gio, and is refused without one", () => {
    const root = scratch();
    const file = put(root, "old.md", "x");
    const calls: string[][] = [];
    (Bun as { spawnSync: unknown }).spawnSync = (command: string[]) => {
      calls.push(command);
      return { exitCode: 0, stderr: Buffer.from("") };
    };
    trashInVault(root, file);
    expect(calls).toEqual([["gio", "trash", "--", file]]);

    (Bun as { spawnSync: unknown }).spawnSync = () => ({ exitCode: 1, stderr: Buffer.from("Trash is full\n") });
    expect(() => trashInVault(root, file)).toThrow("Could not move old.md to the Trash: Trash is full.");
    (Bun as { spawnSync: unknown }).spawnSync = () => ({ exitCode: 2, stderr: Buffer.from("") });
    expect(() => trashInVault(root, file)).toThrow("Could not move old.md to the Trash.");
    (Bun as { spawnSync: unknown }).spawnSync = () => {
      throw new Error("ENOENT");
    };
    expect(() => trashInVault(root, file)).toThrow("No Trash is available here (gio was not found), so nothing was deleted.");

    expect(() => trashInVault(root, root)).toThrow("Only files inside the vault can be deleted.");
    expect(() => trashInVault(root, tmpdir())).toThrow("Only files inside the vault can be deleted.");
    expect(() => trashInVault(root, join(root, "gone.md"))).toThrow("gone.md is no longer there.");
  });
});
