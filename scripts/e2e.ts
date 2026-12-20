#!/usr/bin/env bun
/**
 * Runs the end-to-end scenarios (src/e2e/) against the real app.
 *
 *   bun run e2e                 build the app, run every scenario
 *   bun run e2e --only "[ ]"    only scenarios whose name contains the text
 *   bun run e2e --no-build      reuse the last app build
 *   bun run e2e --out <dir>     write home, shots and report there (parallel runs)
 *   bun run e2e --seed demo     start on the demo vault (scripts/demo-vault.ts) in ~/Notes
 *   bun run e2e --tauri         the same scenarios against the Tauri app (`--app tauri`;
 *                               default `--app electrobun`); out folder build/e2e-tauri
 *   bun run e2e --tauri --binary <path>
 *                               against another noter-tauri (an installed package's)
 *
 * The Tauri app has no Bun inside: it relays the page's input requests to
 * scripts/e2e-driver.ts, which starts it under the same virtual screen and
 * does the X11 input, shots and file reads (src/bun/e2einput.ts) that the
 * Electrobun app does in-process (docs/TAURI-MIGRATION.md › WP6).
 *
 * The app runs under Xvfb (a virtual X screen, 1600×1000) with HOME set to
 * a fresh folder in build/e2e/home, so the person's own notes, settings
 * and vault are never touched. Input is real (bun/e2e.ts drives X11
 * through XTest). Screenshots of failures land in build/e2e/shots/, and a
 * report in build/e2e/report.json. Exits 1 when any scenario fails.
 *
 * A scenario may quit the app on purpose (`t.quitAndRestart`, to check
 * what survives a restart: drafts, the session): the app prints
 * `E2E-RESTART {"name": …}`, and once it has ended it is started again
 * with the same home folder and NOTER_E2E_RESUME set, so the run carries
 * on from that scenario.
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
const args = process.argv.slice(2);
const appArg = args.includes("--app") ? args[args.indexOf("--app") + 1] ?? "" : args.includes("--tauri") ? "tauri" : "electrobun";
if (appArg !== "electrobun" && appArg !== "tauri") throw new Error(`Unknown --app "${appArg}" (electrobun or tauri)`);
const tauri = appArg === "tauri";
// --out <dir>: a separate folder, so several runs (agents) never share one.
const outArg = process.argv.includes("--out") ? process.argv[process.argv.indexOf("--out") + 1] : undefined;
const out = outArg ? resolve(outArg) : join(root, "build", tauri ? "e2e-tauri" : "e2e");
const only = args.includes("--only") ? args[args.indexOf("--only") + 1] ?? "" : "";
const build = !args.includes("--no-build");
const seed = args.includes("--seed") ? args[args.indexOf("--seed") + 1] ?? "" : "";
if (seed && seed !== "demo") throw new Error(`Unknown --seed "${seed}" (only "demo")`);

const binaryArg = args.includes("--binary") ? args[args.indexOf("--binary") + 1] : undefined;
const launcher = binaryArg
  ? resolve(binaryArg)
  : tauri
    ? join(root, "desktop", "target", "release", "noter-tauri")
    : join(root, "build", "dev-linux-x64", "Noter-dev", "bin", "launcher");

async function run(cmd: string[], cwd = root): Promise<void> {
  const proc = Bun.spawn(cmd, { cwd, stdout: "inherit", stderr: "inherit" });
  if ((await proc.exited) !== 0) throw new Error(`${cmd.join(" ")} failed`);
}

/** cargo from PATH, or rustup's usual place. */
function cargo(): string {
  const home = join(process.env.HOME ?? "", ".cargo", "bin", "cargo");
  return Bun.which("cargo") ?? (existsSync(home) ? home : "cargo");
}

