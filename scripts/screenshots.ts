#!/usr/bin/env bun
/**
 * Regenerates the README and documentation screenshots from the real app.
 *
 *   bun run screenshots              build the app, take every shot, copy them
 *   bun run screenshots --no-build   reuse the last app build
 *   bun run screenshots --only "kanban"   only the Screenshots scenarios whose name has the text
 *
 * Runs the "Screenshots:" e2e scenarios (src/e2e/scenarios/screenshots.ts)
 * with `--seed demo` (the demo vault of scripts/demo-vault.ts in a
 * throwaway HOME) into /tmp/noter-screenshots/ (a short path, since it
 * shows in the pictures), then copies its readme/*.png to
 * docs/screenshots/, each made smaller
 * with ffmpeg (a 256-colour palette; at most 1280 px wide) when ffmpeg is
 * there. Shots a failed scenario did take are still copied; the exit code
 * says whether every scenario passed.
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
// A short, neutral folder: its path shows in the pictures (status bar, search results).
const out = join(existsSync("/tmp") ? "/tmp" : tmpdir(), "noter-screenshots");
const target = join(root, "docs", "screenshots");
const args = process.argv.slice(2);
const onlyAt = args.indexOf("--only");
const only = onlyAt >= 0 ? `Screenshots: ${args[onlyAt + 1] ?? ""}`.trim() : "Screenshots";
const passThrough = args.filter((arg, i) => arg !== "--only" && (onlyAt < 0 || i !== onlyAt + 1));

const run = Bun.spawn([process.execPath, join(root, "scripts", "e2e.ts"), "--seed", "demo", "--only", only, "--out", out, ...passThrough], {
  cwd: root,
  stdout: "inherit",
  stderr: "inherit",
});
const code = await run.exited;

const shots = join(out, "readme");
const files = existsSync(shots) ? readdirSync(shots).filter((name) => name.endsWith(".png")).sort() : [];
if (!files.length) {
  console.error(`No screenshots were taken (see ${join(out, "app.log")}).`);
  process.exit(code || 1);
}

const hasFfmpeg = Bun.spawnSync(["ffmpeg", "-version"], { stdout: "ignore", stderr: "ignore" }).exitCode === 0;
const LIMIT = 300 * 1024;

/** A palette PNG of `from` at `colours` colours, at most 1280 px wide. */
function quantise(from: string, to: string, colours: number, dither: string): boolean {
  const filter = `scale='min(1280,iw)':-2:flags=lanczos,split[a][b];[a]palettegen=max_colors=${colours}:stats_mode=full[p];[b][p]paletteuse=dither=${dither}`;
  const result = Bun.spawnSync(["ffmpeg", "-loglevel", "error", "-y", "-i", from, "-vf", filter, "-frames:v", "1", to], { stdout: "ignore", stderr: "pipe" });
  return result.exitCode === 0;
}

mkdirSync(target, { recursive: true });
let total = 0;
for (const name of files) {
  const from = join(shots, name);
  const to = join(target, name);
  let done = false;
  if (hasFfmpeg) {
    // Fewer colours only when the picture is still too big.
    for (const [colours, dither] of [[256, "sierra2_4a"], [192, "bayer:bayer_scale=5"], [128, "bayer:bayer_scale=5"]] as const) {
      if (!quantise(from, to, colours, dither)) break;
      done = true;
      if (statSync(to).size <= LIMIT) break;
    }
  }
  if (!done) copyFileSync(from, to);
  const size = statSync(to).size;
  total += size;
  console.log(`  ${name.padEnd(34)} ${Math.round(size / 1024)} KB`);
}
console.log(`\n${files.length} screenshots copied to docs/screenshots/ (${Math.round(total / 1024)} KB)${hasFfmpeg ? "" : "; ffmpeg not found, so not made smaller"}.`);
process.exit(code);
