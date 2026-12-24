import { describe, expect, test } from "bun:test";
import { parseXml } from "./xml";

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
