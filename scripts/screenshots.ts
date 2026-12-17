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
 * says whether the last run passed. If the app stops before the end (a
 * crash under Xvfb), the scenarios left are run again (one that stops it twice is skipped),
 * up to five runs.
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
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

// The scenario names, so a run cut short (the app can crash under Xvfb) resumes with the ones left.
const source = await Bun.file(join(root, "src", "e2e", "scenarios", "screenshots.ts")).text();
const names = [...source.matchAll(/^scenario\("(Screenshots: [^"]+)"/gm)].map((match) => match[1]!);
const shots = join(out, "readme");
rmSync(shots, { recursive: true, force: true });
mkdirSync(shots, { recursive: true });
let code = 0;
let left = only;
for (let attempt = 1; attempt <= 5 && left; attempt++) {
  const runOut = `${out}-run${attempt}`;
  const run = Bun.spawn([process.execPath, join(root, "scripts", "e2e.ts"), "--seed", "demo", "--only", left, "--out", runOut, ...(attempt > 1 ? [...passThrough.filter((arg) => arg !== "--no-build"), "--no-build"] : passThrough)], {
    cwd: root,
    stdout: "inherit",
    stderr: "inherit",
  });
  code = await run.exited;
  const taken = join(runOut, "readme");
  if (existsSync(taken)) for (const name of readdirSync(taken)) copyFileSync(join(taken, name), join(shots, name));
  let ran: string[] = [];
  try {
    ran = (JSON.parse(await Bun.file(join(runOut, "report.json")).text()).results as { name: string }[]).map((result) => result.name);
  } catch {
    /* no report: nothing ran */
  }
  const asked = left.split("|").map((part) => part.trim().toLowerCase());
  const missing = names.filter((name) => asked.some((part) => name.toLowerCase().includes(part)) && !ran.includes(name));
  if (!missing.length) break;
  if (!ran.length) {
    // The first one left stopped the app before it finished: skip it, go on with the rest.
    console.log(`\n"${missing[0]}" stopped the app; skipping it.`);
    missing.shift();
  }
  if (!missing.length) break;
  console.log(`\nThe run stopped early; again with the ${missing.length} scenario(s) left…`);
  left = missing.join("|");
}

const files = readdirSync(shots).filter((name) => name.endsWith(".png")).sort();
if (!files.length) {
  console.error(`No screenshots were taken (see ${out}-run1/app.log).`);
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
