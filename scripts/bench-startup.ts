#!/usr/bin/env bun
/**
 * Start-up time and idle memory of the real app (desktop/, the release
 * build desktop/target/release/noter-tauri, built first unless
 * --no-build), under Xvfb with a throwaway HOME: the demo vault
 * (scripts/demo-vault.ts, its main note open), plus N synthetic Markdown
 * notes in the vault when asked.
 *
 *   bun scripts/bench-startup.ts                    demo vault, 3 starts
 *   bun scripts/bench-startup.ts --notes 100000     plus 100,000 notes (made once in the temp folder)
 *   bun scripts/bench-startup.ts --runs 5 --idle 20 starts, and seconds to wait before the memory sample
 *   bun scripts/bench-startup.ts --no-build         the last build as it is
 *   bun scripts/bench-startup.ts --binary <path>    another noter-tauri (an installed package's)
 *
 * Prints each start's NOTER_TIMING steps (the view's `STARTUP` lines,
 * timed here in ms since the app was started), then the medians, then
 * the resident memory (RSS, and PSS where the kernel gives it) of every
 * process of the app once it has been idle for `--idle` seconds: the app
 * (its Rust back end in the same process) and WebKit's web and network
 * processes. Earlier figures (the Electrobun build) are kept in
 * docs/PERFORMANCE-AUDIT.md and the README's Performance section.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const args = process.argv.slice(2);
const arg = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const notes = Number(arg("--notes") ?? 0);
const runs = Number(arg("--runs") ?? 3);
const idle = Number(arg("--idle") ?? 8);
/** With --big N: the note open at start is a generated one of about N MB (many pages of text and tables). */
const bigMb = Number(arg("--big") ?? 0);
if (args.includes("--help")) {
  console.log("bun scripts/bench-startup.ts [--notes N] [--runs N] [--idle S] [--big MB] [--no-build] [--binary <noter-tauri>]");
  process.exit(0);
}
const binaryArg = arg("--binary");
const appBinary = binaryArg ? resolve(binaryArg) : join(root, "desktop", "target", "release", "noter-tauri");

/** cargo from PATH, or rustup's usual place. */
function cargo(): string {
  const home = join(process.env.HOME ?? "", ".cargo", "bin", "cargo");
  return Bun.which("cargo") ?? (existsSync(home) ? home : "cargo");
}

if (!binaryArg && !args.includes("--no-build")) {
  for (const [cmd, cwd] of [[["bun", "scripts/build-views.ts"], root], [[cargo(), "build", "--release"], join(root, "desktop")]] as const) {
    const built = Bun.spawnSync([...cmd], { cwd, stdout: "inherit", stderr: "inherit" });
    if (built.exitCode !== 0) throw new Error(`${cmd.join(" ")} failed`);
  }
}
if (!existsSync(appBinary)) throw new Error(`No app build at ${appBinary}: run without --no-build`);

/** `count` Markdown notes, 20 paragraphs each, links and tags, in 200 folders (as bench-index.ts makes them). */
function bulk(count: number): string {
  const dir = join(tmpdir(), `noter-startup-${count}`);
  if (existsSync(join(dir, "done"))) return dir;
  mkdirSync(dir, { recursive: true });
  const words = "alpha beta gamma delta oauth kernel rust bun webview index search token parser graph canvas zone node link".split(" ");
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

/** Every process under `pid` (itself included). */
function tree(pid: number): number[] {
  const children = new Map<number, number[]>();
  for (const name of readdirSync("/proc")) {
    if (!/^\d+$/.test(name)) continue;
    try {
      const stat = readFileSync(`/proc/${name}/stat`, "utf8");
      const ppid = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]);
      if (!children.has(ppid)) children.set(ppid, []);
      children.get(ppid)!.push(Number(name));
    } catch {
      /* gone */
    }
  }
  const out: number[] = [];
  const visit = (p: number) => {
    out.push(p);
    for (const c of children.get(p) ?? []) visit(c);
  };
  visit(pid);
  return out;
}

