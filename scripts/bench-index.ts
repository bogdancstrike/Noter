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
 *   bun scripts/bench-index.ts --rust              the Rust back end's library (native/src/rpc/library, the
 *                                                  Tauri app's), through its requests; the graph timed too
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
/** The Rust back end's library (`--rust`): a child gets it as its seventh argument. */
const rust = args[0] === "--child" ? args[6] === "rust" : args.includes("--rust");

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
  const run = Bun.spawnSync([process.execPath, import.meta.path, "--child", mode, root, cache, source, noter ? "noter" : "md", rust ? "rust" : "ts"], { stderr: "inherit", env: { ...process.env, XDG_CACHE_HOME: cache } });
  const line = run.stdout.toString().trim().split("\n").pop()!;
  return JSON.parse(line);
}

/** The best of three runs of `run`, in ms, and what it last gave. */
function best<T>(run: () => T): { ms: number; value: T } {
  let ms = Infinity;
  let value!: T;
  for (let round = 0; round < 3; round += 1) {
    const t = performance.now();
    value = run();
    ms = Math.min(ms, performance.now() - t);
  }
  return { ms, value };
}

async function peakMb(): Promise<number> {
  // This process's peak RSS (VmHWM starts again at exec).
  const hwm = /VmHWM:\s+(\d+) kB/.exec(await Bun.file("/proc/self/status").text());
  return hwm ? (Number(hwm[1]) * 1024) / 1e6 : 0;
}

/**
 * The Rust back end's library through its requests, as the Tauri app asks them: Find in notes walks
 * the disk first each time (as there), so its times include that walk. The index on disk is the
 * library's own (`$XDG_CACHE_HOME/noter/index`, the cache folder here).
 */
async function rustChild(mode: string, root: string): Promise<void> {
  const native = (await import(join(source, "src/bun/native.ts"))).native() as { RpcBackend: new (config: string, scheme: string, frame: boolean) => { dispatch(method: string, params: string): string } };
  const home = mkdtempSync(join(tmpdir(), "noter-bench-home-"));
  mkdirSync(join(home, "Noter"), { recursive: true });
  writeFileSync(join(home, "Noter", "preferences.json"), JSON.stringify({ recent: [], settings: { vaultFolder: root } }));
  const backend = new native.RpcBackend(JSON.stringify({ home, argv: [], cwd: home }), "light", true);
  const ask = (method: string, params: unknown) => {
    const envelope = JSON.parse(backend.dispatch(method, JSON.stringify(params))) as { ok: boolean; value: Record<string, unknown>; error?: string };
    if (!envelope.ok) throw new Error(`${method}: ${envelope.error}`);
    return envelope.value;
  };
  const plain = { caseSensitive: false, wholeWord: false, regex: false };
  const search = (query: string, options = plain) => ask("searchLibrary", { query, options, exclude: [], limit: 500 });
  const started = performance.now();
  const first = search("");
  const indexMs = performance.now() - started;
  if (mode === "cold") {
    // The index is written 2 s after a change: wait for it, so the restart reads it back.
    await Bun.sleep(2600);
  }
  const find = (text: string, options = plain) => {
    const { ms, value } = best(() => search(text, options));
    return { ms, hits: value.matchCount as number };
  };
  find("warm up");
  const [rare, often, piece, pattern] = noter ? ["1234", "the", "wat", "wat[a-z]+r"] : ["kernel", "note", "term1", "term1[0-9]+x"];
  const word = find(rare!);
  const common = find(often!);
  const part = find(piece!);
  const regex = find(pattern!, { ...plain, regex: true });
  const whole = find(noter ? "water" : rare!, { ...plain, wholeWord: true });
  // The graph: the first one builds the workspace's resolved links; then as the view asks again.
  const graphFirst = best(() => ask("workspaceGraph", { refs: [] }));
  const graph = best(() => ask("workspaceGraph", { refs: [] }));
  // Find in notes walks the disk first: an empty query is that walk alone.
  const refreshMs = best(() => search("")).ms;
  Bun.gc(true);
  console.log(
    JSON.stringify({
      notes: first.fileCount,
      indexMs,
      findWordMs: word.ms,
      findCommonMs: common.ms,
      findPartMs: part.ms,
      findRegexMs: regex.ms,
      findWholeMs: whole.ms,
      graphMs: graph.ms,
      graphFirstMs: graphFirst.ms,
      refreshMs,
      hits: [word.hits, common.hits, part.hits, regex.hits, whole.hits],
      rssMb: process.memoryUsage().rss / 1e6,
      peakMb: await peakMb(),
      native: 1,
    }),
  );
}

async function child(mode: string, root: string, cache: string): Promise<void> {
  if (rust) return rustChild(mode, root);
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
  // A walk of the disk that finds nothing changed: Find in notes does one first in the app (`afterRefresh`).
  await Bun.sleep(5); // out of the turn the first refresh settled in
  const refreshMs = best(() => store.refresh(0)).ms;
  // The Noter vault's words are common English (test/helpers/notecorpus.ts); its titles carry the note's number.
  const [rare, often, piece, pattern] = noter ? ["1234", "the", "wat", "wat[a-z]+r"] : ["kernel", "note", "term1", "term1[0-9]+x"];
  const word = find(rare!);
  const common = find(often!);
  const part = find(piece!);
  const regex = find(pattern!, { ...plain, regex: true });
  const whole = find(noter ? "water" : rare!, { ...plain, wholeWord: true });
  // The graph (bun/workspacerpc.ts): over the store's workspace, as the view asks it.
  let graphMs = Number.NaN;
  if (store.workspace) {
    const { workspaceGraph } = await import(join(source, "src/shared/workspaceindex.ts"));
    // Through JSON both ways, as the answer crosses to the view.
    graphMs = best(() => JSON.parse(JSON.stringify(workspaceGraph(store.workspace(), { refs: [] })))).ms;
  }
  Bun.gc(true);
  const rss = process.memoryUsage().rss / 1e6;
  const peak = await peakMb();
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
      graphMs,
      refreshMs,
      rssMb: rss,
      peakMb: peak,
      native: engine.wordTable?.().name === "native" ? 1 : 0,
    }),
  );
}

if (args[0] === "--child") {
  await child(args[1]!, args[2]!, args[3]!);
} else {
  const sizes = arg("--notes") ? [Number(arg("--notes"))] : [2000, 20000];
  console.log(`source: ${source}${rust ? " (Rust back end)" : ""}${process.env.NOTER_NATIVE === "0" ? " (NOTER_NATIVE=0)" : ""}${noter ? ` (Noter notes${process.env.NOTER_NATIVE_NOTE_INDEX === "0" ? ", entries in TypeScript" : ""})` : ""}`);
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
        `whole words ${warm.findWholeMs!.toFixed(1)} ms | graph ${warm.graphMs!.toFixed(1)} ms | walk, nothing changed ${warm.refreshMs!.toFixed(1)} ms | RAM ${warm.rssMb!.toFixed(0)} MB (cold ${cold.rssMb!.toFixed(0)} MB, peak ${cold.peakMb!.toFixed(0)} MB) | native ${warm.native ? "yes" : "no"} | matches ${JSON.stringify(warm.hits)}`,
    );
  }
}
