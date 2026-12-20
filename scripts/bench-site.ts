#!/usr/bin/env bun
/**
 * Site build speed and memory, script against Rust, on generated vaults
 * (test/helpers/sitecorpus.ts `generatedVault`) as knowledge bases.
 *
 *   bun scripts/bench-site.ts                       the table: 2k, 20k, 100k pages, both builders
 *   bun scripts/bench-site.ts --pages 20000         those sizes only (comma-separated)
 *   bun scripts/bench-site.ts --one ts|rust --pages N   one run (what the table spawns)
 *
 * Each run is its own process, so peak RSS is that build's. The vault is
 * made before the clock starts; its RSS is reported as the baseline. Both
 * builders must make the same files: each run prints a SHA-256 of every
 * path and byte, and the table says whether they match.
 */
import { buildNative } from "./build-native";
import { generatedVault } from "../test/helpers/sitecorpus";
import { buildSite } from "../src/shared/sitebuilder";
import { buildSiteRust } from "../src/bun/sitebuild";

const BUILT_AT = new Date("2026-02-03T04:05:06.789Z");

function arg(name: string): string | undefined {
  const at = process.argv.indexOf(name);
  return at >= 0 ? process.argv[at + 1] : undefined;
}

const mb = (bytes: number) => Math.round(bytes / 1024 / 1024);

async function one(engine: "ts" | "rust", pages: number): Promise<void> {
  const notes = generatedVault(pages);
  Bun.gc(true);
  const baseline = process.memoryUsage().rss;
  const options = { title: "Bench", knowledgeBase: true, builtAt: BUILT_AT };
  const started = performance.now();
  const files = engine === "ts" ? buildSite(notes, options).files : buildSiteRust(notes, options)?.files;
  const ms = performance.now() - started;
  if (!files) throw new Error("the native module is not loaded");
  const hash = new Bun.CryptoHasher("sha256");
  let bytes = 0;
  for (const file of files) {
    hash.update(file.path);
    hash.update(file.content);
    bytes += typeof file.content === "string" ? Buffer.byteLength(file.content) : file.content.byteLength;
  }
  // maxRSS is in kilobytes.
  const peak = process.resourceUsage().maxRSS * 1024;
  console.log(JSON.stringify({ engine, pages, ms: Math.round(ms), baselineMb: mb(baseline), peakMb: mb(peak), files: files.length, siteMb: mb(bytes), sha: hash.digest("hex").slice(0, 16) }));
}

async function table(sizes: number[]): Promise<void> {
  buildNative(() => {});
  const rows: Record<string, unknown>[] = [];
  for (const pages of sizes) {
    for (const engine of ["ts", "rust"] as const) {
      const run = Bun.spawnSync([process.execPath, import.meta.path, "--one", engine, "--pages", String(pages)], { stdout: "pipe", stderr: "inherit" });
      const line = run.stdout.toString().trim().split("\n").pop() ?? "";
      try {
        rows.push(JSON.parse(line));
      } catch {
        rows.push({ engine, pages, error: `exit ${run.exitCode}` });
      }
    }
  }
  console.log("pages    builder  build ms  baseline MB  peak RSS MB  files    site MB  sha");
  for (const row of rows) {
    console.log(
      [String(row.pages).padEnd(8), String(row.engine).padEnd(8), String(row.ms ?? row.error).padStart(8), String(row.baselineMb ?? "").padStart(11), String(row.peakMb ?? "").padStart(12), String(row.files ?? "").padStart(7), String(row.siteMb ?? "").padStart(9), String(row.sha ?? "")].join("  "),
    );
  }
  for (const pages of sizes) {
    const [ts, rust] = ["ts", "rust"].map((engine) => rows.find((row) => row.pages === pages && row.engine === engine));
    if (ts?.sha && rust?.sha) console.log(`${pages} pages: ${ts.sha === rust.sha ? "the same files" : "DIFFERENT FILES"}, Rust ${((ts.ms as number) / (rust.ms as number)).toFixed(1)}× faster`);
  }
}

if (import.meta.main) {
  const pages = (arg("--pages") ?? "2000,20000,100000").split(",").map(Number);
  const engine = arg("--one");
  if (engine === "ts" || engine === "rust") await one(engine, pages[0]!);
  else await table(pages);
}
