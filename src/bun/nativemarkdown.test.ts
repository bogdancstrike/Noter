/**
 * The native Markdown reader (native/src/markdown/, Rust) against the
 * TypeScript pipeline the workspace store runs without it
 * (`markdownToPages` → `docUnits` → `indexNote` → `outlineOf`): on the
 * same text, the store's file record must be the same JSON, ids aside
 * (random on both sides; compared by order of first use). The corpora:
 * every Markdown file in the repository, notes like the benchmark's
 * vault, a hand-written corpus of edge cases, and thousands of notes
 * made at random from tricky pieces. Then the store itself: a vault read
 * with the native reader and one read in script hold the same records.
 * Skipped without Rust (the app then reads Markdown in script).
 */
import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { buildNative } from "../../scripts/build-native";
import { nativeMarkdown, nativeWordTable } from "./native";
import { benchNotes, EDGE, fuzzNotes, nativeRecordOf, normalised, scriptRecord } from "./nativemarkdown.parity";
import { WorkspaceStore } from "./workspace";

const root = resolve(import.meta.dir, "..", "..");
const ready = buildNative(() => {});
const native = ready && nativeWordTable() ? nativeMarkdown() : null;
const maybe = native ? test : test.skip;

/** Where the two differ on `text` (null: the same, or the file is handed back to script and TypeScript reads it). */
function difference(text: string, path = "/vault/Some note.md"): string | null {
  let script: string;
  try {
    script = normalised(scriptRecord(text, path));
  } catch {
    script = "throws";
  }
  const read = nativeRecordOf(native!, text, path);
  if (!read) return null;
  const mine = normalised(read);
  if (mine === script) return null;
  let at = 0;
  while (script[at] === mine[at]) at += 1;
  return `${JSON.stringify(text.slice(0, 300))}\n  script: …${script.slice(Math.max(0, at - 120), at + 160)}\n  native: …${mine.slice(Math.max(0, at - 120), at + 160)}`;
}

function differences(texts: string[], path?: string): string[] {
  const out: string[] = [];
  for (const text of texts) {
    const found = difference(text, path);
    if (found) out.push(found);
  }
  return out;
}

function markdownFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.startsWith(".") || entry.name === "target") continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) markdownFiles(path, out);
    else if (/\.(md|markdown)$/i.test(entry.name)) out.push(path);
  }
  return out;
}

describe("the native Markdown reader against the TypeScript pipeline", () => {
  maybe("every Markdown file in the repository reads the same", () => {
    const files = markdownFiles(root);
    expect(files.length).toBeGreaterThan(15);
    for (const path of files) expect(difference(readFileSync(path, "utf8"), path)).toBeNull();
  });

  maybe("notes like the benchmark's vault read the same", () => {
    expect(differences(benchNotes(300))).toEqual([]);
  });

  maybe("the hand-written edge cases read the same", () => {
    expect(differences(EDGE)).toEqual([]);
    // Under other names too: the title decides whether a first heading is dropped.
    expect(differences(EDGE, "/v/Title.markdown")).toEqual([]);
    expect(differences(EDGE, "/v/ .md")).toEqual([]);
  });

  maybe("thousands of notes made at random from tricky pieces read the same", () => {
    expect(differences(fuzzNotes(4000, 7))).toEqual([]);
  });

  maybe("most edge cases are read natively; the rest are handed to script", () => {
    const handed = EDGE.filter((text) => !nativeRecordOf(native!, text, "/v/x.md"));
    // A key TypeScript throws on, lone surrogates, an entity past U+10FFFF, a review: read in script.
    expect(handed.length).toBeLessThanOrEqual(6);
    expect(handed.some((text) => text.includes("<!-- comments"))).toBe(true);
  });
});

