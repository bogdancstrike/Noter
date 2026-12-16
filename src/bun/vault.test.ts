import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInVault, listVault, moveInVault, renameInVault, readMarkdownFile, readVaultFolder, writeCanvasFile, writeMarkdownVault } from "./vault";
import { diagramBlock, emptyDoc, newFolder, newPage, paragraph } from "../shared/document";
import { emptyDiagram, makeNode } from "../shared/diagram";

const dirs: string[] = [];
function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), "noter-vault-"));
  dirs.push(dir);
  return dir;
}
afterAll(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

function put(root: string, path: string, text: string | Uint8Array): void {
  const full = join(root, path);
  mkdirSync(join(full, ".."), { recursive: true });
  writeFileSync(full, text);
}

const PNG = new Uint8Array(Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
));

describe("reading a vault", () => {
  test("folders become directories, links resolve, pictures come in, hidden folders stay out", () => {
    const root = scratch();
    put(root, ".obsidian/app.json", "{}");
    put(root, ".git/HEAD", "ref");
    put(root, "Home.md", "See [[Alpha]], [[Spec|the spec]] and [[Ghost]].\n\n![[logo.png]]\n");
    put(root, "Projects/Projects.md", "---\nkind: Project\nowner: Ana\n---\nAll projects.\n");
    put(root, "Projects/Alpha.md", "Alpha's own note.\n");
    put(root, "Projects/Alpha/Spec.md", "Back [[Home]].\n");
    put(root, "assets/logo.png", PNG);
    put(root, "Empty/readme.txt", "not a note");

    const { doc, stats } = readVaultFolder(root);
    expect(doc.pages.map((page) => [page.title, page.level, page.folderKind])).toEqual([
      ["Projects", 0, "Project"],
      ["Alpha", 1, "Folder"],
      ["Spec", 2, ""],
      ["Home", 0, ""],
    ]);
    expect(doc.pages[0]!.properties.map((p) => p.key)).toEqual(["owner"]);
    expect(stats.unresolved).toBe(1);
    expect(stats.pictures).toBe(1);
    const home = doc.pages[3]!;
    expect(home.blocks.map((block) => block.kind)).toEqual(["paragraph", "image"]);
    const html = home.blocks[0]!.kind === "paragraph" ? home.blocks[0]!.html : "";
    expect(html).toContain(`href="#${doc.pages[1]!.id}"`);
    expect(html).toContain(`>the spec</a>`);
    expect(html).toContain("[[Ghost]]");
  });

  test("a single file", () => {
    const root = scratch();
    put(root, "note.md", "---\ndue: 2025-01-01\n---\n# Title\n\nText\n");
    const doc = readMarkdownFile(join(root, "note.md"));
    expect(doc.title).toBe("note");
    expect(doc.pages[0]!.properties[0]!.type).toBe("date");
  });
});

describe("writing a vault", () => {
  test("tree to folders, folder notes, attachments, and back again", () => {
    const doc = emptyDoc("My Note");
    const project = newFolder("Plans", "Project", 0);
    const page = newPage("Spec", [paragraph(`Up to <a href="#${project.id}">Plans</a>`)], "content", 1);
    const drawing = newPage("Drawing", [diagramBlock({ ...emptyDiagram(), elements: [makeNode({ label: "A" })] }, "Flow")]);
    doc.pages = [project, page, drawing];

    const out = scratch();
    const result = writeMarkdownVault(doc, out);
    expect(result.folder).toBe(join(out, "My Note"));
    expect(readFileSync(join(out, "My Note/Plans/Plans.md"), "utf8")).toStartWith("---\nkind: Project\n---\n");
    expect(readFileSync(join(out, "My Note/Plans/Spec.md"), "utf8")).toBe("Up to [[Plans]]\n");
    expect(readFileSync(join(out, "My Note/Drawing.md"), "utf8")).toBe("![[Flow.svg]]\n");
    expect(existsSync(join(out, "My Note/attachments/Flow.svg"))).toBe(true);

    // Never over an existing folder.
    expect(writeMarkdownVault(doc, out).folder).toBe(join(out, "My Note 2"));

    const back = readVaultFolder(result.folder).doc;
    expect(back.pages.map((p) => [p.title, p.level, p.folderKind])).toEqual([
      ["Plans", 0, "Project"],
      ["Spec", 1, ""],
      ["Drawing", 0, ""],
    ]);
    expect(back.pages[2]!.blocks[0]!.kind).toBe("image");
  });

  test("a drawing as a canvas", () => {
    const doc = emptyDoc("C");
    doc.pages[0]!.blocks = [diagramBlock({ ...emptyDiagram(), elements: [makeNode({ label: "Box" })] })];
    const out = scratch();
    const path = writeCanvasFile(doc, undefined, join(out, "c.canvas"));
    expect(JSON.parse(readFileSync(path, "utf8")).nodes[0].text).toBe("Box");
  });
});

