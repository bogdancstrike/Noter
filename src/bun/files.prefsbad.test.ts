import { expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import * as os from "node:os";
import { join } from "node:path";

/*
 * A preferences file that is no JSON at all (cut short by a crash, edited
 * by hand) is read as the defaults at start-up, and the next change
 * writes a good one over it. files.ts reads the file when first imported,
 * so the file is written before the import.
 */

const prefs = join(os.homedir(), "Noter", "preferences.json");
mkdirSync(join(os.homedir(), "Noter"), { recursive: true });
writeFileSync(prefs, '{"recent": ["/a.noter.html"], "settings": {"theme": "dark", "uiZoom": 1.');

const files = await import("./files");

test("a corrupted preferences file starts on the defaults, and the next change repairs it", () => {
  expect(files.getSettings()).toEqual(files.DEFAULT_SETTINGS);
  expect(files.fileInfo().firstRun).toBe(true);
  files.updateSettings({ theme: "light" });
  const written = JSON.parse(readFileSync(prefs, "utf8"));
  expect(written.settings.theme).toBe("light");
  expect(written.settings.uiZoom).toBe(1);
  expect(Object.keys(written.settings).sort()).toEqual(Object.keys(files.DEFAULT_SETTINGS).sort());
});
