/**
 * Every module under src/ loads, so `bun test --coverage` reports every
 * file (a file no test imports would otherwise be left out of the totals,
 * not counted as uncovered). See docs/TESTING.md › Coverage.
 *
 * The three process entry points boot an app when imported, so they are
 * loaded by their own tests instead: src/mainview/app/*.test.ts (the view,
 * through test/app.ts), src/bun/index.test.ts (the Bun process) and
 * src/canvasview/index.test.ts (the Excalidraw view).
 */
import { expect, test } from "bun:test";
import { Glob } from "bun";
import { join } from "node:path";

const SRC = import.meta.dir;

const ENTRY_POINTS = new Set(["mainview/index.ts", "bun/index.ts", "canvasview/index.ts"]);

function modules(): string[] {
  return [...new Glob("**/*.ts").scanSync({ cwd: SRC })]
    .filter((file) => !file.endsWith(".test.ts") && !file.endsWith(".d.ts"))
    .filter((file) => !file.startsWith("e2e/") && !ENTRY_POINTS.has(file))
    .sort();
}

test("every module under src/ loads without throwing", async () => {
  const failed: string[] = [];
  for (const file of modules()) {
    try {
      await import(join(SRC, file));
    } catch (error) {
      failed.push(`${file}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  expect(failed).toEqual([]);
});
