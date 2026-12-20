#!/usr/bin/env bun
/**
 * Benchmarks the vault walk and Replace across notes' search, each in
 * TypeScript and with the Rust module (native/), on synthetic folders
 * made once (and kept) in a temporary folder:
 *
 *   - a vault of N files in nested folders (Area n/topic m/item k.*:
 *     notes, Markdown, canvases, pictures, text) for the explorer's
 *     listing (`listVault`) and the picture index of an import;
 *   - a library of N `.noter.html` notes (3 pages of 8 paragraphs, rich
 *     text, links) for planning a replace (`planReplaceInRecords`, what
 *     the RPC does after the library is read): a rare word, a word in
 *     every note (the plan stops at its 5,000-match cap), a regular
 *     expression, whole words, and a lookbehind (not taken by the Rust
 *     search: the planner reads every file, as without the module).
 *
 *   bun scripts/bench-files.ts                    20,000 and 100,000
 *   bun scripts/bench-files.ts --files 5000       one size
 *   bun scripts/bench-files.ts --dir /some/disk   where to make them (100,000 notes take 2.8 GB)
 *
 * Each figure is the best of three runs, warm (the folders were just
 * read, as in the app after start-up).
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { emptyDoc, newPage, paragraph } from "../src/shared/document";
import { parseMask } from "../src/shared/glob";
import { toHtml } from "../src/shared/serialize";
import { indexFiles, listVault } from "../src/bun/vault";
import { useNativeWalk } from "../src/bun/vaultwalk";
import { planReplaceInRecords } from "../src/bun/replacerpc";
import { useNativeReplace } from "../src/bun/replacenative";
import type { FileRecord } from "../src/bun/workspace";
import type { Workspace } from "../src/shared/workspaceindex";

const args = process.argv.slice(2);
const arg = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const base = arg("--dir") ?? tmpdir();
const sizes = arg("--files") ? [Number(arg("--files"))] : [20_000, 100_000];

function vault(count: number): string {
  const root = join(base, `noter-bench-vault-${count}`);
  if (existsSync(join(root, ".done"))) return root;
  const kinds = [".noter.html", ".md", ".md", ".png", ".canvas", ".txt"];
  let made = 0;
  for (let area = 0; made < count; area += 1) {
    for (let topic = 0; topic < 20 && made < count; topic += 1) {
      const dir = join(root, `Area ${area}`, `topic${topic}`);
      mkdirSync(dir, { recursive: true });
      for (let item = 0; item < 100 && made < count; item += 1, made += 1) writeFileSync(join(dir, `item ${item}${kinds[item % kinds.length]}`), "x");
    }
  }
  mkdirSync(join(root, ".obsidian"), { recursive: true });
  writeFileSync(join(root, ".done"), "");
  return root;
}

function library(count: number): string[] {
  const root = join(base, `noter-bench-notes-${count}`);
  const paths: string[] = [];
  const words = "alpha beta gamma delta oauth kernel rust bun webview index search token parser graph canvas zone node link café naïve 日本語".split(" ");
  const made = existsSync(join(root, ".done"));
  for (let i = 0; i < count; i += 1) {
    const dir = join(root, `Area ${i % 50}`, `topic${(i >> 6) % 20}`);
    const path = join(dir, `n${i}.noter.html`);
    paths.push(path);
    if (made) continue;
    mkdirSync(dir, { recursive: true });
    const doc = emptyDoc(`Note ${i}`);
    doc.pages = [0, 1, 2].map((p) =>
      newPage(
        `Page ${p} of ${i}`,
        Array.from({ length: 8 }, (_, k) => {
          let text = "";
          for (let w = 0; w < 20; w += 1) text += words[(i * 31 + p * 7 + k * 13 + w * w) % words.length] + (w % 7 === 3 ? " &amp; " : " ");
          if (k === 2) text = `<b>${text}</b> see <a href="#wiki:Note%20${i + 1}">Note</a>`;
          if (i % 997 === 0 && k === 5) text += " needle ";
          return paragraph(text);
        }),
      ),
    );
    writeFileSync(path, toHtml(doc));
  }
  if (!made) writeFileSync(join(root, ".done"), "");
  return paths;
}

function best(run: () => unknown): number {
  let fastest = Infinity;
  for (let round = 0; round < 3; round += 1) {
    const started = performance.now();
    run();
    fastest = Math.min(fastest, performance.now() - started);
  }
  return fastest;
}

const row = (label: string, script: number, native: number) =>
  console.log(`| ${label} | ${script.toFixed(0).padStart(6)} ms | ${native.toFixed(0).padStart(6)} ms | ${(script / native).toFixed(1)}× |`);

for (const count of sizes) {
  console.log(`\n**${count.toLocaleString("en")} files**\n\n| | TypeScript | Rust | |\n| --- | ---: | ---: | ---: |`);
  const root = vault(count);
  const walk = (native: boolean, run: () => unknown) => {
    useNativeWalk(native);
    return best(run);
  };
  row("Explorer listing (listVault)", walk(false, () => listVault(root)), walk(true, () => listVault(root)));
  row("Picture index of an import", walk(false, () => indexFiles(root)), walk(true, () => indexFiles(root)));
  useNativeWalk(null);

  const paths = library(count);
  const records = paths.map((path, at) => ({ path, entry: { title: `Note ${at}`, pages: [] } })) as unknown as FileRecord[];
  const workspace = { entries: [] } as unknown as Workspace;
  const plan = (native: boolean, query: string, options: { regex?: boolean; wholeWord?: boolean } = {}) => {
    useNativeReplace(native);
    const spec = { query, replacement: "x", options: { caseSensitive: false, wholeWord: !!options.wholeWord, regex: !!options.regex } };
    return best(() => planReplaceInRecords(records, workspace, { spec, exclude: [], mask: parseMask("") }));
  };
  for (const [label, query, options] of [
    ["Replace: a rare word", "needle", {}],
    ["Replace: a word in every note", "kernel", {}],
    ["Replace: a regular expression", "n[e]+dle|zzz\\d+", { regex: true }],
    ["Replace: whole words", "needle", { wholeWord: true }],
    ["Replace: a lookbehind (TypeScript both)", "(?<=a)needle", { regex: true }],
  ] as const) {
    row(label, plan(false, query, options), plan(true, query, options));
  }
  useNativeReplace(null);
}
