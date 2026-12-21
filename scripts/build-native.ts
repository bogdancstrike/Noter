#!/usr/bin/env bun
/**
 * Builds the Rust back end (native/) as a Node-API module,
 * native/noter_native.node (`cargo build --features node`): the back end
 * the window's unit tests run the view against (`bun test` loads it from
 * the source tree, test/helpers/native.ts). The app does not use it: it
 * links the same crate (desktop/). Also builds native/forcesim.wasm, the
 * graph's physics the view loads.
 *
 * Without Rust (no `cargo` on PATH or in ~/.cargo/bin) it says so and
 * succeeds; the tests that need the back end then skip. Rebuilds only
 * when a source file is newer than the module.
 *
 *   bun scripts/build-native.ts          build (if anything changed)
 *   bun scripts/build-native.ts --test   run the crate's own tests (cargo test)
 */
import { copyFileSync, existsSync, readdirSync, renameSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const crate = join(root, "native");
const target = join(crate, "noter_native.node");

export function findCargo(): string | null {
  const onPath = Bun.which("cargo");
  if (onPath) return onPath;
  const home = join(homedir(), ".cargo", "bin", "cargo");
  return existsSync(home) ? home : null;
}

function newestSource(): number {
  let newest = 0;
  const visit = (path: string) => {
    const info = statSync(path);
    if (info.isDirectory()) for (const name of readdirSync(path)) visit(join(path, name));
    else newest = Math.max(newest, info.mtimeMs);
  };
  for (const name of ["Cargo.toml", "Cargo.lock", "build.rs", "src"]) if (existsSync(join(crate, name))) visit(join(crate, name));
  return newest;
}

/** Builds the module if it is missing or older than its sources; true when it is there afterwards. */
export function buildNative(log = console.log): boolean {
  if (existsSync(target) && statSync(target).mtimeMs >= newestSource()) return true;
  const cargo = findCargo();
  if (!cargo) {
    log("native: Rust (cargo) not found; the back end's module is not built. https://rustup.rs");
    return existsSync(target);
  }
  log("native: cargo build --release --features node");
  const built = Bun.spawnSync([cargo, "build", "--release", "--locked", "--features", "node"], { cwd: crate, stdout: "inherit", stderr: "inherit" });
  if (built.exitCode !== 0) {
    log("native: the build failed");
    return existsSync(target);
  }
  const ext = process.platform === "darwin" ? "dylib" : process.platform === "win32" ? "dll" : "so";
  const lib = process.platform === "win32" ? "noter_native.dll" : `libnoter_native.${ext}`;
  // Beside it, then renamed over it: a process that has the old module loaded keeps its own
  // copy (writing into a loaded library in place crashes that process).
  copyFileSync(join(crate, "target", "release", lib), `${target}.new`);
  renameSync(`${target}.new`, target);
  return true;
}

/** Runs the Rust unit tests (`cargo test`); true when they pass. */
export function testNative(log = console.log): boolean {
  const cargo = findCargo();
  if (!cargo) {
    log("native: Rust (cargo) not found; nothing to test. https://rustup.rs");
    return false;
  }
  log("native: cargo test");
  return Bun.spawnSync([cargo, "test", "--locked"], { cwd: crate, stdout: "inherit", stderr: "inherit" }).exitCode === 0;
}

/* ---- the graph's physics in WebAssembly (native/forcesim) ---- */

const wasmCrate = join(crate, "forcesim");
export const FORCE_WASM = join(crate, "forcesim.wasm");

function newestWasmSource(): number {
  let newest = 0;
  const visit = (path: string) => {
    const info = statSync(path);
    if (info.isDirectory()) for (const name of readdirSync(path)) visit(join(path, name));
    else newest = Math.max(newest, info.mtimeMs);
  };
  for (const name of ["Cargo.toml", "Cargo.lock", "src"]) if (existsSync(join(wasmCrate, name))) visit(join(wasmCrate, name));
  return newest;
}

/**
 * Builds native/forcesim.wasm (the graph's physics, loaded by the view;
 * scripts/app-files.ts copies it beside index.html). Needs Rust's
 * wasm32-unknown-unknown target (`rustup target add wasm32-unknown-unknown`);
 * without it the view runs the script physics, with the same positions.
 */
/** Adds the wasm32 target through rustup (beside cargo) when it is missing. */
function addWasmTarget(cargo: string, log: (s: string) => void): void {
  const beside = join(dirname(cargo), "rustup");
  const rustup = existsSync(beside) ? beside : "rustup";
  try {
    const listed = Bun.spawnSync([rustup, "target", "list", "--installed"], { stdout: "pipe", stderr: "ignore" });
    if (listed.exitCode !== 0 || listed.stdout.toString().includes("wasm32-unknown-unknown")) return;
    log("forcesim: rustup target add wasm32-unknown-unknown");
    Bun.spawnSync([rustup, "target", "add", "wasm32-unknown-unknown"], { stdout: "inherit", stderr: "inherit" });
  } catch {
    // no rustup (a distribution's Rust): the build below says what is missing
  }
}

export function buildForceWasm(log = console.log): boolean {
  if (existsSync(FORCE_WASM) && statSync(FORCE_WASM).mtimeMs >= newestWasmSource()) return true;
  const cargo = findCargo();
  if (!cargo) {
    log("forcesim: Rust (cargo) not found; the graph runs its physics in script (same layout, slower)");
    return existsSync(FORCE_WASM);
  }
  addWasmTarget(cargo, log);
  log("forcesim: cargo build --release --target wasm32-unknown-unknown");
  const built = Bun.spawnSync([cargo, "build", "--release", "--target", "wasm32-unknown-unknown"], { cwd: wasmCrate, stdout: "inherit", stderr: "inherit" });
  const out = join(wasmCrate, "target", "wasm32-unknown-unknown", "release", "noter_forcesim.wasm");
  if (built.exitCode !== 0 || !existsSync(out)) {
    log("forcesim: the build failed (is the wasm32-unknown-unknown target installed? rustup target add wasm32-unknown-unknown); the graph runs its physics in script");
    return existsSync(FORCE_WASM);
  }
  copyFileSync(out, FORCE_WASM);
  return true;
}


if (import.meta.main) {
  if (process.argv.includes("--test")) process.exit(testNative() ? 0 : 1);
  buildNative();
  buildForceWasm();
}
