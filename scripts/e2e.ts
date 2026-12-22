#!/usr/bin/env bun
/**
 * Runs the end-to-end scenarios (src/e2e/) against the real app.
 *
 *   bun run e2e                 build the app, run every scenario
 *   bun run e2e --only "[ ]"    only scenarios whose name contains the text
 *   bun run e2e --no-build      reuse the last app build
 *   bun run e2e --out <dir>     write home, shots and report there
 *   bun run e2e --only "Desktop:" --binary <the installed noter-tauri>
 *                               what differs between systems; runs on macOS and Windows too
 *   bun run e2e --part 2/6      the second sixth of the scenarios: with --no-build and an
 *                               --out each, the parts run at the same time
 *   bun run e2e --seed demo     start on the demo vault (scripts/demo-vault.ts) in ~/Notes
 *   bun run e2e --binary <path> against another noter-tauri (an installed package's)
 *   (`--tauri` and `--app tauri`, from before the switch, are still accepted)
 *
 * The app (desktop/, built with `cargo build --release`) relays the page's
 * input requests to scripts/e2e-driver.ts, which starts it under the
 * virtual screen and does the X11 input, shots and file reads
 * (scripts/e2einput.ts; desktop/src/e2e.rs is the app's side).
 *
 * `--wayland` runs it on a headless GNOME Shell instead (scripts/e2e-wayland.py).
 * The app runs under Xvfb (a virtual X screen, 1600×1000) with HOME set to
 * a fresh folder in build/e2e-tauri/home, so the person's own notes,
 * settings and vault are never touched. Input is real (XTest). Screenshots
 * of failures land in build/e2e-tauri/shots/, and a report in
 * build/e2e-tauri/report.json. Exits 1 when any scenario fails.
 *
 * A scenario may quit the app on purpose (`t.quitAndRestart`, to check
 * what survives a restart: drafts, the session): the app prints
 * `E2E-RESTART {"name": …}`, and once it has ended it is started again
 * with the same home folder and NOTER_E2E_RESUME set, so the run carries
 * on from that scenario.
 */
import { existsSync, mkdirSync, rmSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dir, "..");

// One build at a time, and one run at a time in the default folder: those callers queue on a
// lock file. A run that builds nothing and has a folder of its own shares nothing (its home,
// screen and session bus are its own), so it does not wait.
const alone = process.argv.includes("--no-build") && process.argv.includes("--out");
/** macOS and Windows have no virtual screen: the app opens on the desktop, without real keys or pointer ("Desktop:" needs none). */
const linux = process.platform === "linux";
if (linux && !alone && !process.env.NOTER_E2E_LOCKED) {
  mkdirSync(join(root, "build"), { recursive: true });
  const locked = Bun.spawn(["flock", join(root, "build", ".e2e.lock"), process.execPath, import.meta.path, ...process.argv.slice(2)], {
    stdout: "inherit",
    stderr: "inherit",
    env: { ...process.env, NOTER_E2E_LOCKED: "1" },
  });
  process.exit(await locked.exited);
}
const args = process.argv.slice(2);
const appArg = args.includes("--app") ? args[args.indexOf("--app") + 1] ?? "" : "tauri";
if (appArg !== "tauri") throw new Error(`Unknown --app "${appArg}" (the app is the Tauri one)`);
// --out <dir>: a separate folder, so several runs (agents) never share one.
const outArg = process.argv.includes("--out") ? process.argv[process.argv.indexOf("--out") + 1] : undefined;
const out = outArg ? resolve(outArg) : join(root, "build", "e2e-tauri");
const only = args.includes("--only") ? args[args.indexOf("--only") + 1] ?? "" : "";
const part = args.includes("--part") ? args[args.indexOf("--part") + 1] ?? "" : "";
if (part && !/^[1-9]\d*\/[1-9]\d*$/.test(part)) throw new Error(`--part takes "2/6", not "${part}"`);
const build = !args.includes("--no-build");
const seed = args.includes("--seed") ? args[args.indexOf("--seed") + 1] ?? "" : "";
if (seed && seed !== "demo") throw new Error(`Unknown --seed "${seed}" (only "demo")`);

/** On a headless GNOME Shell of its own instead of Xvfb: drags, focus and the pointer as on a Wayland desktop. */
const onWayland = args.includes("--wayland");

const binaryArg = args.includes("--binary") ? args[args.indexOf("--binary") + 1] : undefined;
const launcher = binaryArg ? resolve(binaryArg) : join(root, "desktop", "target", "release", linux || process.platform === "darwin" ? "noter-tauri" : "noter-tauri.exe");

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
  console.log("Building the app…");
  await run(["bun", "scripts/build-views.ts"]);
  await run([cargo(), "build", "--release"], join(root, "desktop"));
}
if (!existsSync(launcher)) throw new Error(`No app build at ${launcher}; run without --no-build`);

rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, "home"), { recursive: true });
if (seed === "demo") {
  // Notes in the throwaway HOME's ~/Notes (the vault); settings and the session in ~/Noter.
  const { writeDemoVault } = await import("./demo-vault");
  writeDemoVault(join(out, "home", "Notes"), { settingsDir: join(out, "home", "Noter") });
}

const bundled = await Bun.build({
  entrypoints: [join(root, "src", "e2e", "index.ts")],
  target: "browser",
  define: { NOTER_E2E_ONLY: JSON.stringify(only), NOTER_E2E_PART: JSON.stringify(part) },
});
if (!bundled.success) {
  for (const log of bundled.logs) console.error(log);
  throw new Error("Could not bundle the scenarios");
}
const bundlePath = join(out, "bundle.js");
writeFileSync(bundlePath, await bundled.outputs[0]!.text());

console.log(`Running scenarios${only ? ` matching "${only}"` : ""}${part ? `, part ${part},` : ""} in the real app…`);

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
  // The app through its driver (X11 input and shots happen there).
  const app = [process.execPath, join(root, "scripts", "e2e-driver.ts"), launcher];
  const { WAYLAND_DISPLAY: _wayland, ...env } = process.env;
  const runtime = onWayland ? mkdtempSync(join(tmpdir(), "noter-e2e-")) : "";
  const screen = !linux
    ? []
    : onWayland
    ? ["dbus-run-session", "--", "python3", join(root, "scripts", "e2e-wayland.py")]
    : ["xvfb-run", "-a", "-s", "-screen 0 1600x1000x24", "dbus-run-session", "--"];
  const proc = Bun.spawn([...screen, ...app], {
    cwd: root,
    env: {
      // Tauri's GTK must open its window in Xvfb, never on the desktop's Wayland display.
      ...env,
      GDK_BACKEND: "x11",
      ...(onWayland ? { XDG_RUNTIME_DIR: runtime, NOTER_E2E_WL_INPUT: join(runtime, "input") } : {}),
      XDG_CONFIG_HOME: join(out, "home", ".config"),
      XDG_CACHE_HOME: join(out, "home", ".cache"),
      XDG_DATA_HOME: join(out, "home", ".local", "share"),
      HOME: join(out, "home"),
      // Nothing is slow without real input: a silence that long is a hang.
      ...(linux ? {} : { NOTER_E2E_TIMEOUT: process.env.NOTER_E2E_TIMEOUT ?? "240" }),
      ...(process.platform === "win32" ? { USERPROFILE: join(out, "home") } : {}),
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
writeFileSync(join(out, "blockers.md"), blockersTable(results));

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
// A run that timed out, or whose name matched nothing, has not passed.
const ended = summary as { failed: number } | null;
process.exit(failed.length || !results.length || !ended || ended.failed ? 1 : 0);
