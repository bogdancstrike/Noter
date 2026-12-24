/**
 * Patterns the back end reads as JavaScript does: `test/fixtures/pattern-cases.json` says what
 * each finds, and is run here on the window's matcher (`shared/search.ts`) and in Rust on the
 * back end's (native/src/pattern_tests.rs). Flags: `c` match case, `w` whole words.
 *
 * A new pattern: add it with `{}`, then `bun test test/pattern-cases.test.ts` with
 * PATTERN_BLESS=1 writes what JavaScript finds.
 */
import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { compileMatcher } from "../src/shared/search";
import cases from "./fixtures/pattern-cases.json";

const FILE = join(import.meta.dir, "fixtures/pattern-cases.json");
const FLAGS = ["c", "", "w"];

function found(pattern: string, flags: string, text: string): string[] {
  const matcher = compileMatcher(pattern, { caseSensitive: flags.includes("c"), wholeWord: flags.includes("w"), regex: true });
  if ("error" in matcher) throw new Error(`${pattern}: ${matcher.error}`);
  return matcher(text).map(([start, end]) => text.slice(start, end));
}

test("the shared patterns find what the file says", () => {
  const now = cases.map(({ text, found: patterns }) => ({
    text,
    found: Object.fromEntries(Object.keys(patterns).map((pattern) => [pattern, Object.fromEntries(FLAGS.map((flags) => [flags, found(pattern, flags, text)]))])),
  }));
  if (process.env.PATTERN_BLESS) writeFileSync(FILE, `${JSON.stringify(now, null, 1)}\n`);
  else expect(now as unknown).toEqual(cases);
});
