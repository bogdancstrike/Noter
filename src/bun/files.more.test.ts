import { afterEach, describe, expect, test } from "bun:test";
import { projectBlock } from "../plugins/planner/planblock";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { emptyDoc, newPage, paragraph } from "../shared/document";import { BUILTIN_PRESETS } from "../shared/exportpresets";
import { starterProject } from "../plugins/planner/project";
import { fromHtml } from "../shared/serialize";
import {
  clearRecent,
  dialogFilter,
  fileInfo,
  getSettings,
  homeDirectory,
  IMAGE_LIMIT,
  imageExtensions,
  importDoc,
  listDirectory,
  looksLikeNote,
  markSeen,
  pathExists,
  PREFS_PATH,
  readDoc,
  readImage,
  rememberRecent,
  ROOT_DIR,
  samplePath,
  updateSettings,
  withExtension,
  writeDoc,
  writeExport,
} from "./files";

/*
 * bun/files.ts against the scratch home folder test/preload.ts sets up:
 * ~/Noter starts missing, so the first tests see a fresh install.
 */

const realCwd = process.cwd();
const realSpawn = Bun.spawn;

afterEach(() => {
  process.chdir(realCwd);
  (Bun as { spawn: unknown }).spawn = realSpawn;
});

function scratch(): string {
  return mkdtempSync(join(tmpdir(), "noter-files-"));
}

function note(title = "Plans") {
  const doc = emptyDoc(title);
  const page = newPage("Week");
  page.blocks = [paragraph("Ship the <i>release</i>")];
  doc.pages = [page];
  return doc;
}

function prefs(): { recent: string[]; seen: boolean; settings: Record<string, unknown> } {
  return JSON.parse(readFileSync(PREFS_PATH, "utf8"));
}

describe("a fresh install", () => {
  test("the home folder stands in for ~/Noter until it exists; the welcome note is due", () => {
    expect(ROOT_DIR).toBe(join(homedir(), "Noter"));
    expect(existsSync(ROOT_DIR)).toBe(false);
    expect(homeDirectory()).toBe(homedir());
    expect(fileInfo()).toEqual({ recent: [], firstRun: true });
  });

  test("markSeen writes the preferences and creates ~/Noter", () => {
    markSeen();
    expect(fileInfo().firstRun).toBe(false);
    expect(prefs().seen).toBe(true);
    expect(homeDirectory()).toBe(ROOT_DIR);
    expect(pathExists(PREFS_PATH)).toBe(true);
    expect(pathExists(join(ROOT_DIR, "nope"))).toBe(false);
  });
});

describe("the bundled sample", () => {
  test("is found beside the source, and not elsewhere", () => {
    expect(samplePath()).toBe(join(realCwd, "examples", "sample.noter.html"));
    process.chdir(scratch());
    expect(samplePath()).toBeNull();
  });
});

describe("notes on disk", () => {
  test("writeDoc adds the double extension, creates folders, and remembers the note", () => {
    const dir = scratch();
    const written = writeDoc(note(), join(dir, "deep", "folder", "plans.html"));
    expect(written).toBe(join(dir, "deep", "folder", "plans.noter.html"));
    expect(fromHtml(readFileSync(written, "utf8"))?.title).toBe("Plans");
    expect(fileInfo().recent[0]).toBe(written);
    expect(prefs().recent[0]).toBe(written);
  });

  test("readDoc reads a note back and remembers it, unless told not to", () => {
    const dir = scratch();
    const path = writeDoc(note("Read me"), join(dir, "read"));
    clearRecent();
    expect(readDoc(path, false).title).toBe("Read me");
    expect(fileInfo().recent).toEqual([]);
    expect(readDoc(path).pages[0]!.blocks[0]!.kind).toBe("paragraph");
    expect(fileInfo().recent).toEqual([path]);
  });

  test("readDoc refuses HTML that carries no note", () => {
    const dir = scratch();
    writeFileSync(join(dir, "page.html"), "<html><body><p>Hello</p></body></html>");
    expect(() => readDoc(join(dir, "page.html"))).toThrow("page.html does not carry a Noter document.");
  });

  test("importDoc keeps an embedded note whole and reads plain HTML from its markup", () => {
    const dir = scratch();
    const saved = writeDoc(note("Embedded"), join(dir, "embedded"));
    expect(importDoc(saved).title).toBe("Embedded");
    writeFileSync(join(dir, "Meeting notes.html"), "<html><body><h1>Agenda</h1><p>Budget</p></body></html>");
    const imported = importDoc(join(dir, "Meeting notes.html"));
    expect(imported.title).toBe("Meeting notes");
    expect(JSON.stringify(imported.pages)).toContain("Budget");
  });

  test("the recent list keeps ten, newest first, without duplicates or missing files", () => {
    const dir = scratch();
    const paths = Array.from({ length: 12 }, (_, i) => {
      const path = join(dir, `n${i}.noter.html`);
      writeFileSync(path, "x");
      rememberRecent(path);
      return path;
    });
    rememberRecent(paths[5]!);
    const { recent } = fileInfo();
    expect(recent).toHaveLength(10);
    expect(recent[0]).toBe(paths[5]);
    expect(recent.filter((path) => path === paths[5])).toHaveLength(1);
    rmSync(paths[11]!);
    expect(fileInfo().recent).not.toContain(paths[11]);
    clearRecent();
    expect(fileInfo().recent).toEqual([]);
    expect(prefs().recent).toEqual([]);
  });
});