describe("the workspace store with the native reader", () => {
  maybe("a vault read natively holds the same records as one read in script", async () => {
    const dir = mkdtempSync(join(tmpdir(), "noter-native-md-"));
    const notes = [...EDGE, ...fuzzNotes(300, 3), ...benchNotes(40)];
    notes.forEach((text, i) => {
      const folder = join(dir, `f${i % 7}`);
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, `n${i}.${i % 5 === 0 ? "markdown" : "md"}`), text);
    });
    writeFileSync(join(dir, "bad.md"), Buffer.from([0x23, 0x20, 0xff, 0xfe, 0x41]));
    const store = new WorkspaceStore(() => ({ roots: [dir] }));
    const stats = store.refresh()!;
    // A note TypeScript throws on (a front matter key that is a number) fails either way.
    const throwing = notes.filter((text) => {
      try {
        scriptRecord(text, "/v/x.md");
        return false;
      } catch {
        return true;
      }
    }).length;
    expect(throwing).toBeGreaterThan(0);
    expect(stats.read).toBe(notes.length + 1 - throwing);
    expect(stats.failed).toBe(throwing);
    for (const record of store.records()) {
      const text = readFileSync(record.path, "utf8");
      let script: ReturnType<typeof scriptRecord>;
      try {
        script = scriptRecord(text, record.path);
      } catch {
        continue;
      }
      const size = statSync(record.path).size;
      const kept = record;
      const expected = { ...script, mtime: record.mtime, size, entry: { ...script.entry, mtime: record.mtime, size } };
      // Dates come from the file's mtime: the script side used a fixed one.
      const fix = (json: string) => json.replace(/"(created|updated)":"[^"]*","(createdFrom|updatedFrom)":"file"/g, '"$1":"","$2":"file"');
      expect(fix(normalised(kept))).toBe(fix(normalised(expected)));
    }
    // The units are kept in Rust memory (the native search), every note's.
    // (A note with a lone surrogate in its text stays in script: Rust strings cannot hold one.)
    const wellFormed = store.records().filter((record) => record.units.every((unit) => [unit.pageId, unit.blockId ?? "", unit.kind, unit.text].every((part) => part.isWellFormed())));
    expect(store.nativeStats()?.notes).toBe(wellFormed.length);
    expect(wellFormed.length).toBeGreaterThan(store.records().length - 5);
    // A change re-reads only that file.
    writeFileSync(join(dir, "f0", "n0.markdown"), "# Changed\n\n[[Other]] #fresh");
    const again = store.refresh()!;
    expect(again.read).toBe(1);
    const changed = store.records().find((record) => record.path.endsWith("n0.markdown"))!;
    expect(changed.entry.pages[0]!.tags).toEqual(["fresh"]);
    expect(changed.entry.pages[0]!.links.map((link) => link.text)).toEqual(["Other"]);
  });

  maybe("NOTER_NATIVE=0 reads in script with the same results (a fresh process)", () => {
    const dir = mkdtempSync(join(tmpdir(), "noter-native-off-"));
    benchNotes(30).forEach((text, i) => writeFileSync(join(dir, `n${i}.md`), text));
    const script = `
      const { WorkspaceStore } = await import(${JSON.stringify(join(import.meta.dir, "workspace.ts"))});
      const { wordTable } = await import(${JSON.stringify(join(root, "src/shared/search.ts"))});
      const store = new WorkspaceStore(() => ({ roots: [${JSON.stringify(dir)}] }));
      store.refresh();
      const records = store.records().map(({ index, ...kept }) => kept);
      console.log(JSON.stringify({ table: wordTable().name, records }));
    `;
    const run = (value: string) => {
      const out = Bun.spawnSync([process.execPath, "-e", script], { env: { ...process.env, NOTER_NATIVE: value } });
      return JSON.parse(out.stdout.toString().trim().split("\n").pop()!) as { table: string; records: { path: string; outline: { pages: { id: string }[] }; entry: { pages: { blockIds: string[] }[] } }[] };
    };
    const off = run("0");
    const on = run("1");
    expect(off.table).toBe("script");
    expect(on.table).toBe("native");
    const byPath = (list: typeof off.records) => [...list].sort((a, b) => a.path.localeCompare(b.path)).map((record) => normalised(record));
    expect(byPath(on.records)).toEqual(byPath(off.records));
  });
});
