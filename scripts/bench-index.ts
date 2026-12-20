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
 *   bun scripts/bench-index.ts --noter             Noter notes (.noter.html, bench-notes.ts's vault) instead of Markdown
 *   NOTER_NATIVE_NOTE_INDEX=0 bun scripts/bench-index.ts --noter   their entries and units made in TypeScript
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
/** Noter notes (`--noter`): a child gets it as its sixth argument. */
const noter = args[0] === "--child" ? args[5] === "noter" : args.includes("--noter");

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
  const run = Bun.spawnSync([process.execPath, import.meta.path, "--child", mode, root, cache, source, noter ? "noter" : "md"], { stderr: "inherit", env: process.env });
  const line = run.stdout.toString().trim().split("\n").pop()!;
  return JSON.parse(line);
}

async function child(mode: string, root: string, cache: string): Promise<void> {
  const ws = await import(join(source, "src/bun/workspace.ts"));
  const engine = await import(join(source, "src/shared/search.ts"));
  const limits = ws.DEFAULT_LIMITS ? { ...ws.DEFAULT_LIMITS, maxFiles: Infinity, maxDepth: Infinity } : undefined;
  const store = new ws.WorkspaceStore(() => ({ roots: [root] }), limits, cache);
  const started = performance.now();
  if (store.refreshAsync) await store.refreshAsync();
  else store.refresh();
  const indexMs = performance.now() - started;
  if (mode === "cold" && store.flush) await store.flush();
  const records = store.records();
  const plain = { caseSensitive: false, wholeWord: false, regex: false };
  // What Find in Notes does (bun/library.ts searchLibrary): the store's own search when it has one
  // (the Rust search), else the query over each note's index, 500 rows at most, every match counted.
  const run = (text: string, options: typeof plain) => {
    if (store.search) return store.search(text, options, [], 500);
    let rows = 0;
    let matchCount = 0;
    for (const record of records) {
      const found = engine.query(record.index, text, options, null, Math.max(0, 500 - rows));
      matchCount += found.matchCount;
      rows += engine.rowsOf ? engine.rowsOf(record.outline ?? { title: "", pages: [] }, found.hits, record.path, record.path).length : found.hits.length;
    }
    return { matchCount };
  };
  const find = (text: string, options = plain) => {
    let best = Infinity;
    let hits = 0;
    for (let round = 0; round < 3; round += 1) {
      const t = performance.now();
      hits = run(text, options).matchCount;
      best = Math.min(best, performance.now() - t);
    }
    return { ms: best, hits };
  };
  find("warm up");
  // The Noter vault's words are common English (test/helpers/sitecorpus.ts); its titles carry the note's number.
  const [rare, often, piece, pattern] = noter ? ["1234", "the", "wat", "wat[a-z]+r"] : ["kernel", "note", "term1", "term1[0-9]+x"];
  const word = find(rare!);
  const common = find(often!);
  const part = find(piece!);
  const regex = find(pattern!, { ...plain, regex: true });
  const whole = find(noter ? "water" : rare!, { ...plain, wholeWord: true });
  Bun.gc(true);
  const rss = process.memoryUsage().rss / 1e6;
  // This process's peak RSS (VmHWM starts again at exec).
  const hwm = /VmHWM:\s+(\d+) kB/.exec(await Bun.file("/proc/self/status").text());
  const peakMb = hwm ? (Number(hwm[1]) * 1024) / 1e6 : 0;
  console.log(
    JSON.stringify({
      notes: records.length,
      indexMs,
      findWordMs: word.ms,
      findCommonMs: common.ms,
      findPartMs: part.ms,
      findRegexMs: regex.ms,
      findWholeMs: whole.ms,
      hits: [word.hits, common.hits, part.hits, regex.hits, whole.hits],
      rssMb: rss,
      peakMb,
      native: engine.wordTable?.().name === "native" ? 1 : 0,
    }),
  );
}

if (args[0] === "--child") {
  await child(args[1]!, args[2]!, args[3]!);
} else {
  const sizes = arg("--notes") ? [Number(arg("--notes"))] : [2000, 20000];
  console.log(`source: ${source}${process.env.NOTER_NATIVE === "0" ? " (NOTER_NATIVE=0)" : ""}${noter ? ` (Noter notes${process.env.NOTER_NATIVE_NOTE_INDEX === "0" ? ", entries in TypeScript" : ""})` : ""}`);
  const noterVault = noter ? (await import("./bench-notes")).vault : null;
  for (const count of sizes) {
    const root = noterVault ? noterVault(count) : vault(count);
    const cache = mkdtempSync(join(tmpdir(), "noter-bench-cache-"));
    const cold = measure("cold", root, cache);
    const warm = measure("restart", root, cache);
    console.log(
      `${count} notes: cold index ${cold.indexMs!.toFixed(0)} ms | restart ${warm.indexMs!.toFixed(0)} ms | ` +
        `Find ${noter ? '"1234"' : '"kernel"'} ${warm.findWordMs!.toFixed(1)} ms | ${noter ? '"the"' : '"note"'} (common) ${warm.findCommonMs!.toFixed(1)} ms | ` +
        `${noter ? '"wat"' : '"term1"'} (part of words) ${warm.findPartMs!.toFixed(1)} ms | regex ${warm.findRegexMs!.toFixed(1)} ms | ` +
        `whole words ${warm.findWholeMs!.toFixed(1)} ms | RAM ${warm.rssMb!.toFixed(0)} MB (cold ${cold.rssMb!.toFixed(0)} MB, peak ${cold.peakMb!.toFixed(0)} MB) | native ${warm.native ? "yes" : "no"} | matches ${JSON.stringify(warm.hits)}`,
    );
  }
}