if (build && !binaryArg) {
  console.log(`Building the ${tauri ? "Tauri " : ""}app…`);
  if (tauri) {
    await run(["bun", "scripts/build-views.ts"]);
    await run([cargo(), "build", "--release"], join(root, "desktop"));
  } else {
    await run(["bunx", "electrobun", "build"]);
  }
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

console.log(`Running scenarios${only ? ` matching "${only}"` : ""} in the real ${tauri ? "Tauri " : ""}app…`);

type Result = { name: string; ok: boolean; error?: string; ms: number; notPorted?: string[] };
const results: Result[] = [];
let summary: { passed: number; failed: number; timeout?: boolean } | null = null;
const log: string[] = [];
/** Requests the Tauri app answered "not ported" since the last result: the scenario running met them. */
const notPorted = new Set<string>();
/** Set when a scenario quit the app on purpose (`t.quitAndRestart`): the scenario to resume in the next start. */
let restartAt: string | null = null;

async function read(stream: ReadableStream<Uint8Array>): Promise<void> {
  const decoder = new TextDecoder();
  let rest = "";
  for await (const chunk of stream) {
    rest += decoder.decode(chunk, { stream: true });
    const lines = rest.split("\n");
    rest = lines.pop() ?? "";
    for (const line of lines) {
      log.push(line);
      // The Tauri app says which requests its Rust back end does not answer yet (desktop/src/main.rs).
      const unported = /\[rpc\] not ported: (\w+)/.exec(line);
      if (unported) notPorted.add(unported[1]!);
      const at = line.indexOf("E2E-");
      if (at < 0) continue;
      const text = line.slice(at);
      if (text.startsWith("E2E-RESULT ")) {
        const result = JSON.parse(text.slice(11)) as Result;
        if (notPorted.size) result.notPorted = [...notPorted].sort();
        notPorted.clear();
        results.push(result);
        const missing = result.notPorted ? `\n      not ported: ${result.notPorted.join(", ")}` : "";
        console.log(`${result.ok ? "  ✓" : "  ✗"} ${result.name}${result.ok ? "" : `\n      ${result.error}${missing}`}`);
      } else if (text.startsWith("E2E-DONE ")) summary = JSON.parse(text.slice(9));
      else if (text.startsWith("E2E-RESTART ")) restartAt = (JSON.parse(text.slice(12)) as { name: string }).name;
      else if (text.startsWith("E2E-LOG ")) console.log(`    · ${text.slice(8)}`);
    }
  }
}

/** Starts the app once (again after a restart, with the same home folder) and reads it until it ends. */
async function launch(resume: string | null): Promise<void> {
  // The Tauri app through its driver (X11 input and shots happen there); the Electrobun app does them itself.
  const app = tauri ? [process.execPath, join(root, "scripts", "e2e-driver.ts"), launcher] : [launcher];
  const { WAYLAND_DISPLAY: _wayland, ...env } = process.env;
  const proc = Bun.spawn(["xvfb-run", "-a", "-s", "-screen 0 1600x1000x24", "dbus-run-session", "--", ...app], {
    cwd: root,
    env: {
      // Tauri's GTK must open its window in Xvfb, never on the desktop's Wayland display.
      ...(tauri ? { ...env, GDK_BACKEND: "x11" } : process.env),
      XDG_CONFIG_HOME: join(out, "home", ".config"),
      XDG_CACHE_HOME: join(out, "home", ".cache"),
      XDG_DATA_HOME: join(out, "home", ".local", "share"),
      HOME: join(out, "home"),
      NOTER_E2E: bundlePath,
      NOTER_E2E_OUT: out,
      // The repository, for scenarios that open its own files (the README).
      NOTER_E2E_REPO: root,
      ...(resume ? { NOTER_E2E_RESUME: resume } : {}),
      // PlantUML: never downloaded in a test run. Set NOTER_PLANTUML_JAR to a
      // local plantuml.jar to draw with it; otherwise the app reports a
      // missing jar (the error path the scenarios check).
      NOTER_PLANTUML_JAR: process.env.NOTER_PLANTUML_JAR || join(out, "no-plantuml.jar"),
      // A software renderer: Xvfb has no GPU.
      LIBGL_ALWAYS_SOFTWARE: "1",
      WEBKIT_DISABLE_DMABUF_RENDERER: "1",
      GTK_A11Y: "none",
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  await Promise.all([read(proc.stdout), read(proc.stderr), proc.exited]);
}

let resume: string | null = null;
for (let starts = 0; ; starts++) {
  restartAt = null;
  await launch(resume);
  // Set by read() while the app ran (TypeScript cannot see that).
  const next = restartAt as string | null;
  if (summary || !next || starts >= 20) break;
  console.log(`    · restarting the app for "${next}"`);
  log.push(`--- restart for ${next} ---`);
  resume = next;
}
writeFileSync(join(out, "app.log"), log.join("\n"));
const failed = results.filter((result) => !result.ok);
writeFileSync(join(out, "report.json"), JSON.stringify({ app: appArg, only, summary, results }, null, 2));
if (tauri) writeFileSync(join(out, "blockers.md"), blockersTable(results));

/**
 * What blocks the scenarios on Tauri, for docs/TAURI-MIGRATION.md › WP6: the
 * requests not ported yet, by how many scenarios met them, and every failed
 * scenario with the requests it met ("—": none; it fails for another reason).
 */
function blockersTable(all: Result[]): string {
  const failedOnes = all.filter((result) => !result.ok);
  const byRequest = new Map<string, number>();
  for (const result of failedOnes) for (const name of result.notPorted ?? []) byRequest.set(name, (byRequest.get(name) ?? 0) + 1);
  const cell = (text: string) => text.replace(/\|/g, "\\|").replace(/\s+/g, " ").slice(0, 160);
  return [
    `${all.length - failedOnes.length} passed, ${failedOnes.length} failed${summary ? "" : " (the run did not finish)"}`,
    "",
    "| Request not ported | Failed scenarios that met it |",
    "|---|---|",
    ...[...byRequest].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([name, count]) => `| ${name} | ${count} |`),
    "",
    "| Scenario | Result | Not ported (met while it ran) | Error |",
    "|---|---|---|---|",
    ...failedOnes.map((result) => `| ${cell(result.name)} | fail | ${result.notPorted?.join(", ") ?? "—"} | ${cell(result.error ?? "")} |`),
    "",
  ].join("\n");
}
console.log(`\n${results.length - failed.length} passed, ${failed.length} failed${summary ? "" : ` (the run did not finish: see ${join(out, "app.log")})`}`);
process.exit(failed.length || !summary ? 1 : 0);
