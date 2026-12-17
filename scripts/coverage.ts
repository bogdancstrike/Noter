/**
 * Coverage over the whole of src/, not just the files tests happen to load.
 *
 *   bun run coverage            # run the suite, then report
 *   bun run coverage --report   # report on the last run's coverage/lcov.info
 *   bun run coverage --min=95   # fail (exit 1) below 95% of lines
 *
 * `bun test --coverage` only lists the files some test imported, so a file
 * nothing imports would not count at all. This script lists every
 * src/**\/*.ts (tests and the exclusions below left out) and counts a file
 * missing from the report as 0% of its lines (estimated as its non-blank,
 * non-comment lines) and 0 of its functions (estimated from the
 * `function` / `=>` / method shapes in it). src/allmodules.test.ts imports
 * every module, so normally nothing is missing and every number is Bun's own.
 *
 * Output: a table of the worst files, the totals, and coverage/summary.json.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { Glob } from "bun";

const ROOT = join(import.meta.dir, "..");
const LCOV = join(ROOT, "coverage", "lcov.info");

/**
 * What is not measured, and why (docs/TESTING.md › Coverage):
 * - src/e2e/: the end-to-end scenarios run inside the real app's webview
 *   (bun run e2e), driven by real input; they are tests, not product code.
 * - src/bun/e2e.ts: the Bun half of that harness. It presses keys and
 *   clicks on the real X display (libXtst through bun:ffi) and grabs
 *   screenshots with ffmpeg, so most of it cannot run without a GUI. Its
 *   message bridge is still unit-tested (src/bun/e2e.test.ts).
 */
export const EXCLUDED: { glob: string; why: string }[] = [
  { glob: "src/e2e/**", why: "end-to-end scenarios: test code that runs inside the real app (bun run e2e)" },
  { glob: "src/bun/e2e.ts", why: "the e2e harness's Bun side: real X11 input and screenshots, needs a display" },
];

interface FileCoverage {
  file: string;
  lines: number;
  linesHit: number;
  functions: number;
  functionsHit: number;
  loaded: boolean;
}

export function parseLcov(text: string): Map<string, FileCoverage> {
  const out = new Map<string, FileCoverage>();
  let current: FileCoverage | null = null;
  for (const line of text.split("\n")) {
    if (line.startsWith("SF:")) {
      current = { file: line.slice(3), lines: 0, linesHit: 0, functions: 0, functionsHit: 0, loaded: true };
    } else if (!current) {
      continue;
    } else if (line.startsWith("LF:")) current.lines = Number(line.slice(3));
    else if (line.startsWith("LH:")) current.linesHit = Number(line.slice(3));
    else if (line.startsWith("FNF:")) current.functions = Number(line.slice(4));
    else if (line.startsWith("FNH:")) current.functionsHit = Number(line.slice(4));
    else if (line === "end_of_record") {
      // The same file can appear once per worker; the run that saw most of it wins.
      const seen = out.get(current.file);
      if (!seen || current.linesHit > seen.linesHit) out.set(current.file, current);
      current = null;
    }
  }
  return out;
}

/** Lines that would count in a file nothing loaded: not blank, not only a comment or a brace. */
export function estimateLines(source: string): number {
  let count = 0;
  let inBlock = false;
  for (const raw of source.split("\n")) {
    const line = raw.trim();
    if (inBlock) {
      if (line.includes("*/")) inBlock = false;
      continue;
    }
    if (line.startsWith("/*")) {
      if (!line.includes("*/")) inBlock = true;
      continue;
    }
    if (!line || line.startsWith("//") || /^[})\];,]+$/.test(line) || line.startsWith("import ") || line.startsWith("export type ") || line.startsWith("type ") || line.startsWith("interface ")) continue;
    count++;
  }
  return count;
}

