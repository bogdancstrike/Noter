#!/usr/bin/env bun
/**
 * Builds the view pages for the app (desktop/): the bundles and files
 * scripts/app-files.ts lists (`VIEWS`, and the `COPIES` that land in
 * `views/`), into build/tauri/views/ — Tauri's `frontendDist`, embedded
 * in the binary. The main window opens `mainview/index.html`; the canvas
 * iframe `canvasview/index.html` beside it (shared/viewurl.ts). The
 * scripts are then written in ASCII (scripts/ascii-views.ts), so WebKit
 * keeps their text one byte a character. Bun is the build tool here, not
 * part of the app.
 *
 *   bun scripts/build-views.ts            build into build/tauri/views
 *   bun scripts/build-views.ts <folder>   build into another folder
 */
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { COPIES, VIEWS } from "./app-files";
import { asciiViews } from "./ascii-views";
import { buildForceWasm } from "./build-native";

const root = resolve(import.meta.dir, "..");
export const VIEWS_OUT = join(root, "build", "tauri", "views");

/** Every `copy` entry that lands in `views/`, as [source, destination under the views folder]. */
export function viewCopies(copy: Record<string, string> = COPIES): [string, string][] {
  return Object.entries(copy)
    .filter(([, to]) => to.startsWith("views/"))
    .map(([from, to]) => [from, to.slice("views/".length)]);
}

export async function buildViews(out = VIEWS_OUT, log = console.log): Promise<boolean> {
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  buildForceWasm(() => {});
  let ok = true;
  for (const [name, view] of Object.entries(VIEWS)) {
    const { entrypoint, ...options } = view;
    const result = await Bun.build({ ...(options as object), entrypoints: [join(root, entrypoint)], outdir: join(out, name), target: "browser" });
    if (!result.success) {
      ok = false;
      for (const message of result.logs) log(String(message));
    }
  }
  for (const [from, to] of viewCopies()) {
    const source = join(root, from);
    if (!existsSync(source)) {
      log(`views: ${from} is missing (skipped)`);
      continue;
    }
    const target = join(out, to);
    mkdirSync(dirname(target), { recursive: true });
    cpSync(source, target, { recursive: true });
  }
  asciiViews(out, false, () => {});
  log(`views: built into ${out}`);
  return ok;
}

if (import.meta.main) {
  process.exit((await buildViews(process.argv[2] ? resolve(process.argv[2]) : VIEWS_OUT)) ? 0 : 1);
}
