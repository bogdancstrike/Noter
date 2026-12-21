#!/usr/bin/env bun
/**
 * Benchmarks the workspace index the way the app uses it: a vault of
 * synthetic notes (made once, in a temporary folder) indexed cold by the
 * Rust back end's library (native/src/rpc/library, through its requests
 * as the app asks them; the Node-API build of native/, test/helpers/native.ts),
 * read back on a restart, searched with Find in Notes, the graph built,
 * and the memory it holds.
 *
 *   bun scripts/bench-index.ts                     2,000 and 20,000 notes
 *   bun scripts/bench-index.ts --notes 5000        one size
 *   bun scripts/bench-index.ts --noter             Noter notes (.noter.html, test/helpers/notecorpus.ts) instead of Markdown
 *
 * Each measurement runs in a fresh process so memory is its own.
 * (The Bun back end's figures, before the switch to Tauri, are in
 * docs/PERFORMANCE-AUDIT.md and the README's history.)
 */
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { toHtml } from "../src/shared/serialize";
import { rpcNative } from "../test/helpers/native";
import { generatedVault } from "../test/helpers/notecorpus";
import { buildNative } from "./build-native";

/** A vault of `count` Noter notes (five pages each, every kind of block), made once. */
function noterNotesVault(count: number): string {
  const dir = join(tmpdir(), `noter-bench-notes-${count}`);
  if (existsSync(join(dir, "done"))) return dir;
  const notes = generatedVault(count * 5);
  notes.forEach((note, n) => {
    const folder = join(dir, `d${n % 100}`);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, `n${n}.noter.html`), toHtml(note.doc, new Date("2026-02-03T04:05:06.789Z")));
  });
  writeFileSync(join(dir, "done"), "");
  return dir;
}

const args = process.argv.slice(2);
const arg = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
/** Noter notes (`--noter`): a child gets it as its fifth argument. */
const noter = args[0] === "--child" ? args[4] === "noter" : args.includes("--noter");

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
  const run = Bun.spawnSync([process.execPath, import.meta.path, "--child", mode, root, cache, noter ? "noter" : "md"], { stderr: "inherit", env: { ...process.env, XDG_CACHE_HOME: cache } });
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
  buildNative(() => {});
  const native = rpcNative();
  if (!native) throw new Error("the Node-API build of native/ is missing: bun scripts/build-native.ts");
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
    }),
  );
}

if (args[0] === "--child") {
  await rustChild(args[1]!, args[2]!);
} else {
  const sizes = arg("--notes") ? [Number(arg("--notes"))] : [2000, 20000];
  console.log(`the Rust back end's library${noter ? " (Noter notes)" : ""}`);
  const noterVault = noter ? noterNotesVault : null;
  for (const count of sizes) {
    const root = noterVault ? noterVault(count) : vault(count);
    const cache = mkdtempSync(join(tmpdir(), "noter-bench-cache-"));
    const cold = measure("cold", root, cache);
    const warm = measure("restart", root, cache);
    console.log(
      `${count} notes: cold index ${cold.indexMs!.toFixed(0)} ms | restart ${warm.indexMs!.toFixed(0)} ms | ` +
        `Find ${noter ? '"1234"' : '"kernel"'} ${warm.findWordMs!.toFixed(1)} ms | ${noter ? '"the"' : '"note"'} (common) ${warm.findCommonMs!.toFixed(1)} ms | ` +
        `${noter ? '"wat"' : '"term1"'} (part of words) ${warm.findPartMs!.toFixed(1)} ms | regex ${warm.findRegexMs!.toFixed(1)} ms | ` +
        `whole words ${warm.findWholeMs!.toFixed(1)} ms | graph ${warm.graphMs!.toFixed(1)} ms | walk, nothing changed ${warm.refreshMs!.toFixed(1)} ms | RAM ${warm.rssMb!.toFixed(0)} MB (cold ${cold.rssMb!.toFixed(0)} MB, peak ${cold.peakMb!.toFixed(0)} MB) | matches ${JSON.stringify(warm.hits)}`,
    );
  }
}