describe("exports", () => {
  test("HTML, SVG and JSON are written as text under the name given", async () => {
    const dir = scratch();
    const html = await writeExport(note(), join(dir, "out", "a.noter.html"), "html");
    expect(fromHtml(readFileSync(html, "utf8"))?.title).toBe("Plans");
    const svg = await writeExport(note(), join(dir, "a.svg"), "svg");
    expect(readFileSync(svg, "utf8")).toContain("<svg");
    const json = await writeExport(note(), join(dir, "a.noter.json"), "json");
    expect(JSON.parse(readFileSync(json, "utf8")).title).toBe("Plans");
    // Exports never become recent notes.
    expect(fileInfo().recent).not.toContain(html);
  });

  test("Word is a zip; a plan goes out as MS Project XML, Excel or CSV", async () => {
    const dir = scratch();
    const docx = await writeExport(note(), join(dir, "a.docx"), "docx");
    expect(readFileSync(docx).subarray(0, 2).toString()).toBe("PK");
    const doc = note();
    doc.pages[0]!.blocks.push(projectBlock(starterProject("2026-10-05")));
    expect(readFileSync(await writeExport(doc, join(dir, "plan.xml"), "mspdi"), "utf8")).toContain("<Project");
    expect(readFileSync(await writeExport(doc, join(dir, "plan.xlsx"), "xlsx")).subarray(0, 2).toString()).toBe("PK");
    expect(readFileSync(await writeExport(doc, join(dir, "plan.csv"), "csv"), "utf8").charCodeAt(0)).toBe(0xfeff);
    await expect(writeExport(note(), join(dir, "none.xml"), "mspdi")).rejects.toThrow("no project plan");
  });

  test("PDF goes through WeasyPrint, with comments when Settings say so", async () => {
    const dir = scratch();
    let html = "";
    (Bun as { spawn: unknown }).spawn = (command: string[]) => {
      html = readFileSync(command[command.length - 2]!, "utf8");
      writeFileSync(command[command.length - 1]!, "%PDF");
      return { exited: Promise.resolve(0), stderr: "" };
    };
    process.chdir(dir); // no tools/pdf here: weasyprint from PATH (stubbed)
    updateSettings({ printComments: true });
    const pdf = await writeExport(note(), join(dir, "a.pdf"), "pdf");
    expect(readFileSync(pdf, "utf8")).toBe("%PDF");
    expect(html).toContain("Ship the");
    updateSettings({ printComments: false });
  });

  test("a preset changes PDF, Word and HTML, and is ignored by the others", async () => {
    const dir = scratch();
    const preset = BUILTIN_PRESETS.find((p) => p.theme === "corporate")!;
    const html = await writeExport(note(), join(dir, "themed.noter.html"), "html", undefined, undefined, preset, "Apollo");
    const text = readFileSync(html, "utf8");
    expect(fromHtml(text)?.title).toBe("Plans");
    expect(text).toContain("Apollo");
    const json = await writeExport(note(), join(dir, "plain.noter.json"), "json", undefined, undefined, preset);
    expect(JSON.parse(readFileSync(json, "utf8")).title).toBe("Plans");
  });
});

describe("pictures", () => {
  test("a picture becomes a data URI of its own type", () => {
    const dir = scratch();
    writeFileSync(join(dir, "dot.PNG"), new Uint8Array([137, 80, 78, 71]));
    expect(readImage(join(dir, "dot.PNG"))).toEqual({ src: "data:image/png;base64,iVBORw==", name: "dot.PNG" });
    expect(imageExtensions()).toEqual(expect.arrayContaining([".png", ".jpg", ".svg", ".webp"]));
  });

  test("other files, and pictures over the limit, are refused with a reason", () => {
    const dir = scratch();
    writeFileSync(join(dir, "doc.txt"), "x");
    expect(() => readImage(join(dir, "doc.txt"))).toThrow("doc.txt is not a picture Noter can read.");
    writeFileSync(join(dir, "huge.jpg"), "");
    truncateSync(join(dir, "huge.jpg"), IMAGE_LIMIT + 1024 * 1024);
    expect(() => readImage(join(dir, "huge.jpg"))).toThrow("huge.jpg is 13.0 MB. A note carries its pictures, so 12 MB is the limit.");
  });
});

