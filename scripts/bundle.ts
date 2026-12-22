#!/usr/bin/env bun
/**
 * Builds the installer for this system with Tauri's bundler: Noter.app and
 * a .dmg on macOS, an NSIS setup .exe on Windows. (Linux's .deb has its own
 * script, packaging/linux/build-deb.sh; docs/adr/0001.)
 *
 *   bun scripts/bundle.ts                                      for this machine
 *   bun scripts/bundle.ts --target universal-apple-darwin      Intel and Apple silicon in one app
 *   bun scripts/bundle.ts --bundles app                        any other `tauri build` option too
 *
 * The bundle's settings are desktop/tauri.{macos,windows}.conf.json; the
 * files the back end reads beside the app come from scripts/app-files.ts,
 * the list the .deb is staged from, so they are named once. They land in
 * `app/` among the app's resources, where desktop/src/platform.rs looks.
 */
import { join, resolve } from "node:path";
import { resourceCopies } from "./app-files";
import { buildViews } from "./build-views";

const root = resolve(import.meta.dir, "..");

/** The bundle's resources, from desktop/: source → place among the app's resources. */
export function bundleResources(platform: string = process.platform): Record<string, string> {
  const command: Record<string, [string, string]> = {
    darwin: ["../packaging/macos/noter", "app/noter"],
    win32: ["../packaging/windows/noter.cmd", "noter.cmd"],
  };
  const own = command[platform];
  return Object.fromEntries([...resourceCopies().map(([from, to]) => [`../${from}`, `app/${to}`] as const), ...(own ? [own] : [])]);
}

if (import.meta.main) {
  if (process.platform !== "darwin" && process.platform !== "win32") {
    console.error("bundle.ts builds the macOS and Windows installers, each on its own system. On Linux: packaging/linux/build-deb.sh");
    process.exit(2);
  }
  if (!(await buildViews())) process.exit(1);
  // The view pages are built above, whatever folder the CLI would have run the command in.
  const config = { build: { beforeBuildCommand: null }, bundle: { resources: bundleResources() } };
  const cli = join(root, "node_modules", "@tauri-apps", "cli", "tauri.js");
  const built = Bun.spawnSync([process.execPath, cli, "build", "--config", JSON.stringify(config), ...process.argv.slice(2)], {
    cwd: join(root, "desktop"),
    env: { ...process.env, CARGO_TARGET_DIR: join(root, "build", "tauri", "target") },
    stdout: "inherit",
    stderr: "inherit",
  });
  process.exit(built.exitCode ?? 1);
}