describe("the explorer", () => {
  test("lists notes and folders, creates inside the vault only", () => {
    const root = scratch();
    put(root, "a.noter.html", "<html></html>");
    put(root, "b.md", "x");
    put(root, "c.txt", "x");
    put(root, "sub/d.canvas", "{}");
    put(root, ".hidden/e.md", "x");
    const listing = listVault(root);
    expect(listing.tree.map((node) => [node.name, node.kind])).toEqual([
      ["sub", "folder"],
      ["a.noter.html", "note"],
      ["b.md", "markdown"],
    ]);
    expect(listing.tree[0]!.children!.map((node) => node.kind)).toEqual(["canvas"]);

    const made = createInVault(root, join(root, "sub"), "note", "New/idea");
    expect(made).toBe(join(root, "sub", "New-idea.noter.html"));
    expect(createInVault(root, join(root, "sub"), "note", "New/idea")).toBe(join(root, "sub", "New-idea 2.noter.html"));
    expect(() => createInVault(root, tmpdir(), "folder", "x")).toThrow();
  });
});

describe("moving within the vault", () => {
  test("moves files and folders, never overwriting and never into themselves", () => {
    const root = scratch();
    mkdirSync(join(root, "a", "inner"), { recursive: true });
    mkdirSync(join(root, "b"));
    writeFileSync(join(root, "note.md"), "# Note");
    writeFileSync(join(root, "b", "note.md"), "# Other");

    // A file into a folder, and back out to the root.
    const moved = moveInVault(root, join(root, "note.md"), join(root, "a"));
    expect(moved).toBe(join(root, "a", "note.md"));
    expect(existsSync(join(root, "note.md"))).toBe(false);
    expect(moveInVault(root, moved, root)).toBe(join(root, "note.md"));

    // Where it already is: nothing happens.
    expect(moveInVault(root, join(root, "note.md"), root)).toBe(join(root, "note.md"));

    // A name already taken there is refused, and both files stay.
    expect(() => moveInVault(root, join(root, "note.md"), join(root, "b"))).toThrow(/already has/);
    expect(readFileSync(join(root, "b", "note.md"), "utf8")).toBe("# Other");

    // A folder with what is inside it; never into itself or its own sub-folder.
    expect(() => moveInVault(root, join(root, "a"), join(root, "a", "inner"))).toThrow(/inside itself/);
    expect(() => moveInVault(root, join(root, "a"), join(root, "a"))).toThrow(/inside itself/);
    expect(moveInVault(root, join(root, "a"), join(root, "b"))).toBe(join(root, "b", "a"));
    expect(existsSync(join(root, "b", "a", "inner"))).toBe(true);

    // Nothing outside the vault, and not the vault itself.
    expect(() => moveInVault(root, join(root, "note.md"), tmpdir())).toThrow();
    expect(() => moveInVault(root, root, join(root, "b"))).toThrow();
  });
});

describe("renaming within the vault", () => {
  test("keeps the file's kind, never overwrites, stays inside", () => {
    const root = scratch();
    mkdirSync(join(root, "docs"));
    writeFileSync(join(root, "a.noter.html"), "x");
    writeFileSync(join(root, "b.noter.html"), "y");
    writeFileSync(join(root, "c.md"), "# C");

    expect(renameInVault(root, join(root, "a.noter.html"), "Plan")).toBe(join(root, "Plan.noter.html"));
    expect(renameInVault(root, join(root, "c.md"), "Notes")).toBe(join(root, "Notes.md"));
    expect(renameInVault(root, join(root, "docs"), "Design docs")).toBe(join(root, "Design docs"));
    expect(() => renameInVault(root, join(root, "Plan.noter.html"), "b")).toThrow(/already exists/);
    expect(readFileSync(join(root, "b.noter.html"), "utf8")).toBe("y");
    expect(() => renameInVault(root, join(root, "Plan.noter.html"), "  ")).toThrow();
    expect(() => renameInVault(root, root, "x")).toThrow();
  });
});