type Memory = { name: string; rss: number; pss: number; uss: number };

/**
 * Each process's RSS, PSS and USS (its private pages: Private_Clean +
 * Private_Dirty). PSS splits shared pages among every process mapping
 * them, so other WebKit apps running beside the bench move it; USS does
 * not, and is the figure to compare between builds.
 */
function memory(pid: number): Memory[] {
  const out: Memory[] = [];
  for (const p of tree(pid)) {
    try {
      const name = readFileSync(`/proc/${p}/comm`, "utf8").trim();
      if (["xvfb-run", "Xvfb", "dbus-run-sessio", "dbus-daemon", "sh"].includes(name)) continue;
      const rss = Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${p}/status`, "utf8"))?.[1] ?? 0) / 1024;
      let pss = 0;
      let uss = 0;
      try {
        const rollup = readFileSync(`/proc/${p}/smaps_rollup`, "utf8");
        const kb = (field: string) => Number(new RegExp(`^${field}:\\s+(\\d+)`, "m").exec(rollup)?.[1] ?? 0);
        pss = kb("Pss") / 1024;
        uss = (kb("Private_Clean") + kb("Private_Dirty")) / 1024;
      } catch {
        /* not readable */
      }
      out.push({ name, rss, pss, uss });
    } catch {
      /* gone */
    }
  }
  return out;
}

const base = join(tmpdir(), `noter-startup-home-${process.pid}`);
const extra = notes ? bulk(notes) : null;
const steps = new Map<string, number[]>();
let lastMemory: Memory[] = [];
/** Each warm run's memory, by process name, for the medians. */
const memories: Memory[][] = [];
rmSync(base, { recursive: true, force: true });
mkdirSync(join(base, "Notes"), { recursive: true });
const { writeDemoVault } = await import("./demo-vault");
writeDemoVault(join(base, "Notes"), { settingsDir: join(base, "Noter") });
if (bigMb) {
  const { emptyDoc, newPage, paragraph } = await import("../src/shared/document");
  const { toHtml } = await import("../src/shared/serialize");
  const doc = emptyDoc("Big note");
  const words = "alpha beta gamma delta kernel parser graph canvas zone node link token".split(" ");
  let size = 0;
  doc.pages = [];
  for (let p = 0; size < bigMb * 1e6; p += 1) {
    const blocks = [];
    for (let b = 0; b < 200; b += 1) {
      let text = `<b>Page ${p}</b> paragraph ${b}: `;
      for (let w = 0; w < 40; w += 1) text += `${words[(p * 31 + b * 7 + w * w) % words.length]} `;
      blocks.push(paragraph(text));
      size += text.length + 80;
    }
    doc.pages.push(newPage(`Page ${p}`, blocks));
  }
  const path = join(base, "Notes", "Big note.noter.html");
  writeFileSync(path, toHtml(doc));
  writeFileSync(join(base, "Noter", "session.json"), JSON.stringify({ version: 1, active: 0, tabs: [{ path, draft: null, format: "noter", pageId: doc.pages[0]!.id }], savedAt: new Date().toISOString() }));
}
// The bulk notes are linked in (a symlinked folder is walked as the vault's own).
if (extra) await Bun.spawn(["ln", "-s", extra, join(base, "Notes", "bulk")]).exited;
// One HOME for every run: the first start is a first run (no index on disk, nothing
// in the web view's storage); the others are ordinary restarts.
for (let run = 0; run < runs; run += 1) {
  const { WAYLAND_DISPLAY: _wayland, ...env } = process.env;
  const started = performance.now();
  const proc = Bun.spawn(["setsid", "xvfb-run", "-a", "-s", "-screen 0 1600x1000x24", "dbus-run-session", "--", appBinary], {
    cwd: root,
    env: {
      ...env,
      // GTK must open the window in Xvfb, never on the desktop's Wayland display.
      GDK_BACKEND: "x11",
      HOME: base,
      XDG_CONFIG_HOME: join(base, ".config"),
      XDG_CACHE_HOME: join(base, ".cache"),
      XDG_DATA_HOME: join(base, ".local", "share"),
      NOTER_TIMING: "1",
      LIBGL_ALWAYS_SOFTWARE: "1",
      WEBKIT_DISABLE_DMABUF_RENDERER: "1",
      GTK_A11Y: "none",
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  const seen: [string, number][] = [];
  let ready = false;
  const read = async (stream: ReadableStream<Uint8Array>) => {
    const decoder = new TextDecoder();
    let rest = "";
    for await (const chunk of stream) {
      rest += decoder.decode(chunk, { stream: true });
      const lines = rest.split("\n");
      rest = lines.pop() ?? "";
      for (const line of lines) {
        // The view's STARTUP steps, as the app prints them with NOTER_TIMING=1 (desktop/src/main.rs).
        const m = /\[view\] STARTUP (.*)$/.exec(line);
        if (!m) continue;
        const step = `view: ${m[1]!.replace(/\(\d+ ms after/, "(… after")}`;
        seen.push([step, Math.round(performance.now() - started)]);
        if (step.startsWith("view: ready")) ready = true;
      }
    }
  };
  void read(proc.stdout);
  void read(proc.stderr);
  const deadline = Date.now() + 120_000;
  while (!ready && Date.now() < deadline) await Bun.sleep(50);
  await Bun.sleep(idle * 1000);
  lastMemory = memory(proc.pid);
  if (run > 0 || runs === 1) memories.push(lastMemory);
  // setsid made the app's processes a group of their own: end all of them.
  for (const p of tree(proc.pid)) {
    try {
      process.kill(p, "SIGKILL");
    } catch {
      /* gone */
    }
  }
  try {
    process.kill(-proc.pid, "SIGKILL");
  } catch {
    /* gone */
  }
  await Promise.race([proc.exited, Bun.sleep(3000)]);
  console.log(`run ${run + 1}${run === 0 ? " (first run)" : ""}:`);
  for (const [step, ms] of seen) {
    console.log(`  ${String(ms).padStart(6)} ms  ${step}`);
    if (run > 0 || runs === 1) {
      if (!steps.has(step)) steps.set(step, []);
      steps.get(step)!.push(ms);
    }
  }
  if (!ready) console.log("  (the view never said it was ready)");
}
rmSync(base, { recursive: true, force: true });

const median = (list: number[]) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)]!;
console.log(`\nmedian of the warm starts${notes ? ` (${notes} extra notes)` : ""}:`);
for (const [step, list] of steps) console.log(`  ${String(median(list)).padStart(6)} ms  ${step}`);
console.log(`\nmemory after ${idle} s idle (last run):`);
let rss = 0;
let pss = 0;
let uss = 0;
for (const m of lastMemory) {
  console.log(`  ${m.name.padEnd(18)} RSS ${m.rss.toFixed(0).padStart(5)} MB   PSS ${m.pss.toFixed(0).padStart(5)} MB   USS ${m.uss.toFixed(0).padStart(5)} MB`);
  rss += m.rss;
  pss += m.pss;
  uss += m.uss;
}
console.log(`  ${"total".padEnd(18)} RSS ${rss.toFixed(0).padStart(5)} MB   PSS ${pss.toFixed(0).padStart(5)} MB   USS ${uss.toFixed(0).padStart(5)} MB`);
console.log(`\nmemory after ${idle} s idle, median of the warm starts:`);
for (const name of [...new Set(memories.flat().map((m) => m.name))]) {
  const of = (pick: (m: Memory) => number) => median(memories.map((list) => list.filter((m) => m.name === name).reduce((sum, m) => sum + pick(m), 0)));
  console.log(`  ${name.padEnd(18)} RSS ${of((m) => m.rss).toFixed(0).padStart(5)} MB   PSS ${of((m) => m.pss).toFixed(0).padStart(5)} MB   USS ${of((m) => m.uss).toFixed(0).padStart(5)} MB`);
}