describe("names", () => {
  test("withExtension keeps .noter.html whole, and .noter as it is", () => {
    expect(withExtension("/a/plan")).toBe("/a/plan.noter.html");
    expect(withExtension("/a/plan.html")).toBe("/a/plan.noter.html");
    // .noter is the app's own extension: kept as it is.
    expect(withExtension("/a/plan.noter")).toBe("/a/plan.noter");
    expect(withExtension("/a/plan.NOTER")).toBe("/a/plan.NOTER");
    expect(withExtension("/a/plan.NOTER.HTML")).toBe("/a/plan.NOTER.HTML");
  });

  test("looksLikeNote: notes, plans and sheets, but not pictures", () => {
    for (const name of ["a.noter", "a.noter.html", "a.HTML", "a.json", "plan.xml", "plan.csv", "plan.xlsx", "plan.xlsm", "plan.MPP", "plan.xer"]) {
      expect(looksLikeNote(name)).toBe(true);
    }
    for (const name of ["a.png", "a.txt", "README"]) expect(looksLikeNote(name)).toBe(false);
  });
});

describe("dialogFilter", () => {
  test("GTK globs in both cases on Linux, bare extensions elsewhere, without repeats", () => {
    expect(dialogFilter([".mpp", ".MPP", "xml"], "linux")).toBe("*.mpp,*.MPP,*.xml,*.XML");
    expect(dialogFilter([".png", ".jpg"], "darwin")).toBe("png,jpg");
  });
});

describe("listDirectory", () => {
  test("folders first, then notes, each by name; hidden files, other files and broken links left out", () => {
    const dir = scratch();
    mkdirSync(join(dir, "Zeta"));
    mkdirSync(join(dir, "alpha"));
    mkdirSync(join(dir, ".git"));
    writeFileSync(join(dir, "b.noter.html"), "");
    writeFileSync(join(dir, "a.xml"), "");
    writeFileSync(join(dir, "photo.png"), "");
    symlinkSync(join(dir, "gone.noter.html"), join(dir, "broken.noter.html"));
    const listing = listDirectory(dir);
    expect(listing.path).toBe(dir);
    expect(listing.parent).toBe(tmpdir());
    expect(listing.entries.map((entry) => [entry.name, entry.isDirectory])).toEqual([
      ["alpha", true],
      ["Zeta", true],
      ["a.xml", false],
      ["b.noter.html", false],
    ]);
  });

  test("for workspaces: folders and .noter-workspace files only", () => {
    const dir = scratch();
    mkdirSync(join(dir, "sub"));
    writeFileSync(join(dir, "team.noter-workspace"), "{}");
    writeFileSync(join(dir, "note.noter.html"), "");
    expect(listDirectory(dir, "workspaces").entries.map((entry) => entry.name)).toEqual(["sub", "team.noter-workspace"]);
    expect(listDirectory(dir).entries.map((entry) => entry.name)).toEqual(["sub", "note.noter.html"]);
  });

  test("no path lists the home folder; an unreadable one lists nothing; the root has no parent", () => {
    expect(listDirectory().path).toBe(homeDirectory());
    expect(listDirectory("   ").path).toBe(homeDirectory());
    const missing = join(scratch(), "missing");
    expect(listDirectory(missing)).toEqual({ path: missing, parent: dirname(missing), entries: [] });
    expect(listDirectory("/").parent).toBeNull();
  });
});

describe("settings", () => {
  test("updateSettings checks the change, keeps the rest, and writes it down", () => {
    const before = getSettings();
    const after = updateSettings({ theme: "dark", uiZoom: 9 });
    expect(after.theme).toBe("dark");
    expect(after.uiZoom).toBe(1.6);
    expect(after.defaultTemplate).toBe(before.defaultTemplate);
    expect((prefs().settings as { theme: string }).theme).toBe("dark");
    // A copy: changing it does not change the app's settings.
    after.theme = "light";
    expect(getSettings().theme).toBe("dark");
  });

  test("a preferences file that cannot be written is not fatal", () => {
    rmSync(PREFS_PATH, { force: true });
    mkdirSync(PREFS_PATH);
    try {
      expect(updateSettings({ theme: "light" }).theme).toBe("light");
    } finally {
      rmSync(PREFS_PATH, { recursive: true, force: true });
    }
  });
});

describe("the .noter extension", () => {
  test("a note saved as .noter stays .noter and reads back whole", () => {
    const dir = mkdtempSync(join(tmpdir(), "noter-ext-"));
    const doc = emptyDoc("Own format");
    doc.pages[0]!.blocks = [paragraph("every <b>feature</b>")];
    const written = writeDoc(doc, join(dir, "mine.noter"));
    expect(written.endsWith("mine.noter")).toBe(true);
    const back = readDoc(written, false);
    expect(back.title).toBe("Own format");
    expect(back.pages[0]!.blocks[0]).toMatchObject({ kind: "paragraph", html: "every <b>feature</b>" });
  });
});
