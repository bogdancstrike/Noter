/**
 * Folder import's native Markdown reader (native/src/markdown/import.rs)
 * against `markdownToPages` (src/shared/markdown.ts): on the same text and
 * title, the same page as JSON, ids aside (random on both sides; compared
 * by order of first use). The corpora: every Markdown file in the
 * repository, the benchmark's notes, the hand-written edge cases and
 * thousands of random notes of the Markdown reader's differential tests,
 * under several titles. Then the import itself: a folder read with the
 * native reader and in script (NOTER_NATIVE=0, another process) gives the
 * same note. Skipped without Rust.
 */
import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { buildNative } from "../../scripts/build-native";
import { markdownToPages } from "../shared/markdown";
import { nativeFunction } from "./native";
import { benchNotes, EDGE, fuzzNotes } from "./nativemarkdown.parity";
import { readVaultFolder } from "./vault";

const root = resolve(import.meta.dir, "..", "..");
const ready = buildNative(() => {});
const readText = ready ? nativeFunction<(source: string, title: string) => string>("readMarkdownPageText") : null;
const maybe = readText ? test : test.skip;

/** JSON with every id replaced by its order of first use. */
function normalised(value: unknown): string {
  const json = JSON.stringify(value);
  const ids = new Map<string, string>();
  for (const [, id] of json.matchAll(/"id":"([^"]+)"/g)) if (!ids.has(id!)) ids.set(id!, `#id${ids.size}`);
  // Everywhere an id appears: its own field, and links to it (`href="#pg…"`).
  let out = json;
  for (const [id, alias] of ids) out = out.split(id).join(alias);
  return out;
}

/** Where the two differ (null: the same, or the native reader hands the file to script). */
function difference(text: string, title: string): string | null {
  const mine = readText!(text, title);
  if (!mine) return null;
  let script: string;
  try {
    script = normalised(markdownToPages(text, title)[0]);
  } catch {
    script = "throws";
  }
  const native = normalised(JSON.parse(mine));
  if (native === script) return null;
  let at = 0;
  while (script[at] === native[at]) at += 1;
  return `${JSON.stringify(text.slice(0, 200))} as ${JSON.stringify(title)}\n  script: …${script.slice(Math.max(0, at - 100), at + 140)}\n  native: …${native.slice(Math.max(0, at - 100), at + 140)}`;
}

function differences(texts: string[], title: string): string[] {
  return texts.map((text) => difference(text, title)).filter((found): found is string => found !== null);
}

function markdownFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.startsWith(".") || entry.name === "target" || entry.name === "build") continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) markdownFiles(path, out);
    else if (/\.(md|markdown)$/i.test(entry.name)) out.push(path);
  }
  return out;
}

describe("folder import's native Markdown reader against markdownToPages", () => {
  maybe("every Markdown file in the repository reads the same", () => {
    const files = markdownFiles(root);
    expect(files.length).toBeGreaterThan(15);
    const found: string[] = [];
    let native = 0;
    for (const path of files) {
      const title = path.split("/").pop()!.replace(/\.(md|markdown)$/i, "");
      const text = readFileSync(path, "utf8");
      if (readText!(text, title)) native += 1;
      const diff = difference(text, title);
      if (diff) found.push(diff);
    }
    expect(found).toEqual([]);
    // Most are read natively (the rest have pictures).
    expect(native).toBeGreaterThan(files.length / 3);
  });

  maybe("the benchmark's notes, the edge cases and thousands of random notes read the same, under several titles", () => {
    expect(differences(benchNotes(300), "Note 7")).toEqual([]);
    for (const title of ["Some note", "Title", "", " ", "Ünïcode Τίτλος", "Note 1"]) expect(differences(EDGE, title)).toEqual([]);
    expect(differences(fuzzNotes(4000, 11), "Fuzz")).toEqual([]);
    expect(differences(fuzzNotes(1000, 12), "")).toEqual([]);
  });

  maybe("pictures, embeds and reviews are left to the script", () => {
    for (const text of ["![[a.png]]", "![x](y.png)", "a\n\n<img src=x.png>", "![[board.canvas]]", "x\n\n<!-- comments\nq\n-->"]) {
      expect(readText!(text, "t")).toBe("");
    }
  });
});

describe("importing a folder with the native reader", () => {
  maybe("gives the note the script gives (another process, NOTER_NATIVE=0)", () => {
    const dir = mkdtempSync(join(tmpdir(), "noter-import-"));
    const notes = fuzzNotes(300, 21);
    notes.forEach((text, i) => {
      const folder = join(dir, `Area ${i % 7}`, i % 3 ? "" : `Topic ${i % 5}`);
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, `Note ${i}.md`), text);
    });
    // Folder notes beside and inside their folders, a picture, links between notes.
    writeFileSync(join(dir, "Area 1.md"), "---\nkind: Project\n---\nThe area [[Note 3]].");
    writeFileSync(join(dir, "Area 2", "Area 2.md"), "# Area 2\n\nInside [[Note 1|one]].");
    writeFileSync(join(dir, "pic.png"), Buffer.from("89504e470d0a1a0a", "hex"));
    writeFileSync(join(dir, "With picture.md"), "Look: ![[pic.png]]");
    const mine = normalised(readVaultFolder(dir));
    const script = Bun.spawnSync([process.execPath, "-e", `const { readVaultFolder } = await import(${JSON.stringify(join(import.meta.dir, "vault.ts"))}); console.log(JSON.stringify(readVaultFolder(${JSON.stringify(dir)})));`], {
      env: { ...process.env, NOTER_NATIVE: "0" },
    });
    expect(script.exitCode).toBe(0);
    expect(mine).toBe(normalised(JSON.parse(script.stdout.toString())));
  }, 60_000);
});
