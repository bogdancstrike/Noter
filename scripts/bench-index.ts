#!/usr/bin/env bun
/**
 * Benchmarks the workspace index the way the app uses it: a vault of
 * synthetic Markdown notes (made once, in a temporary folder) indexed
 * cold, read back on a restart, searched with Find in Notes, and the
 * memory it holds.
 *
 *   bun scripts/bench-index.ts                     2,000 and 20,000 notes
 *   bun scripts/bench-index.ts --notes 5000        one size
 *   bun scripts/bench-index.ts --source <checkout> another checkout's src/
 *   NOTER_NATIVE=0 bun scripts/bench-index.ts      without the Rust indexer
 *
 * Each measurement runs in a fresh Bun process so memory is its own.
 * Works on older checkouts too (no disk cache there: "restart" is then
 * a second cold index).
 */
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const args = process.argv.slice(2);
const arg = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
// A measuring child gets the source as its fifth argument.
const source = resolve(args[0] === "--child" ? args[4]! : (arg("--source") ?? join(import.meta.dir, "..")));

/** A vault of `count` notes, 20 paragraphs each, with links and tags, in 200 folders. */
function vault(count: number): string {
  const dir = join(tmpdir(), `noter-bench-${count}`);
  if (existsSync(join(dir, "done"))) return dir;
  mkdirSync(dir, { recursive: true });
  const base = "alpha beta gamma delta oauth kernel rust bun webview index search token parser graph canvas zone node link".split(" ");
  const words = [...base];
  for (let i = 0; i < 3000; i += 1) words.push(`term${i.toString(36)}${["x", "qa", "lo", "mi"][i % 4]}`);
  for (let i = 0; i < count; i += 1) {
    let text = `# Note ${i}\n\n`;
    for (let p = 0; p < 20; p += 1) {
      let line = "";
      for (let k = 0; k < 25; k += 1) line += `${words[(i * 7919 + p * 131 + k * k * 17) % words.length]} `;
      text += `${line} [[Note ${(i + p * 37) % count}]] #tag${p % 9}\n\n`;
    }
    const folder = join(dir, `d${i % 200}`);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, `n${i}.md`), text);
  }
  writeFileSync(join(dir, "done"), "");
  return dir;
}

/** One measurement, run in its own process (see `child` below). */
function measure(mode: string, root: string, cache: string): Record<string, number> {
  const run = Bun.spawnSync([process.execPath, import.meta.path, "--child", mode, root, cache, source], { stderr: "inherit", env: process.env });
  const line = run.stdout.toString().trim().split("\n").pop()!;
  return JSON.parse(line);
}

async function child(mode: string, root: string, cache: string): Promise<void> {
  const ws = await import(join(source, "src/bun/workspace.ts"));
  const search = await import(join(source, "src/shared/search.ts"));
  const limits = ws.DEFAULT_LIMITS ? { ...ws.DEFAULT_LIMITS, maxFiles: Infinity, maxDepth: Infinity } : undefined;
  const store = new ws.WorkspaceStore(() => ({ roots: [root] }), limits, cache);
  const started = performance.now();
  if (store.refreshAsync) await store.refreshAsync();
  else store.refresh();
  const indexMs = performance.now() - started;
  if (mode === "cold" && store.flush) await store.flush();
  const records = store.records();
  const options = { caseSensitive: false, wholeWord: false, regex: false };
  const find = (text: string) => {
    const t = performance.now();
    let hits = 0;
    for (const record of records) hits += search.query(record.index, text, options, null, 500).matchCount;
    return { ms: performance.now() - t, hits };
  };
  find("warm up");
  const word = find("kernel");
  const part = find("term1");
  Bun.gc(true);
  const rss = process.memoryUsage().rss / 1e6;
  console.log(JSON.stringify({ notes: records.length, indexMs, findWordMs: word.ms, findPartMs: part.ms, rssMb: rss, native: search.wordTable?.().name === "native" ? 1 : 0 }));
}

if (args[0] === "--child") {
  await child(args[1]!, args[2]!, args[3]!);
} else {
  const sizes = arg("--notes") ? [Number(arg("--notes"))] : [2000, 20000];
  console.log(`source: ${source}${process.env.NOTER_NATIVE === "0" ? " (NOTER_NATIVE=0)" : ""}`);
  for (const count of sizes) {
    const root = vault(count);
    const cache = mkdtempSync(join(tmpdir(), "noter-bench-cache-"));
    const cold = measure("cold", root, cache);
    const warm = measure("restart", root, cache);
    console.log(
      `${count} notes: cold index ${cold.indexMs!.toFixed(0)} ms | restart ${warm.indexMs!.toFixed(0)} ms | ` +
        `Find "kernel" ${warm.findWordMs!.toFixed(1)} ms | Find "term1" ${warm.findPartMs!.toFixed(1)} ms | ` +
        `RAM ${warm.rssMb!.toFixed(0)} MB | native ${warm.native ? "yes" : "no"}`,
    );
  }
}
