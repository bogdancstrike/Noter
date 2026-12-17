import { describe, expect, test } from "bun:test";
import { decodeEntities, parseXml } from "./xml";

describe("decodeEntities", () => {
  test("numeric entities in decimal and hex, named ones in any case", () => {
    expect(decodeEntities("&#65;&#x42;&#X43;&AMP;&lt;")).toBe("ABC&<");
  });

  test("unknown named entities are left as written", () => {
    expect(decodeEntities("&nbsp; &copy;")).toBe("&nbsp; &copy;");
  });
});

describe("parseXml, declarations", () => {
  test("a DOCTYPE is skipped", () => {
    const root = parseXml(`<?xml version="1.0"?><!DOCTYPE note SYSTEM "note.dtd"><note><to>Ann</to></note>`);
    expect(root.name).toBe("note");
    expect(root.children[0]!.text).toBe("Ann");
  });

  test("an unterminated DOCTYPE runs to the end of the input", () => {
    expect(() => parseXml(`<!DOCTYPE note`)).toThrow("There is no XML in this file.");
  });

  test("an unclosed end tag is an error", () => {
    expect(() => parseXml(`<a></a`)).toThrow(/Unclosed end tag/);
  });
});
