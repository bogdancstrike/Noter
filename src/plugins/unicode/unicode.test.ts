import { describe, expect, test } from "bun:test";
import * as u from "./unicode";

describe("unicode transforms", () => {
  test("strip accents", () => {
    expect(u.stripAccents("Crème brûlée, Ångström, naïve, ø")).toBe("Creme brulee, Angstrom, naive, ø");
    expect(u.stripAccents("")).toBe("");
    expect(u.stripAccents("Ελλάδα, ёж, ủ")).toBe("Ελλαδα, еж, u");
    // Vowel signs and voicing marks are not accents.
    for (const text of ["हिन्दी", "がぎぐ パ", "كِتَاب", "שָׁלוֹם", "ไทยที่"]) expect(u.stripAccents(text)).toBe(text);
  });
  test("normal forms", () => {
    const composed = "é";
    const decomposed = "e\u0301";
    expect(u.normalizeForm(decomposed, "NFC")).toBe(composed);
    expect(u.normalizeForm(composed, "NFD")).toBe(decomposed);
    expect(u.normalizeForm("ﬁ", "NFKC")).toBe("fi");
  });
  test("invisible characters", () => {
    const text = "a\u200bb\ufeffc\u00add\u202ee\u2060f";
    expect(u.countInvisible(text)).toBe(5);
    expect(u.removeInvisible(text)).toBe("abcdef");
    expect(u.countInvisible("plain")).toBe(0);
  });
  test("to ASCII", () => {
    expect(u.toAscii("Straße Æsir Øl Łódź café")).toBe("Strasse AEsir Ol Lodz cafe");
    expect(u.toAscii("“Hi” — it’s… © ﬁ ½ x²")).toBe('"Hi" -- it\'s... (c) fi 1/2 x2');
    expect(u.toAscii("日本 😀")).toBe("日本 😀");
  });
  test("code points", () => {
    expect(u.codePointLabel("A")).toBe("U+0041");
    expect(u.codePointLabel("😀")).toBe("U+1F600");
    const rows = u.codePoints("é\u0301 \u200b😀");
    expect(rows.map((row) => row.code)).toEqual(["U+00E9", "U+0301", "U+0020", "U+200B", "U+1F600"]);
    expect(rows[0]!.utf8).toBe("C3 A9");
    expect(rows[1]!.char).toBe("◌\u0301");
    expect(rows[2]!.char).toBe("·");
    expect(rows.map((row) => row.kind)).toEqual(["Lower-case letter", "Combining mark", "Space", "Format (invisible)", "Symbol"]);
    expect(u.codePoints("abc", 2)).toHaveLength(2);
  });
  test("categories", () => {
    expect(["A", "a", "ʰ", "5", "Ⅷ", "\u0007", ".", "$", "+", "\ue000"].map(u.categoryOf)).toEqual([
      "Upper-case letter",
      "Lower-case letter",
      "Letter",
      "Digit",
      "Number",
      "Control",
      "Punctuation",
      "Currency",
      "Symbol",
      "Other",
    ]);
  });
  test("code point table markup escapes", () => {
    const html = u.codePointsHtml("<&");
    expect(html).toContain("&lt;");
    expect(html).toContain("&amp;");
    expect(html).not.toContain("First");
    expect(u.codePointsHtml("abc", 1)).toContain("First 1 of 3");
  });
  test("escape and unescape", () => {
    expect(u.escapeUnicode("é😀\n\u0001a")).toBe("\\u00e9\\ud83d\\ude00\n\\u0001a");
    expect(u.unescapeUnicode("\\u00e9\\ud83d\\ude00 \\u{1F600} \\x41 \\u{110000}")).toBe("é😀 😀 A \\u{110000}");
    expect(u.unescapeUnicode(u.escapeUnicode("Ünïcødé ✓"))).toBe("Ünïcødé ✓");
  });
});
