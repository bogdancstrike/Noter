#!/usr/bin/env bun
/**
 * Reading Noter's own notes (`.noter.html`), script against Rust
 * (native/src/note/, src/bun/notenative.ts), the way the app reads them:
 *
 * - index: the workspace store indexing a vault of N notes cold
 *   (test/helpers/sitecorpus.ts `generatedVault`, five pages a note);
 * - open: one very large note (thousands of blocks, pictures; ~30 MB)
 *   read with `readDoc`, as File › Open does;
 * - site: a knowledge base built from a folder of N notes on disk (the
 *   notes read with `readForImport`, then built; site/sitebuild.ts).
 *
 *   bun scripts/bench-notes.ts                          the table
 *   bun scripts/bench-notes.ts --only index --notes 20000
 *   bun scripts/bench-notes.ts --one <task> <ts|rust> <N>   one run (what the table spawns)
 *
 * Each run is its own process, so its peak RSS is its own; "ts" runs
 * with NOTER_NATIVE_NOTES=0 (every other native part still on, as
 * before the Rust reader). The vaults are written once to the temp
 * folder, before any clock starts.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildNative } from "./build-native";
import { generatedVault } from "../test/helpers/sitecorpus";
import { emptyDoc, image } from "../src/shared/document";
import { toHtml } from "../src/shared/serialize";

const BUILT_AT = new Date("2026-02-03T04:05:06.789Z");

/**
 * This process's peak RSS: VmHWM, which starts again at exec (`maxRSS`
 * would carry the spawning process's peak over, and that one wrote the vaults).
 */
function peakBytes(): number {
  const found = /VmHWM:\s+(\d+) kB/.exec(readFileSync("/proc/self/status", "utf8"));
  return found ? mb(Number(found[1]) * 1024) : mb(process.resourceUsage().maxRSS * 1024);
}

function arg(name: string): string | undefined {
  const at = process.argv.indexOf(name);
  return at >= 0 ? process.argv[at + 1] : undefined;
}

/** A folder of `count` notes, written once (bench-index.ts `--noter` uses it too). */
export function vault(count: number): string {
  const dir = join(tmpdir(), `noter-bench-notes-${count}`);
  if (existsSync(join(dir, "done"))) return dir;
  const notes = generatedVault(count * 5);
  notes.forEach((note, n) => {
    const folder = join(dir, `d${n % 100}`);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, `n${n}.noter.html`), toHtml(note.doc, BUILT_AT));
  });
  writeFileSync(join(dir, "done"), "");
  return dir;
}

/** One very large note: 3,000 pages of text, lists, tables and code, a picture on every fourth. */
function bigNote(): string {
  const path = join(tmpdir(), "noter-bench-notes-big.noter.html");
  if (existsSync(path)) return path;
  const doc = emptyDoc("Big");
  doc.pages = generatedVault(3000).flatMap((note) => note.doc.pages);
  const pic = `data:image/png;base64,${Buffer.alloc(30_000, 7).toString("base64")}`;
  for (let i = 0; i < doc.pages.length; i += 4) doc.pages[i]!.blocks.push({ ...image(pic, `pic ${i}`), id: `imBig${i}` });
  writeFileSync(path, toHtml(doc, BUILT_AT));
  return path;
}

const mb = (bytes: number) => Math.round(bytes / 1024 / 1024);

async function one(task: string, engine: string, count: number): Promise<void> {
  const started = performance.now();
  let detail = "";
  if (task === "index") {
    const ws = await import("../src/bun/workspace");
    const root = vault(count);
    const t = performance.now();
    const store = new ws.WorkspaceStore(() => ({ roots: [root] }), { ...ws.DEFAULT_LIMITS }, null);
    const stats = await store.refreshAsync();
    detail = `${stats?.read ?? 0} read, ${stats?.failed ?? 0} failed`;
    console.log(JSON.stringify({ task, engine, count, ms: Math.round(performance.now() - t), peakMb: peakBytes(), detail }));
    return;
  }
  if (task === "open") {
    const { readDoc } = await import("../src/bun/files");
    const path = bigNote();
    const t = performance.now();
    let blocks = 0;
    const runs = 5;
    for (let i = 0; i < runs; i += 1) blocks = readDoc(path, false).pages.reduce((sum, page) => sum + page.blocks.length, 0);
    detail = `${blocks} blocks, ${mb(Bun.file(path).size)} MB file, mean of ${runs}`;
    console.log(JSON.stringify({ task, engine, count: 1, ms: Math.round((performance.now() - t) / runs), peakMb: peakBytes(), detail }));
    return;
  }
  if (task === "site") {
    const { buildSelection } = await import("../src/bun/sitebuild");
    const root = vault(count);
    const t = performance.now();
    const result = await buildSelection({ refs: [{ kind: "folder", path: root }] } as never, { knowledgeBase: true, builtAt: BUILT_AT.toISOString() } as never);
    const files = result.built?.files.length ?? 0;
    detail = `${files} files, ${result.warnings.length} warnings`;
    console.log(JSON.stringify({ task, engine, count, ms: Math.round(performance.now() - t), peakMb: peakBytes(), detail }));
    return;
  }
  void started;
  throw new Error(`no task ${task}`);
}

async function table(tasks: [string, number][]): Promise<void> {
  buildNative(() => {});
  console.log("task    notes    reader  ms      peak RSS MB  detail");
  for (const [task, count] of tasks) {
    // Made before the runs, so neither pays for it.
    if (task === "open") bigNote();
    else vault(count);
    for (const engine of ["ts", "rust"]) {
      const env = { ...process.env, ...(engine === "ts" ? { NOTER_NATIVE_NOTES: "0" } : {}) };
      const run = Bun.spawnSync([process.execPath, import.meta.path, "--one", task, engine, String(count)], { stdout: "pipe", stderr: "inherit", env });
      const line = run.stdout.toString().trim().split("\n").pop() ?? "";
      try {
        const row = JSON.parse(line);
        console.log([task.padEnd(7), String(row.count).padEnd(8), engine.padEnd(7), String(row.ms).padStart(6), String(row.peakMb).padStart(12), " ", row.detail].join(" "));
      } catch {
        console.log(`${task} ${count} ${engine}: failed (exit ${run.exitCode}) ${line}`);
      }
    }
  }
}

if (import.meta.main) {
  const at = process.argv.indexOf("--one");
  if (at >= 0) await one(process.argv[at + 1]!, process.argv[at + 2]!, Number(process.argv[at + 3]));
  else {
    const only = arg("--only");
    const sizes = (arg("--notes") ?? "").split(",").filter(Boolean).map(Number);
    const all: [string, number][] = [["index", 2000], ["index", 20000], ["index", 100000], ["open", 1], ["site", 20000]];
    await table(all.filter(([task, count]) => (!only || task === only) && (!sizes.length || task === "open" || sizes.includes(count))));
  }
}
