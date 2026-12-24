/**
 * Escaping, decoding, ids and the sanitizer, the same in the window and in the back end:
 * `test/fixtures/encode-cases.json` holds [text, result] pairs for each function, run here on
 * `shared/encode.ts` and `shared/richtext.ts`, and in Rust by native/src/encode.rs.
 *
 * A new case: add it with any result, then `ENCODE_BLESS=1 bun test test/encode-cases.test.ts`
 * writes what the window's function gives; read it before you keep it.
 */
import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { cssValue, decodeEntities, escapeHtml, escapeXml, safeId } from "../src/shared/encode";
import { plainText, sanitizeHtml } from "../src/shared/richtext";
import cases from "./fixtures/encode-cases.json";

const FILE = join(import.meta.dir, "fixtures/encode-cases.json");
const FUNCTIONS: Record<string, (text: string) => string> = { escapeHtml, escapeXml, decodeEntities, safeId, cssValue: (text) => cssValue(text, "refused"), sanitizeHtml, plainText };

test("the shared cases come out as the file says", () => {
  const now = Object.fromEntries(Object.entries(cases).map(([name, pairs]) => [name, pairs.map(([text]) => [text!, FUNCTIONS[name]!(text!)])]));
  if (process.env.ENCODE_BLESS) {
    const sections = Object.entries(now).map(([name, pairs]) => `  ${JSON.stringify(name)}: [\n${pairs.map((pair) => `    ${JSON.stringify(pair)}`).join(",\n")}\n  ]`);
    writeFileSync(FILE, `{\n${sections.join(",\n")}\n}\n`);
  } else expect(now as unknown).toEqual(cases);
});

test("a sanitized text comes through again unchanged", () => {
  for (const [text] of cases.sanitizeHtml) expect(sanitizeHtml(sanitizeHtml(text!))).toBe(sanitizeHtml(text!));
});

test("the time to sanitize follows the length, whatever is in it", () => {
  const units = ["<a ", "<a \"", "<a '", "<a \"'", "<!--", "<!", "</", "<b>", "<b><i>", "&", "<a href=\"", "\"<b ", "<span class=c-red>", "<svg>", "<p>", "x<br> "];
  const started = performance.now();
  for (const unit of units) sanitizeHtml(unit.repeat(Math.ceil(100_000 / unit.length)));
  expect(performance.now() - started).toBeLessThan(3000);
});
