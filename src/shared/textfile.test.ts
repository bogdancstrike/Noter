import { describe, expect, test } from "bun:test";
import { decodeText, encodeText, languageOfFile, looksLikeText, textDoc, textOfDoc } from "./textfile";

const bytes = (text: string) => new TextEncoder().encode(text);

describe("looksLikeText", () => {
  test("text, empty files and UTF-16 with a mark are text; NULs and noise are not", () => {
    expect(looksLikeText(bytes("hello\nworld\t1\r\n"))).toBe(true);
    expect(looksLikeText(new Uint8Array())).toBe(true);
    expect(looksLikeText(new Uint8Array([0xff, 0xfe, 0x68, 0x00]))).toBe(true);
    expect(looksLikeText(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00]))).toBe(false);
    expect(looksLikeText(new Uint8Array(Array.from({ length: 200 }, (_, i) => (i * 37) % 32 || 1)))).toBe(false);
    // Latin-1 accents in a legacy file are still text.
    expect(looksLikeText(new Uint8Array([0x63, 0x61, 0x66, 0xe9, 0x0a]))).toBe(true);
  });
});

describe("decodeText and encodeText", () => {
  test("round-trip byte for byte: CRLF, a BOM, a final newline or none", () => {
    for (const raw of ["a\r\nb\r\n", "a\nb", "﻿title\nbody\n", "x\ry\r", ""]) {
      const input = bytes(raw);
      const { text, shape } = decodeText(input);
      expect(text.includes("\r")).toBe(false);
      expect(Array.from(encodeText(text, shape))).toEqual(Array.from(input));
    }
  });

  test("an edited text keeps the file's line endings", () => {
    const { text, shape } = decodeText(bytes("one\r\ntwo\r\n"));
    expect(text).toBe("one\ntwo");
    expect(new TextDecoder().decode(encodeText(`${text}\nthree`, shape))).toBe("one\r\ntwo\r\nthree\r\n");
  });

  test("UTF-16 and Windows-1252 files read as their words", () => {
    expect(decodeText(new Uint8Array([0xff, 0xfe, 0x68, 0x00, 0x69, 0x00])).text).toBe("hi");
    expect(decodeText(new Uint8Array([0x63, 0x61, 0x66, 0xe9])).text).toBe("café");
  });
});

describe("text notes", () => {
  test("one page named after the file, one code block in the file's language", () => {
    const doc = textDoc("print(1)", "script.py");
    expect(doc.pages).toHaveLength(1);
    expect(doc.pages[0]!.title).toBe("script.py");
    const block = doc.pages[0]!.blocks[0]!;
    expect(block.kind === "code" && block.language).toBe("python");
    expect(textOfDoc(doc)).toBe("print(1)");
    expect(languageOfFile("notes.txt")).toBe("text");
    expect(languageOfFile("no-idea.zzz")).toBe("text");
    expect(languageOfFile("index.html")).toBe("html");
    expect(textOfDoc(textDoc("", "a.txt"))).toBe("");
  });
});
