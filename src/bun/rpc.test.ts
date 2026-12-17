/**
 * The RPC handlers kept beside their modules and spread into bun/index.ts:
 * vaultrpc.ts (Markdown vaults, JSON Canvas, the vault explorer),
 * workspacerpc.ts (the workspace index), replacerpc.ts (Replace across
 * notes and link-safe rename, on disk) and publishrpc.ts (static site).
 *
 * The library is the scratch home's ~/Noter (the default vault folder),
 * filled here with a few notes that link to one another.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { dialogs } from "../../test/fakes/electrobun-bun";
import { diagramBlock, emptyDoc, newPage, paragraph } from "../shared/document";
import { allMatchIds, noteEditOf, type ReplaceSpec } from "../shared/replaceplan";
import { toHtml } from "../shared/serialize";
import type { DocPage, NoterDoc } from "../shared/types";
import { library } from "./library";
import { publishHandlers } from "./publishrpc";
import { replaceHandlers } from "./replacerpc";
import { vaultHandlers } from "./vaultrpc";
import { workspaceHandlers } from "./workspacerpc";
import { updateSettings } from "./files";

const NOTER = join(homedir(), "Noter");
let scratch: string;

function note(title: string, pages: DocPage[]): NoterDoc {
  const doc = emptyDoc(title);
  doc.pages = pages;
  return doc;
}

const target = newPage("Target page", [paragraph("the zebra lives here")]);
const other = newPage("Other", [paragraph("zebra again")]);
const links = newPage("Links", [paragraph("see [[Target page]] and a zebra")]);
const ALPHA = join(NOTER, "alpha.noter.html");
const BETA = join(NOTER, "beta.noter.html");
const GAMMA = join(NOTER, "gamma.md");
const alphaKey = { path: ALPHA, noteId: "" };

function writeLibrary(): void {
  mkdirSync(NOTER, { recursive: true });
  writeFileSync(ALPHA, toHtml(note("Alpha", [structuredClone(target), structuredClone(other)])));
  writeFileSync(BETA, toHtml(note("Beta", [structuredClone(links)])));
  writeFileSync(GAMMA, "# Gamma\n\nA zebra in Markdown, and [[Target page]].\n");
}

beforeAll(() => {
  scratch = mkdtempSync(join(tmpdir(), "noter-rpc-"));
  writeLibrary();
});
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
afterEach(() => dialogs.reset());

const spec = (query: string, extra: Partial<ReplaceSpec> = {}): ReplaceSpec => ({ query, options: {} as ReplaceSpec["options"], replacement: "horse", ...extra });

describe("vault handlers", () => {
  test("each kind of vault source gets its own panel; a folder gets a folder panel", async () => {
    dialogs.open.push(["/x/a.md"], ["/x/b.canvas"], [""], ["/x/c.noter.html"], ["/x/folder"]);
    expect(await vaultHandlers.pickVaultSource({ kind: "markdown" })).toEqual({ path: "/x/a.md" });
    expect(await vaultHandlers.pickVaultSource({ kind: "canvas" })).toEqual({ path: "/x/b.canvas" });
    expect(await vaultHandlers.pickVaultSource({ kind: "note" })).toEqual({ path: null });
    expect(await vaultHandlers.pickVaultSource({ kind: "importable" })).toEqual({ path: "/x/c.noter.html" });
    expect(await vaultHandlers.pickVaultSource({ kind: "folder" })).toEqual({ path: "/x/folder" });
    const filters = dialogs.calls.map((entry) => (entry.options as { allowedFileTypes?: string }).allowedFileTypes ?? "");
    expect(filters[0]).toContain("md");
    expect(filters[1]).toContain("canvas");
    expect(filters[4]).toBe("");
    expect((dialogs.calls[4]!.options as { canChooseDirectory: boolean }).canChooseDirectory).toBe(true);
  });

  test("readForImport reads a note or Markdown, and says why it cannot", () => {
    expect(vaultHandlers.readForImport({ path: ALPHA })).toMatchObject({ doc: { title: "Alpha" }, message: "Imported alpha.noter.html" });
    expect(vaultHandlers.readForImport({ path: GAMMA }).message).toBe("Imported gamma.md");
    const bad = join(scratch, "bad.noter.html");
    writeFileSync(bad, "<p>not a note</p>");
    expect(vaultHandlers.readForImport({ path: bad })).toEqual({ doc: null, message: "bad.noter.html does not carry a Noter document." });
  });

  test("Markdown export: one file, or a vault folder (renamed when asked)", async () => {
    const folder = join(scratch, "md-out");
    mkdirSync(folder);
    const doc = note("Export me", [newPage("One", [paragraph("first")]), newPage("Two", [paragraph("second")])]);
    expect(await vaultHandlers.exportMarkdown({ doc, mode: "file", directory: folder })).toEqual({
      cancelled: false,
      path: null,
      message: "Exported Export me.md",
    });
    expect(readFileSync(join(folder, "Export me.md"), "utf8")).toContain("second");
    const typed = await vaultHandlers.exportMarkdown({ doc, mode: "file", directory: folder, filename: "Other.md" });
    expect(typed.message).toBe("Exported Other.md");

    const vault = await vaultHandlers.exportMarkdown({ doc, mode: "vault", directory: folder, filename: "Vault" });
    expect(vault.path).toBe(join(folder, "Vault"));
    expect(vault.message).toMatch(/^Exported \d+ Markdown files to Vault$/);

    const single = await vaultHandlers.exportMarkdown({ doc: note("Solo", [newPage("Only", [paragraph("x")])]), mode: "vault", directory: folder });
    expect(single.message).toBe("Exported 1 Markdown file to Solo");
  });

  test("Markdown export names the attachments it wrote", async () => {
    const folder = join(scratch, "md-attach");
    mkdirSync(folder);
    const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    const page = newPage("Pictures", [
      { ...paragraph(""), kind: "image", src: `data:image/png;base64,${png}`, alt: "dot", caption: "", width: 100, align: "center" } as never,
    ]);
    const twoPictures = note("Pics", [page, newPage("More", [{ ...(page.blocks[0] as object), id: "second" } as never])]);
    const one = await vaultHandlers.exportMarkdown({ doc: note("Pic", [page]), mode: "vault", directory: folder });
    expect(one.message).toMatch(/ and 1 attachment to Pic$/);
    const two = await vaultHandlers.exportMarkdown({ doc: twoPictures, mode: "vault", directory: folder });
    expect(two.message).toMatch(/ and 2 attachments to Pics$/);
  });

  test("exports ask for a folder; a cancel or a failure writes nothing", async () => {
    const doc = note("X", [newPage("P", [paragraph("x")])]);
    expect(await vaultHandlers.exportMarkdown({ doc, mode: "file" })).toEqual({ cancelled: true, path: null, message: "" });
    expect(await vaultHandlers.exportCanvas({ doc })).toEqual({ cancelled: true, path: null, message: "" });
    const blocker = join(scratch, "blocker");
    writeFileSync(blocker, "x");
    const failed = await vaultHandlers.exportMarkdown({ doc, mode: "file", directory: join(blocker, "sub") });
    expect(failed.cancelled).toBe(true);
    expect(failed.message).not.toBe("");
  });

  test("a drawing exports as a JSON Canvas; a note without one says so", async () => {
    const folder = join(scratch, "canvas-out");
    const drawing = note("Board", [newPage("P", [diagramBlock()])]);
    const done = await vaultHandlers.exportCanvas({ doc: drawing, directory: folder });
    expect(done).toEqual({ cancelled: false, path: null, message: "Exported Board.canvas" });
    expect(JSON.parse(readFileSync(join(folder, "Board.canvas"), "utf8"))).toHaveProperty("nodes");
    const named = await vaultHandlers.exportCanvas({ doc: drawing, directory: folder, filename: "Named", blockId: drawing.pages[0]!.blocks[0]!.id });
    expect(named.message).toBe("Exported Named.canvas");
    expect(await vaultHandlers.exportCanvas({ doc: note("Plain", [newPage("P")]), directory: folder })).toEqual({
      cancelled: true,
      path: null,
      message: "This note has no drawing to export.",
    });
  });

  test("the explorer lists the vault folder, or another folder asked for", () => {
    const listing = vaultHandlers.listVault({});
    expect(listing.root).toBe(NOTER);
    expect(listing.tree.map((node) => node.name)).toEqual(expect.arrayContaining(["alpha.noter.html", "beta.noter.html", "gamma.md"]));
    expect(vaultHandlers.listVault({ path: join(scratch, "nowhere") }).exists).toBe(false);
  });

  test("the explorer creates, moves, renames and trashes inside the vault only", () => {
    const folder = vaultHandlers.vaultCreate({ folder: NOTER, kind: "folder", name: "Projects" });
    expect(folder).toEqual({ path: join(NOTER, "Projects"), message: "Created the folder Projects" });
    const made = vaultHandlers.vaultCreate({ folder: join(NOTER, "Projects"), kind: "note", name: "Kickoff" });
    expect(made).toEqual({ path: join(NOTER, "Projects", "Kickoff.noter.html"), message: "Created Kickoff.noter.html" });
    expect(vaultHandlers.vaultCreate({ folder: scratch, kind: "note", name: "Out" })).toEqual({ path: null, message: "That folder is not inside the vault." });

    const moved = vaultHandlers.vaultMove({ path: made.path!, folder: NOTER });
    expect(moved).toEqual({ path: join(NOTER, "Kickoff.noter.html"), message: "Moved Kickoff.noter.html to Noter" });
    expect(vaultHandlers.vaultMove({ path: moved.path!, folder: scratch }).path).toBeNull();

    const renamed = vaultHandlers.vaultRename({ path: moved.path!, name: "Launch" });
    expect(renamed).toEqual({ path: join(NOTER, "Launch.noter.html"), message: "Renamed to Launch.noter.html" });
    expect(vaultHandlers.vaultRename({ path: renamed.path!, name: "  " })).toEqual({ path: null, message: "The name cannot be empty." });

    const spawnSync = Bun.spawnSync;
    const ran: string[][] = [];
    try {
      (Bun as { spawnSync: unknown }).spawnSync = (command: string[]) => {
        ran.push(command);
        return { exitCode: 0, stderr: Buffer.from("") };
      };
      expect(vaultHandlers.vaultTrash({ path: renamed.path! })).toEqual({ ok: true, message: "Moved Launch.noter.html to the Trash" });
      expect(ran[0]).toEqual(["gio", "trash", "--", renamed.path!]);
      expect(vaultHandlers.vaultTrash({ path: NOTER })).toEqual({ ok: false, message: "Only files inside the vault can be deleted." });
    } finally {
      (Bun as { spawnSync: unknown }).spawnSync = spawnSync;
    }
    rmSync(join(NOTER, "Projects"), { recursive: true, force: true });
    rmSync(renamed.path!, { force: true });
  });
});

describe("workspace handlers", () => {
  test("the graph links Beta and Gamma to Alpha's target page", () => {
    const graph = workspaceHandlers.workspaceGraph({ refs: [] });
    const titles = graph.nodes.map((node: { label?: string; title?: string }) => node.label ?? node.title);
    expect(titles).toEqual(expect.arrayContaining(["Target page", "Links"]));
    expect(graph.edges.length).toBeGreaterThanOrEqual(2);
  });

  test("stats, activity and page facts cover the library", () => {
    const stats = workspaceHandlers.workspaceStats({ refs: [] });
    expect(JSON.stringify(stats)).toContain("Target page");
    const activity = workspaceHandlers.workspaceActivity({});
    expect(activity.from).not.toBe("");
    const pages = workspaceHandlers.workspacePages({ refs: [] }).pages;
    expect(pages.map((page: { title: string }) => page.title)).toEqual(expect.arrayContaining(["Target page", "Other", "Links", "gamma"]));
    expect(workspaceHandlers.workspacePages({ refs: undefined as never }).pages.length).toBe(pages.length);
  });

  test("occurrences: links only, plain mentions too, a scope and a limit", () => {
    const where = { note: alphaKey, pageId: target.id };
    const linked = workspaceHandlers.workspaceOccurrences({ target: where });
    expect(linked.truncated).toBe(false);
    expect(linked.occurrences.map((item) => item.noteTitle).sort()).toEqual(["Beta", "gamma"]);
    const beta = linked.occurrences.find((item) => item.noteTitle === "Beta")!;
    expect(beta.pageTitle).toBe("Links");
    expect(JSON.stringify(beta.snippet)).toContain("Target page");

    const scoped = workspaceHandlers.workspaceOccurrences({ target: where, scope: [{ kind: "note", note: { path: BETA, noteId: "" } }] });
    expect(scoped.occurrences.map((item) => item.noteTitle)).toEqual(["Beta"]);
    const limited = workspaceHandlers.workspaceOccurrences({ target: where, text: true, limit: 1 });
    expect(limited).toMatchObject({ truncated: true });
    expect(limited.occurrences).toHaveLength(1);
  });

  test("text search over page text, everywhere or in a scope", () => {
    const all = workspaceHandlers.workspaceSearch({ query: "zebra" });
    expect(all.hits.length).toBe(4);
    const scoped = workspaceHandlers.workspaceSearch({ query: "zebra", refs: [{ kind: "note", note: alphaKey }], limit: 10 });
    expect(scoped.hits.length).toBe(2);
  });

  test("an open note's unsaved copy is what the index sees", () => {
    const live = note("Alpha", [newPage("Target page", [paragraph("unsaved quokka")])]);
    live.pages[0]!.id = target.id;
    expect(workspaceHandlers.workspaceUpdate({ note: { path: ALPHA, noteId: "tab1" }, doc: live, open: ["tab1"] })).toEqual({ ok: true });
    library.refresh(0);
    expect(workspaceHandlers.workspaceSearch({ query: "quokka" }).hits).toHaveLength(1);
    expect(workspaceHandlers.workspaceUpdate({ note: { path: ALPHA, noteId: "tab1" }, doc: null })).toEqual({ ok: true });
    library.refresh(0);
    expect(workspaceHandlers.workspaceSearch({ query: "quokka" }).hits).toHaveLength(0);
  });
});

describe("replace handlers", () => {
  test("the plan finds matches in notes and in Markdown, leaving out open notes and masked files", () => {
    const plan = replaceHandlers.planReplaceInFiles({ spec: spec("zebra"), exclude: [] });
    expect(plan.fileCount).toBe(3);
    expect(plan.notes.map((entry) => [entry.title, entry.format, entry.count]).sort()).toEqual([
      ["Alpha", "doc", 2],
      ["Beta", "doc", 1],
      ["gamma", "md", 1],
    ]);
    expect(plan.notes.every((entry) => entry.open === false && entry.mtime !== undefined)).toBe(true);

    const fewer = replaceHandlers.planReplaceInFiles({ spec: spec("zebra"), exclude: [BETA], mask: { include: ["*.md"], exclude: [] } as never });
    expect(fewer.notes.map((entry) => entry.title)).toEqual(["gamma"]);
    expect(replaceHandlers.planReplaceInFiles({ spec: spec("nothing-like-this"), exclude: [] }).notes).toEqual([]);
  });

  test("a scope of pages narrows the plan; part of a Markdown file is not replaceable", () => {
    const onePage = replaceHandlers.planReplaceInFiles({ spec: spec("zebra"), exclude: [], refs: [{ kind: "page", note: alphaKey, pageId: other.id }] });
    expect(onePage.notes).toHaveLength(1);
    expect(onePage.notes[0]!.count).toBe(1);
    const wholeNote = replaceHandlers.planReplaceInFiles({ spec: spec("zebra"), exclude: [], refs: [{ kind: "note", note: alphaKey }] });
    expect(wholeNote.notes[0]!.count).toBe(2);

    const gammaPage = replaceHandlers.planReplaceInFiles({ spec: spec("zebra"), exclude: [], refs: [{ kind: "note", note: { path: GAMMA, noteId: "" } }] });
    expect(gammaPage.notes.map((entry) => entry.title)).toEqual(["gamma"]);
  });

  test("a bad pattern is reported, not thrown", () => {
    const plan = replaceHandlers.planReplaceInFiles({ spec: spec("(", { options: { regex: true } as never }), exclude: [] });
    expect(plan.error).toBeTruthy();
  });

  test("a Markdown file that cannot be read is skipped", () => {
    library.refresh(0);
    chmodSync(GAMMA, 0o000);
    try {
      const plan = replaceHandlers.planReplaceInFiles({ spec: spec("zebra"), exclude: [] });
      expect(plan.notes.map((entry) => entry.title).sort()).toEqual(["Alpha", "Beta"]);
    } finally {
      chmodSync(GAMMA, 0o644);
    }
  });

  test("the plan stops at 5000 matches", () => {
    const many = join(NOTER, "many.noter.html");
    writeFileSync(many, toHtml(note("Many", [newPage("Lots", [paragraph("zebra ".repeat(5001))])])));
    try {
      const plan = replaceHandlers.planReplaceInFiles({ spec: spec("zebra"), exclude: [] });
      expect(plan.truncated).toBe(true);
    } finally {
      rmSync(many);
      library.refresh(0);
    }
  });

  test("replace, then undo, across files", () => {
    const s = spec("zebra");
    const plan = replaceHandlers.planReplaceInFiles({ spec: s, exclude: [] });
    const edits = plan.notes.map((entry) => noteEditOf(entry, allMatchIds(entry), s)!).filter(Boolean);
    const done = replaceHandlers.replaceInFiles({ edits, label: "zebra to horse" });
    expect(done.id).toBeTruthy();
    expect(done.applied.map((entry) => entry.path).sort()).toEqual([ALPHA, BETA, GAMMA].sort());
    expect(readFileSync(GAMMA, "utf8")).toContain("horse");
    expect(replaceHandlers.lastReplace()).toEqual({ id: done.id });

    const undone = replaceHandlers.undoReplace({ id: null });
    expect(undone.ok).toBe(true);
    expect(readFileSync(GAMMA, "utf8")).toContain("zebra");
    expect(replaceHandlers.undoReplace({}).ok).toBe(false);
    library.refresh(0);
  });

  test("renaming a page plans link edits in the notes that link to it (its own note is read too)", () => {
    const params = { kind: "page" as const, target: { note: alphaKey, pageId: target.id }, oldTitle: "Target page", newTitle: "Goal page", exclude: [] };
    const { edits } = replaceHandlers.planRenameInFiles(params);
    expect(edits.map((edit) => edit.path).sort()).toEqual([BETA, GAMMA].sort());
    expect(JSON.stringify(edits.find((edit) => edit.path === BETA))).toContain("[[Goal page]]");

    // With Beta open, only the rest is planned here.
    const rest = replaceHandlers.planRenameInFiles({ ...params, exclude: [BETA] });
    expect(rest.edits.map((edit) => edit.path)).toEqual([GAMMA]);
  });

  test("a [[link]] the index resolved elsewhere is still checked by its words", () => {
    const delta = join(NOTER, "delta.noter.html");
    writeFileSync(delta, toHtml(note("Delta", [newPage("Notes", [paragraph("see [[Other page that is nowhere]] and target page")])])));
    try {
      const { edits } = replaceHandlers.planRenameInFiles({
        kind: "page",
        target: { note: alphaKey, pageId: target.id },
        oldTitle: "Other page that is nowhere",
        newTitle: "Renamed",
        exclude: [ALPHA],
      });
      expect(edits.map((edit) => edit.path)).toEqual([delta]);
      expect(edits[0]!.changes[0]!.after).toBe("see [[Renamed]] and target page");
    } finally {
      rmSync(delta);
      library.refresh(0);
    }
  });

  test("moving a note file rewrites the links that name it", () => {
    writeFileSync(join(NOTER, "linker.md"), "Points at [[alpha]].\n");
    try {
      const { edits } = replaceHandlers.planRenameInFiles({ kind: "files", moves: [{ from: ALPHA, to: join(NOTER, "omega.noter.html") }], exclude: [] });
      expect(JSON.stringify(edits)).toContain("omega");
    } finally {
      rmSync(join(NOTER, "linker.md"));
      library.refresh(0);
    }
  });
});

describe("publish handler", () => {
  test("writes the site into the folder given or picked; a cancel writes nothing", async () => {
    const folder = join(scratch, "site");
    const files = [{ path: "index.html", content: "<h1>Hi</h1>" }];
    const result = await publishHandlers.publishSite({ files, folder });
    expect(result).toMatchObject({ cancelled: false, folder, files: 1 });
    expect(readFileSync(join(folder, "index.html"), "utf8")).toBe("<h1>Hi</h1>");

    const picked = join(scratch, "site2");
    dialogs.open.push([picked]);
    expect((await publishHandlers.publishSite({ files: "nonsense" as never })).files).toBe(0);
    expect(await publishHandlers.publishSite({ files })).toEqual({ cancelled: true, folder: null, files: 0, bytes: 0, removed: 0, message: "" });
  });

  test("a folder that cannot be written says why", async () => {
    const blocker = join(scratch, "site-blocker");
    writeFileSync(blocker, "x");
    const result = await publishHandlers.publishSite({ files: [{ path: "index.html", content: "x" }], folder: join(blocker, "inner") });
    expect(result.cancelled).toBe(true);
    expect(result.message).not.toBe("");
  });
});

test("the vault folder comes from settings", () => {
  const elsewhere = join(scratch, "vault2");
  mkdirSync(elsewhere, { recursive: true });
  updateSettings({ vaultFolder: elsewhere });
  try {
    expect(vaultHandlers.listVault({}).root).toBe(elsewhere);
    expect(existsSync(elsewhere)).toBe(true);
  } finally {
    updateSettings({ vaultFolder: NOTER });
  }
});
