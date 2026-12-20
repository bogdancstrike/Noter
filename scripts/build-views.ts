#!/usr/bin/env bun
/**
 * Builds the view pages for the Tauri app (desktop/): the same bundles
 * and files `electrobun build` puts under the app's `views/` folder, from
 * the same settings (electrobun.config.ts `build.views` and the `copy`
 * entries that land in `views/`), into build/tauri/views/ — Tauri's
 * `frontendDist`. The main window opens `mainview/index.html`; the canvas
 * iframe `canvasview/index.html` beside it (shared/viewurl.ts).
 *
 *   bun scripts/build-views.ts            build into build/tauri/views
 *   bun scripts/build-views.ts <folder>   build into another folder
 */
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import config from "../electrobun.config";
import { buildForceWasm } from "./build-native";

const root = resolve(import.meta.dir, "..");
export const VIEWS_OUT = join(root, "build", "tauri", "views");

/** Every `copy` entry that lands in `views/`, as [source, destination under the views folder]. */
export function viewCopies(copy: Record<string, string> = config.build.copy): [string, string][] {
  return Object.entries(copy)
    .filter(([, to]) => to.startsWith("views/"))
    .map(([from, to]) => [from, to.slice("views/".length)]);
}

export async function buildViews(out = VIEWS_OUT, log = console.log): Promise<boolean> {
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  buildForceWasm(() => {});
  let ok = true;
  for (const [name, view] of Object.entries(config.build.views)) {
    const { entrypoint, ...options } = view as { entrypoint: string } & Record<string, unknown>;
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
  log(`views: built into ${out}`);
  return ok;
}

if (import.meta.main) {
  process.exit((await buildViews(process.argv[2] ? resolve(process.argv[2]) : VIEWS_OUT)) ? 0 : 1);
}
