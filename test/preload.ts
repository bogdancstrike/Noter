/**
 * Runs before every test file (bunfig.toml › [test] preload).
 *
 * 0. One fresh global per test file. The view's modules keep state and
 *    listeners on `document`, so files must not share a module registry.
 *    `bun test --isolate` and `--parallel` give each file its own; a
 *    plain `bun test` does not, and bunfig.toml has no switch for it, so
 *    a plain run re-runs itself here as `bun test --parallel` with the
 *    same arguments and exits with its code.
 * 1. A scratch home folder. `os.homedir()` and $HOME point at a fresh
 *    temporary folder, so nothing a test does can reach the person's
 *    real ~/Noter, ~/.config or ~/.cache (the back end builds its paths
 *    from the home folder it is given).
 * 2. A DOM (happy-dom) for the view's code, with Bun's own fetch, timers,
 *    URL, streams and the like kept: happy-dom's versions would change
 *    how the script and helper tests behave.
 * 3. The view's transport answered in process (test/fakes/view.ts) by
 *    the Rust back end, built here once per run (native/, through
 *    Node-API: test/fakes/backend.ts), so no window or native dialog is
 *    ever opened.
 */
import { mock } from "bun:test";
import { mkdtempSync, readFileSync } from "node:fs";
import * as os from "node:os";
import { join } from "node:path";
import { GlobalRegistrator } from "@happy-dom/global-registrator";

/* 0. Isolation ------------------------------------------------------ */

/** This process's command line, or null where it cannot be read. */
function commandLine(): string[] | null {
  try {
    return readFileSync("/proc/self/cmdline", "utf8").split("\0").filter(Boolean);
  } catch {
    const ps = Bun.spawnSync(["ps", "-o", "args=", "-p", String(process.pid)], { stdout: "pipe", stderr: "ignore" });
    const line = ps.success ? ps.stdout.toString().trim() : "";
    return line ? line.split(/\s+/) : null;
  }
}

const cmd = commandLine();
const at = cmd?.indexOf("test") ?? -1;
if (cmd && at >= 0 && !process.env.BUN_TEST_WORKER_ID && !process.env.NOTER_TEST_REEXEC) {
  // The Rust back end the view's tests boot against, built (if anything changed) before the files run.
  const { buildNative } = await import("../scripts/build-native");
  buildNative();
  const args = cmd.slice(at + 1);
  if (!args.some((arg) => arg === "--isolate" || arg.startsWith("--parallel") || arg === "--test-worker")) {
    const run = Bun.spawnSync([process.execPath, "test", "--parallel", ...args], {
      env: { ...process.env, NOTER_TEST_REEXEC: "1" },
      stdio: ["inherit", "inherit", "inherit"],
    });
    process.exit(run.exitCode ?? 1);
  }
}

/* 1. Home ----------------------------------------------------------- */

const realOs = { ...os };
const home = mkdtempSync(join(realOs.tmpdir(), "noter-test-home-"));
process.env.HOME = home;
process.env.XDG_CONFIG_HOME = join(home, ".config");
process.env.XDG_CACHE_HOME = join(home, ".cache");
process.env.XDG_DATA_HOME = join(home, ".local", "share");
const fakeOs = { ...realOs, homedir: () => home };
mock.module("node:os", () => ({ ...fakeOs, default: fakeOs }));
mock.module("os", () => ({ ...fakeOs, default: fakeOs }));
(globalThis as { __testHome?: string }).__testHome = home;
// A turn that waits for itself fails with its key instead of hanging the test (mainview/inturn.ts).
(globalThis as { __noterTurnLimit?: number }).__noterTurnLimit = 4000;

/* 2. DOM ------------------------------------------------------------ */

const KEEP = [
  "fetch", "Request", "Response", "Headers", "URL", "URLSearchParams", "Blob", "File", "FormData",
  "TextEncoder", "TextDecoder", "ReadableStream", "WritableStream", "TransformStream",
  "AbortController", "AbortSignal", "WebSocket", "crypto", "performance", "structuredClone",
  "setTimeout", "clearTimeout", "setInterval", "clearInterval", "queueMicrotask",
  "setImmediate", "clearImmediate", "console", "btoa", "atob",
] as const;
const kept = new Map(KEEP.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
GlobalRegistrator.register({ url: "http://localhost/", width: 1280, height: 800 });
for (const [key, descriptor] of kept) if (descriptor) Object.defineProperty(globalThis, key, descriptor);

/* 3. The back end ------------------------------------------------- */

await import("./fakes/view");
