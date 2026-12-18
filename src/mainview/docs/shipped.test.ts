/**
 * The app bundle carries only the Documentation's own pictures
 * (scripts/doc-screenshots.ts, used by electrobun.config.ts).
 */
import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import config from "../../../electrobun.config";
import { docScreenshotCopies, docScreenshotNames } from "../../../scripts/doc-screenshots";
import { CHAPTERS } from "./content/index";

const ROOT = join(import.meta.dir, "..", "..", "..");

test("the shipped pictures are exactly the ones the Documentation names", () => {
  const used = new Set<string>();
  for (const chapter of CHAPTERS) for (const section of chapter.sections) if (section.screenshot) used.add(section.screenshot.name);
  expect(docScreenshotNames(ROOT)).toEqual([...used].sort());
  for (const name of used) expect(existsSync(join(ROOT, "docs", "screenshots", `${name}.png`))).toBe(true);
});

test("the build copies those pictures one by one, never the whole screenshots folder", () => {
  const copy = config.build.copy as Record<string, string>;
  expect(copy["docs/screenshots"]).toBeUndefined();
  const shots = Object.entries(copy).filter(([from]) => from.startsWith("docs/screenshots"));
  expect(Object.fromEntries(shots)).toEqual(docScreenshotCopies(ROOT));
  for (const [from, to] of shots) {
    expect(to).toBe(`views/mainview/screenshots/${from.slice("docs/screenshots/".length)}`);
  }
});
