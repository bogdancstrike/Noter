/**
 * The planner is a plugin, not a core module: nothing outside it imports
 * it (the app only knows it as one of the built-in plugins, by
 * src/plugins/index.ts), and it reaches the app only through the plugin
 * API (bridge.ts and `definePlugin`), never by importing the app's own
 * modules at run time.
 */
import { expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const SRC = join(import.meta.dir, "..", "..");
const PLANNER = join(SRC, "plugins", "planner");

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "node_modules" ? [] : files(path);
    return /\.ts$/.test(name) ? [path] : [];
  });
}

/** `import … from "x"` and `export … from "x"`, type-only ones marked. */
function imports(source: string): { from: string; typeOnly: boolean }[] {
  const found: { from: string; typeOnly: boolean }[] = [];
  for (const match of source.matchAll(/^(import|export)\s+(type\s+)?[^;]*?from\s+"([^"]+)"/gms)) found.push({ from: match[3]!, typeOnly: !!match[2] });
  for (const match of source.matchAll(/^import\s+"([^"]+)"/gm)) found.push({ from: match[1]!, typeOnly: false });
  return found;
}

test("nothing in the app's core imports the planner", () => {
  const offenders: string[] = [];
  for (const file of files(SRC)) {
    const rel = relative(SRC, file);
    // The plugin itself, the list of built-ins, and tests (which start it) may.
    if (rel.startsWith("plugins/") || rel.startsWith("e2e/") || rel.endsWith(".test.ts")) continue;
    // The Bun back end is being retired for the Rust one (native/src/rpc) and keeps its own copies until then.
    if (rel.startsWith("bun/")) continue;
    for (const { from } of imports(readFileSync(file, "utf8"))) if (/plugins\/planner(\/|$)/.test(from)) offenders.push(`${rel} imports ${from}`);
  }
  expect(offenders).toEqual([]);
});

test("the built-in list is the one place that names it", () => {
  const index = readFileSync(join(SRC, "plugins", "index.ts"), "utf8");
  expect(index).toContain('import planner from "./planner";');
});

test("the planner reaches the app only through the plugin API", () => {
  const offenders: string[] = [];
  for (const file of files(PLANNER)) {
    if (file.endsWith(".test.ts")) continue;
    const rel = relative(SRC, file);
    for (const { from, typeOnly } of imports(readFileSync(file, "utf8"))) {
      if (!/mainview\//.test(from) || typeOnly) continue;
      // `definePlugin` and the API's constants are the API itself.
      if (/mainview\/plugins\/api$/.test(from)) continue;
      offenders.push(`${rel} imports ${from}`);
    }
  }
  expect(offenders).toEqual([]);
});
