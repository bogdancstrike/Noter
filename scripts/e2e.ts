#!/usr/bin/env bun
/**
 * Runs the end-to-end scenarios (src/e2e/) against the real app.
 *
 *   bun run e2e                 build the app, run every scenario
 *   bun run e2e --only "[ ]"    only scenarios whose name contains the text
 *   bun run e2e --no-build      reuse the last app build
 *   bun run e2e --out <dir>     write home, shots and report there (parallel runs)
 *   bun run e2e --seed demo     start on the demo vault (scripts/demo-vault.ts) in ~/Notes
 *
 * The app runs under Xvfb (a virtual X screen, 1600×1000) with HOME set to
 * a fresh folder in build/e2e/home, so the person's own notes, settings
 * and vault are never touched. Input is real (bun/e2e.ts drives X11
 * through XTest). Screenshots of failures land in build/e2e/shots/, and a
 * report in build/e2e/report.json. Exits 1 when any scenario fails.
 */
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dir, "..");

// One run at a time: building the app and its virtual screen are shared, so
// parallel callers (agents) queue on a lock file instead of colliding.
if (!process.env.NOTER_E2E_LOCKED) {
  mkdirSync(join(root, "build"), { recursive: true });
  const locked = Bun.spawn(["flock", join(root, "build", ".e2e.lock"), process.execPath, import.meta.path, ...process.argv.slice(2)], {
    stdout: "inherit",
    stderr: "inherit",
    env: { ...process.env, NOTER_E2E_LOCKED: "1" },
  });
  process.exit(await locked.exited);
}
// --out <dir>: a separate folder, so several runs (agents) never share one.
const outArg = process.argv.includes("--out") ? process.argv[process.argv.indexOf("--out") + 1] : undefined;
const out = outArg ? resolve(outArg) : join(root, "build", "e2e");
const args = process.argv.slice(2);
const only = args.includes("--only") ? args[args.indexOf("--only") + 1] ?? "" : "";
const build = !args.includes("--no-build");
const seed = args.includes("--seed") ? args[args.indexOf("--seed") + 1] ?? "" : "";
if (seed && seed !== "demo") throw new Error(`Unknown --seed "${seed}" (only "demo")`);

const launcher = join(root, "build", "dev-linux-x64", "Noter-dev", "bin", "launcher");

async function run(cmd: string[], cwd = root): Promise<void> {
  const proc = Bun.spawn(cmd, { cwd, stdout: "inherit", stderr: "inherit" });
  if ((await proc.exited) !== 0) throw new Error(`${cmd.join(" ")} failed`);
}

if (build) {
  console.log("Building the app…");
  await run(["bunx", "electrobun", "build"]);
}
if (!existsSync(launcher)) throw new Error(`No app build at ${launcher}; run without --no-build`);

rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, "home"), { recursive: true });
if (seed === "demo") {
  // Notes in the throwaway HOME's ~/Notes (the vault); settings and the session in ~/Noter (bun/files.ts ROOT_DIR).
  const { writeDemoVault } = await import("./demo-vault");
  writeDemoVault(join(out, "home", "Notes"), { settingsDir: join(out, "home", "Noter") });
}

const bundled = await Bun.build({
  entrypoints: [join(root, "src", "e2e", "index.ts")],
  target: "browser",
  define: { NOTER_E2E_ONLY: JSON.stringify(only) },
});
if (!bundled.success) {
  for (const log of bundled.logs) console.error(log);
  throw new Error("Could not bundle the scenarios");
}
const bundlePath = join(out, "bundle.js");
writeFileSync(bundlePath, await bundled.outputs[0]!.text());

console.log(`Running scenarios${only ? ` matching "${only}"` : ""} in the real app…`);
const proc = Bun.spawn(["xvfb-run", "-a", "-s", "-screen 0 1600x1000x24", "dbus-run-session", "--", launcher], {
  cwd: root,
  env: {
    ...process.env,
    HOME: join(out, "home"),
    NOTER_E2E: bundlePath,
    NOTER_E2E_OUT: out,
    // A software renderer: Xvfb has no GPU.
    LIBGL_ALWAYS_SOFTWARE: "1",
    WEBKIT_DISABLE_DMABUF_RENDERER: "1",
    GTK_A11Y: "none",
  },
  stdout: "pipe",
  stderr: "pipe",
});

type Result = { name: string; ok: boolean; error?: string; ms: number };
const results: Result[] = [];
let summary: { passed: number; failed: number; timeout?: boolean } | null = null;
const log: string[] = [];

async function read(stream: ReadableStream<Uint8Array>): Promise<void> {
  const decoder = new TextDecoder();
  let rest = "";
  for await (const chunk of stream) {
    rest += decoder.decode(chunk, { stream: true });
    const lines = rest.split("\n");
    rest = lines.pop() ?? "";
    for (const line of lines) {
      log.push(line);
      const at = line.indexOf("E2E-");
      if (at < 0) continue;
      const text = line.slice(at);
      if (text.startsWith("E2E-RESULT ")) {
        const result = JSON.parse(text.slice(11)) as Result;
        results.push(result);
        console.log(`${result.ok ? "  ✓" : "  ✗"} ${result.name}${result.ok ? "" : `\n      ${result.error}`}`);
      } else if (text.startsWith("E2E-DONE ")) summary = JSON.parse(text.slice(9));
      else if (text.startsWith("E2E-LOG ")) console.log(`    · ${text.slice(8)}`);
    }
  }
}

await Promise.all([read(proc.stdout), read(proc.stderr), proc.exited]);
writeFileSync(join(out, "app.log"), log.join("\n"));
const failed = results.filter((result) => !result.ok);
writeFileSync(join(out, "report.json"), JSON.stringify({ only, summary, results }, null, 2));
console.log(`\n${results.length - failed.length} passed, ${failed.length} failed${summary ? "" : " (the run did not finish: see build/e2e/app.log)"}`);
process.exit(failed.length || !summary ? 1 : 0);
