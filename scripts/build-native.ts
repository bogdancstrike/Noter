#!/usr/bin/env bun
/**
 * Builds the native search indexer (native/, Rust) into
 * native/noter_native.node, which electrobun.config.ts copies into the
 * app and `bun test` loads from the source tree. Run by `electrobun
 * build` (preBuild) and by the native tests.
 *
 * Without Rust (no `cargo` on PATH or in ~/.cargo/bin) it says so and
 * succeeds: the app then indexes in script, with the same results.
 * Rebuilds only when a source file is newer than the module.
 *
 *   bun scripts/build-native.ts          build (if anything changed)
 *   bun scripts/build-native.ts --test   run the crate's own tests (cargo test)
 */
import { copyFileSync, existsSync, readdirSync, renameSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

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
    log("native: Rust (cargo) not found; the app will index in script (same results, slower). https://rustup.rs");
    return existsSync(target);
  }
  log("native: cargo build --release");
  const built = Bun.spawnSync([cargo, "build", "--release", "--locked"], { cwd: crate, stdout: "inherit", stderr: "inherit" });
  if (built.exitCode !== 0) {
    log("native: the build failed; the app will index in script");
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

if (import.meta.main) {
  if (process.argv.includes("--test")) process.exit(testNative() ? 0 : 1);
  buildNative();
}
