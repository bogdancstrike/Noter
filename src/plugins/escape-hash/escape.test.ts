import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import * as e from "./escape";

describe("checksums", () => {
  test("MD5: RFC 1321 vectors and UTF-8", () => {
    expect(e.md5("")).toBe("d41d8cd98f00b204e9800998ecf8427e");
    expect(e.md5("a")).toBe("0cc175b9c0f1b6a831c399e269772661");
    expect(e.md5("abc")).toBe("900150983cd24fb0d6963f7d28e17f72");
    expect(e.md5("message digest")).toBe("f96b697d7cb7938d525a2f31aaf161d0");
    expect(e.md5("abcdefghijklmnopqrstuvwxyz")).toBe("c3fcd3d76192e4007dfb496cca67e13b");
    expect(e.md5("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789")).toBe("d174ab98d277d9f5a5611c2c9f419d9f");
    expect(e.md5("12345678901234567890123456789012345678901234567890123456789012345678901234567890")).toBe("57edf4a22be3c955ac49da2e2107b67a");
    for (const text of ["h\u00e9llo", "\u{1F600} emoji", "x".repeat(55), "y".repeat(56), "z".repeat(64), "w".repeat(1000)]) {
      expect(e.md5(text)).toBe(createHash("md5").update(text, "utf8").digest("hex"));
    }
    expect(e.md5("The quick brown fox jumps over the lazy dog")).toBe("9e107d9d372bb6826bd81d3542a419d6");
  });
  test("CRC-32 and Adler-32", () => {
    expect(e.crc32("")).toBe("00000000");
    expect(e.crc32("123456789")).toBe("cbf43926");
    expect(e.crc32("The quick brown fox jumps over the lazy dog")).toBe("414fa339");
    expect(e.adler32("Wikipedia")).toBe("11e60398");
    expect(e.adler32("")).toBe("00000001");
  });
});

describe("hex and binary", () => {
  test("round-trips UTF-8", () => {
    expect(e.hexEncode("h\u00e9")).toBe("68c3a9");
    expect(e.hexDecode("68 c3:a9")).toBe("h\u00e9");
    expect(e.hexDecode("0x41 0x42")).toBe("AB");
    expect(e.binaryEncode("A")).toBe("01000001");
    expect(e.binaryDecode("01000001 01000010")).toBe("AB");
  });
  test("bad input throws", () => {
    expect(() => e.hexDecode("zz")).toThrow(/0-9/);
    expect(() => e.hexDecode("abc")).toThrow(/groups of 2/);
    expect(() => e.hexDecode("ff")).toThrow(/not UTF-8/);
    expect(() => e.binaryDecode("012")).toThrow(/0 and 1/);
    expect(() => e.binaryDecode("0101")).toThrow(/groups of 8/);
  });
});

describe("rotations", () => {
  test("ROT13 and ROT47 are their own inverse", () => {
    expect(e.rot13("Hello, World!")).toBe("Uryyb, Jbeyq!");
    expect(e.rot13(e.rot13("abcXYZ"))).toBe("abcXYZ");
    expect(e.rot47("Hello")).toBe("w6==@");
    expect(e.rot47(e.rot47("a~! z"))).toBe("a~! z");
  });
});

describe("JavaScript escapes", () => {
  test("escape", () => {
    expect(e.jsEscape('a"b\'c\\d\ne\tf')).toBe('a\\"b\\\'c\\\\d\\ne\\tf');
    expect(e.jsEscape("\u0001\u007f\u00e9")).toBe("\\x01\\x7f\\u00e9");
    expect(e.jsEscape("\0x")).toBe("\\0x");
    expect(e.jsEscape("\u00001")).toBe("\\x001");
    expect(e.jsEscape("\r\b\f\v")).toBe("\\r\\b\\f\\v");
  });
  test("unescape", () => {
    expect(e.jsUnescape('a\\"b\\nc\\td\\\\')).toBe('a"b\nc\td\\');
    expect(e.jsUnescape("\\x41\\u00e9\\u{1F600}")).toBe("A\u00e9\u{1F600}");
    expect(e.jsUnescape("\\a\\q")).toBe("aq");
    expect(e.jsUnescape("line\\\nnext")).toBe("linenext");
    expect(e.jsUnescape("\\0")).toBe("\0");
    expect(() => e.jsUnescape("\\u12")).toThrow(/Incomplete/);
    expect(() => e.jsUnescape("\\u{110000}")).toThrow(/not a character/);
  });
  test("round trip", () => {
    const text = "tab\there \"quoted\" \u00e9 \u{1F600} back\\slash";
    expect(e.jsUnescape(e.jsEscape(text))).toBe(text);
  });
});

describe("C escapes", () => {
  test("escape and unescape", () => {
    expect(e.cEscape('a"\\\n\x07\u0001\u00e9')).toBe('a\\"\\\\\\n\\a\\001\\303\\251');
    expect(e.cUnescape('a\\"\\\\\\n\\a\\001\\303\\251')).toBe('a"\\\n\x07\u0001\u00e9');
    expect(e.cUnescape("\\x41\\xc3\\xa9\\e\\?")).toBe("A\u00e9\x1b?");
    expect(e.cUnescape("\\q")).toBe("q");
  });
  test("bad input", () => {
    expect(() => e.cUnescape("abc\\")).toThrow(/lone backslash/);
    expect(() => e.cUnescape("\\xg")).toThrow(/hex digits/);
    expect(() => e.cUnescape("\\377")).toThrow(/not UTF-8/);
  });
});

describe("quoting", () => {
  test("quotes, shell and SQL", () => {
    expect(e.escapeQuotes(`say "hi" it's \`x\` \\`)).toBe(`say \\"hi\\" it\\'s \\\`x\\\` \\\\`);
    expect(e.shellQuote("plain-word_1.txt")).toBe("plain-word_1.txt");
    expect(e.shellQuote("it's here")).toBe(`'it'\\''s here'`);
    expect(e.shellQuote("")).toBe("''");
    expect(e.sqlQuote("O'Brien")).toBe("'O''Brien'");
  });
});
