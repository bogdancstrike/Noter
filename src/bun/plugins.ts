/**
 * User plugins: ~/Noter/plugins/<id>/plugin.js, one folder per plugin.
 *
 * The Bun process only reads the files; the view runs them (as ES
 * modules from blob URLs, see mainview/plugins/host.ts), because a plugin
 * works on the document and the document lives in the view. A folder
 * without a plugin.js (or plugin.mjs) is skipped; one that is too big or
 * unreadable comes back with an `error` so the view can say so.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { PluginSource } from "../shared/types";
import { ROOT_DIR } from "./files";

export const PLUGINS_DIR = join(ROOT_DIR, "plugins");

/** A plugin is one file of script; anything bigger than this is refused. */
export const PLUGIN_SIZE_CAP = 2 * 1024 * 1024;

const ENTRY_FILES = ["plugin.js", "plugin.mjs"];

/** Reads every plugin under `folder` (default ~/Noter/plugins), creating the folder if missing. */
export function listPlugins(folder: string = PLUGINS_DIR): { folder: string; plugins: PluginSource[] } {
  try {
    mkdirSync(folder, { recursive: true });
  } catch {
    return { folder, plugins: [] };
  }
  const plugins: PluginSource[] = [];
  let names: string[] = [];
  try {
    names = readdirSync(folder).sort();
  } catch {
    return { folder, plugins };
  }
  for (const id of names) {
    if (id.startsWith(".")) continue;
    const dir = join(folder, id);
    try {
      if (!statSync(dir).isDirectory()) continue;
    } catch {
      continue;
    }
    const entry = ENTRY_FILES.map((name) => join(dir, name)).find((path) => existsSync(path));
    if (!entry) continue;
    try {
      const size = statSync(entry).size;
      if (size > PLUGIN_SIZE_CAP) {
        plugins.push({ id, path: entry, error: `plugin.js is ${Math.round(size / 1024)} KB; the limit is ${PLUGIN_SIZE_CAP / 1024} KB` });
        continue;
      }
      plugins.push({ id, path: entry, source: readFileSync(entry, "utf8") });
    } catch (error) {
      plugins.push({ id, path: entry, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return { folder, plugins };
}
