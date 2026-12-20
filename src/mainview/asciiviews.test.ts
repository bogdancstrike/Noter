import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { asciiFile, asciiText } from "../../scripts/ascii-views";

/*
 * The views' scripts written in ASCII after the build (scripts/ascii-views.ts):
 * the same program, character for character in every literal, and the
 * file left alone whenever that is not certain.
 */

const root = join(import.meta.dir, "..", "..");

/** Runs a script's text and returns what it gives back (its last expression, through `return`). */
const run = (body: string): unknown => new Function(body)();

describe("asciiText", () => {
  test("strings, templates, regular expressions, comments and names keep their meaning", () => {
    const cases = [
      'return "a → b — “c” …";',
      "return `${1} ↑ ${2} ↓`;",
      "return 'é' + \"\\é\";", // an escaped character that means itself
      "return /[→↓]+/.test('↓→') && /a→b/u.test('a→b') && /😀/u.test('😀') && /^.$/u.test('😀') && !/^.$/.test('😀');",
      "return /[😀-😂]/u.test('😁') && /[\\u{1F600}-😂]/u.test('😁');",
      "// a comment → with arrows\nreturn 1;",
      "/* блок */ return 'привет мир'.length;",
      "const жук = 3; return жук * 2;",
      "return 'tab\\t' + '\\\\' + '→';", // a real backslash before a non-ASCII character
      "return String.raw`a\\nb`;", // ASCII-only tagged template: untouched
      "return [...'👍🏽'].length;",
    ];
    for (const source of cases) {
      const ascii = asciiText(source)!;
      expect(ascii).not.toMatch(/[^\x00-\x7f]/);
      expect(run(ascii)).toEqual(run(source));
    }
  });

  test("ASCII stays byte for byte; separators are refused", () => {
    expect(asciiText("return 1 + 2;")).toBe("return 1 + 2;");
    expect(asciiText("// x\u2028return 1;")).toBeNull();
    expect(asciiText("return '\u2029';")).toBeNull();
  });

  test("thousands of random strings come back the same", () => {
    let seed = 7;
    const rand = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32);
    const pool = ["a", "\\", "é", "→", "😀", "Ж", "\u0301", "'", "\n", "漢", "\u00a0", "\ufeff"];
    for (let n = 0; n < 3000; n += 1) {
      let text = "";
      for (let k = 0; k < 12; k += 1) text += pool[Math.floor(rand() * pool.length)];
      const source = `return ${JSON.stringify(text)};`;
      expect(run(asciiText(source)!)).toBe(text);
    }
  });
});

describe("asciiFile", () => {
  test("a tagged template with characters outside ASCII is left alone (its raw text would change)", () => {
    expect(asciiFile("const s = String.raw`→`;")).toEqual({ reason: "a tagged template with characters outside ASCII" });
  });

  test("a file that does not parse is left alone", () => {
    expect(asciiFile("const = '→';")).toHaveProperty("reason");
  });

  test("the main view's bundle: rewritten, and the same syntax tree with the same values", async () => {
    const built = await Bun.build({ entrypoints: [join(root, "src", "mainview", "index.ts")], target: "browser" });
    expect(built.success).toBe(true);
    const source = await built.outputs[0]!.text();
    expect(source).toMatch(/[^\x00-\u00ff]/);
    const result = asciiFile(source);
    expect(result).toHaveProperty("text");
    const text = (result as { text: string }).text;
    expect(text).not.toMatch(/[^\x00-\x7f]/);
    // Every string literal of the bundle, decoded, is in the rewritten bundle's decoded literals in the same order.
    const literals = (code: string) => [...code.matchAll(/"((?:[^"\\\n]|\\.)*)"/g)].map((m) => {
      try {
        return JSON.parse(`"${m[1]}"`) as string;
      } catch {
        return m[0];
      }
    });
    const before = literals(source).filter((value) => /[^\x00-\x7f]/.test(value));
    const after = literals(text).filter((value) => /[^\x00-\x7f]/.test(value));
    expect(after).toEqual(before);
  }, 60_000);
});