export function estimateFunctions(source: string): number {
  return (source.match(/\bfunction\b|=>|^\s+(?:async\s+)?[a-zA-Z_$][\w$]*\s*\([^)]*\)\s*(?::[^{]+)?\{/gm) ?? []).length;
}

function excluded(file: string): boolean {
  return EXCLUDED.some((rule) => new Glob(rule.glob).match(file));
}

export function sourceFiles(root = ROOT): string[] {
  const files: string[] = [];
  for (const file of new Glob("src/**/*.ts").scanSync({ cwd: root })) {
    if (file.endsWith(".test.ts") || file.endsWith(".d.ts") || excluded(file)) continue;
    files.push(file);
  }
  return files.sort();
}

const pct = (hit: number, all: number) => (all ? (100 * hit) / all : 100);
const fmt = (value: number) => value.toFixed(2).padStart(6);

function main(): void {
  const args = process.argv.slice(2);
  const min = Number(args.find((arg) => arg.startsWith("--min="))?.slice(6) ?? "0");
  const reportOnly = args.includes("--report");
  const passThrough = args.filter((arg) => !arg.startsWith("--min=") && arg !== "--report");

  if (!reportOnly) {
    const run = Bun.spawnSync(
      ["bun", "test", "--parallel", "--coverage", "--coverage-reporter=lcov", "--coverage-dir=coverage", "--dots", ...passThrough],
      { cwd: ROOT, stdout: "inherit", stderr: "inherit" },
    );
    if (run.exitCode !== 0) console.error(`\nbun test exited with ${run.exitCode}; reporting the coverage it wrote anyway.\n`);
  }
  if (!existsSync(LCOV)) {
    console.error(`No ${relative(ROOT, LCOV)}: run without --report first.`);
    process.exit(1);
  }

  const measured = parseLcov(readFileSync(LCOV, "utf8"));
  const rows: FileCoverage[] = [];
  for (const file of sourceFiles()) {
    const hit = measured.get(file);
    if (hit) {
      rows.push(hit);
      continue;
    }
    const source = readFileSync(join(ROOT, file), "utf8");
    rows.push({ file, lines: estimateLines(source), linesHit: 0, functions: estimateFunctions(source), functionsHit: 0, loaded: false });
  }

  const total = rows.reduce(
    (sum, row) => ({
      lines: sum.lines + row.lines,
      linesHit: sum.linesHit + row.linesHit,
      functions: sum.functions + row.functions,
      functionsHit: sum.functionsHit + row.functionsHit,
    }),
    { lines: 0, linesHit: 0, functions: 0, functionsHit: 0 },
  );
  const linePct = pct(total.linesHit, total.lines);
  const fnPct = pct(total.functionsHit, total.functions);

  const worst = [...rows]
    .filter((row) => row.linesHit < row.lines)
    .sort((a, b) => b.lines - b.linesHit - (a.lines - a.linesHit))
    .slice(0, 30);
  console.log("\nMost uncovered lines (src/, all files):");
  console.log(`  ${"file".padEnd(48)} ${"lines %".padStart(7)} ${"funcs %".padStart(7)} ${"missed".padStart(6)}`);
  for (const row of worst) {
    const name = row.loaded ? row.file : `${row.file} (never loaded)`;
    console.log(`  ${name.padEnd(48)} ${fmt(pct(row.linesHit, row.lines))}% ${fmt(pct(row.functionsHit, row.functions))}% ${String(row.lines - row.linesHit).padStart(6)}`);
  }
  const unloaded = rows.filter((row) => !row.loaded);
  if (unloaded.length) console.log(`\n${unloaded.length} file(s) no test loaded, counted as 0%: ${unloaded.map((row) => row.file).join(", ")}`);
  console.log(`\nExcluded: ${EXCLUDED.map((rule) => `${rule.glob} (${rule.why})`).join("; ")}`);
  console.log(`\nAll of src/ (${rows.length} files): lines ${linePct.toFixed(2)}% (${total.linesHit}/${total.lines}), functions ${fnPct.toFixed(2)}% (${total.functionsHit}/${total.functions})`);

  writeFileSync(
    join(ROOT, "coverage", "summary.json"),
    JSON.stringify({ linePct, functionPct: fnPct, ...total, files: rows, excluded: EXCLUDED }, null, 2),
  );
  if (min && linePct < min) {
    console.error(`Line coverage ${linePct.toFixed(2)}% is below the ${min}% minimum.`);
    process.exit(1);
  }
}

if (import.meta.main) main();
