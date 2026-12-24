import { describe, expect, test } from "bun:test";
import { checkJson, formatJson, jsonToRows, minifyJson, sortJsonKeys } from "./json-tools/json";
import { decodeEntities } from "../shared/encode";
import { base64Decode, base64Encode, htmlEscape, sha256, urlDecode, urlEncode } from "./encode/encode";
import { blocksText, textStats } from "./word-count/count";
import { isoTimestamp, loremIpsum, uuid } from "./insert/generate";
import { detectLanguage } from "./syntax-highlighting/detect";
import { list, paragraph, table, tableRow, code } from "../shared/document";

describe("json-tools", () => {
  test("no number or key is changed by laying out, sorting or making a table", () => {
    const source = '{"b":1234567890123456789,"a":1e400,"b":2.0}';
    expect(minifyJson(formatJson(source))).toBe(source);
    expect(sortJsonKeys(source, 0)).toBe('{"a":1e400,"b":1234567890123456789,"b":2.0}');
    expect(jsonToRows('[{"id":1234567890123456789,"n":"x","o":{"p":1.0}}]')).toEqual([["id", "n", "o"], ["1234567890123456789", "x", '{"p":1.0}']]);
  });
  test("format, minify, sort keys", () => {
    expect(formatJson('{"b":1,"a":[1,2]}')).toBe('{\n  "b": 1,\n  "a": [\n    1,\n    2\n  ]\n}');
    expect(minifyJson('{ "a" : 1 }')).toBe('{"a":1}');
    expect(sortJsonKeys('{"b":{"d":1,"c":2},"a":0}', 0)).toBe('{"a":0,"b":{"c":2,"d":1}}');
  });
  test("validation reports failures and throws from transforms", () => {
    expect(checkJson("[1,2]").ok).toBe(true);
    expect(checkJson("{a:1}").ok).toBe(false);
    expect(checkJson("").ok).toBe(false);
    expect(() => formatJson("{oops")).toThrow(/Invalid JSON/);
  });
  test("array of objects to rows", () => {
    expect(jsonToRows('[{"a":1,"b":"x"},{"a":2,"c":null}]')).toEqual([["a", "b", "c"], ["1", "x", ""], ["2", "", ""]]);
  });
});

describe("encode", () => {
  test("Base64 round-trips UTF-8 and accepts URL-safe input", () => {
    expect(base64Encode("héllo ✓")).toBe("aMOpbGxvIOKckw==");
    expect(base64Decode("aMOpbGxvIOKckw")).toBe("héllo ✓");
    expect(() => base64Decode("not base64!")).toThrow();
  });
  test("URL and HTML", () => {
    expect(urlEncode("a b&c")).toBe("a%20b%26c");
    expect(urlDecode("a+b%26c")).toBe("a b&c");
    expect(htmlEscape(`<a href="x">'</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;&#39;&lt;/a&gt;");
    expect(decodeEntities("&lt;&#x41;&#66;&amp;&unknown;")).toBe("<AB&&unknown;");
  });
  test("SHA-256", async () => {
    expect(await sha256("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
});

describe("word-count", () => {
  test("counts words, characters and reading time", () => {
    const stats = textStats("Hello, world! It's a test-case.\n\nSecond paragraph here.");
    expect(stats.words).toBe(8);
    expect(stats.paragraphs).toBe(2);
    expect(stats.lines).toBe(3);
    expect(stats.readingMinutes).toBe(1);
    expect(textStats("").words).toBe(0);
    expect(textStats("").readingMinutes).toBe(0);
  });
  test("reads text out of blocks", () => {
    const grid = table(0, 0);
    grid.rows = [tableRow(["<b>a</b>", "b"])];
    const text = blocksText([paragraph("One <i>two</i>"), list("bullet", ["three", "four"]), grid, code("x = 1")]);
    expect(textStats(text).words).toBe(8); // One two three four a b x 1
  });
});

describe("insert", () => {
  test("uuid shape and ISO timestamp", () => {
    expect(uuid()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(isoTimestamp(new Date(2026, 11, 16, 9, 5, 7))).toMatch(/^2026-12-16T09:05:07[+-]\d\d:\d\d$/);
  });
  test("lorem ipsum is deterministic for a seed", () => {
    expect(loremIpsum(2, 7)).toBe(loremIpsum(2, 7));
    expect(loremIpsum(3).split("\n\n")).toHaveLength(3);
    expect(loremIpsum(1).startsWith("Lorem ipsum dolor sit amet")).toBe(true);
  });
});

describe("detectLanguage", () => {
  test.each([
    ["#!/usr/bin/env bash\necho hi", "bash"],
    ["#!/usr/bin/python3\nprint(1)", "python"],
    ["FROM node:20-alpine\nRUN npm ci\nCMD [\"node\", \"index.js\"]", "dockerfile"],
    ["def main():\n    print('hi')\n", "python"],
    ["public class Main {\n  public static void main(String[] a) { System.out.println(1); }\n}", "java"],
    ['{"name": "x", "version": 1}', "json"],
    ["SELECT id FROM users WHERE id = 1;", "sql"],
    ["package main\n\nimport \"fmt\"\n\nfunc main() { fmt.Println(1) }", "go"],
    ["<?php echo 1;", "php"],
  ])("%p → %p", (text, id) => {
    expect(detectLanguage(text)).toBe(id);
  });
  test("unclear text is null", () => {
    expect(detectLanguage("just some words")).toBeNull();
    expect(detectLanguage("")).toBeNull();
  });
});
