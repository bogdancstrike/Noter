import { describe, expect, test } from "bun:test";
import { fromJsonString, jsonToQuery, jsonToTypescript, pascalName, queryToJson, singular, toJsonString } from "./formats";

describe("names", () => {
  test("pascalName", () => {
    expect(pascalName("first_name")).toBe("FirstName");
    expect(pascalName("user-profile.data")).toBe("UserProfileData");
    expect(pascalName("--")).toBe("Item");
    expect(pascalName("3d")).toBe("T3d");
  });
  test("singular", () => {
    expect(singular("categories")).toBe("category");
    expect(singular("items")).toBe("item");
    expect(singular("status")).toBe("status");
    expect(singular("class")).toBe("class");
    expect(singular("data")).toBe("dataItem");
  });
});

describe("jsonToTypescript", () => {
  test("objects, optional keys, unions and nested names", () => {
    const json = JSON.stringify({
      id: 1,
      "first-name": "a",
      tags: ["x"],
      items: [{ a: 1, child: { z: true } }, { a: 2, b: "x", child: { z: false, w: null } }],
      meta: { ok: true },
      mixed: [1, "a"],
      none: [],
      either: [{ k: 1 }, "text"],
    });
    expect(jsonToTypescript(json)).toBe(
      [
        "export interface Root {",
        "  id: number;",
        '  "first-name": string;',
        "  tags: string[];",
        "  items: Item[];",
        "  meta: Meta;",
        "  mixed: (number | string)[];",
        "  none: unknown[];",
        "  either: (string | EitherItem)[];",
        "}",
        "",
        "export interface Item {",
        "  a: number;",
        "  child: Child;",
        "  b?: string;",
        "}",
        "",
        "export interface Child {",
        "  z: boolean;",
        "  w?: null;",
        "}",
        "",
        "export interface Meta {",
        "  ok: boolean;",
        "}",
        "",
        "export interface EitherItem {",
        "  k: number;",
        "}",
        "",
      ].join("\n"),
    );
  });
  test("repeated names get a number; empty objects", () => {
    const out = jsonToTypescript(JSON.stringify({ meta: { meta: {} } }), "Meta");
    expect(out).toContain("export interface Meta {\n  meta: Meta2;\n}");
    expect(out).toContain("export interface Meta2 {\n  meta: Meta3;\n}");
    expect(out).toContain("export interface Meta3 {\n}");
  });
  test("top-level arrays and scalars", () => {
    expect(jsonToTypescript('[{"a":1}]')).toBe("export type Root = RootItem[];\n\nexport interface RootItem {\n  a: number;\n}\n");
    expect(jsonToTypescript('[1,"a"]')).toBe("export type Root = (number | string)[];\n");
    expect(jsonToTypescript("[]")).toBe("export type Root = unknown[];\n");
    expect(jsonToTypescript('"x"', "Name")).toBe("export type Name = string;\n");
    expect(jsonToTypescript("[[1]]")).toBe("export type Root = number[][];\n");
  });
  test("bad JSON", () => {
    expect(() => jsonToTypescript("{")).toThrow(/^Invalid JSON/);
  });
});

describe("query strings", () => {
  test("to JSON: repeats, blanks, URLs, plus signs", () => {
    expect(JSON.parse(queryToJson("https://x.org/p?a=1&b=x+y%21&a=2&a=3&c&=v#frag"))).toEqual({ a: ["1", "2", "3"], b: "x y!", c: "", "": "v" });
    expect(JSON.parse(queryToJson("k=v&&"))).toEqual({ k: "v" });
    expect(queryToJson("constructor=1&__proto__=2")).toBe('{\n  "constructor": "1",\n  "__proto__": "2"\n}');
    expect(() => queryToJson("?")).toThrow("No query parameters found");
    expect(() => queryToJson("a=%E0%A4%A")).toThrow(/Cannot decode/);
  });
  test("from JSON: arrays repeat, objects nest, null is empty", () => {
    expect(jsonToQuery('{"a":[1,2],"b":{"c":"x y"},"d":null,"e":true}')).toBe("a=1&a=2&b[c]=x%20y&d=&e=true");
    expect(jsonToQuery('{"id":1234567890123456789}')).toBe("id=1234567890123456789");
    expect(() => jsonToQuery("[1]")).toThrow(/needs a JSON object/);
    expect(() => jsonToQuery("nope")).toThrow(/^Invalid JSON/);
  });
});

describe("JSON string literals", () => {
  test("wrap and unwrap", () => {
    expect(toJsonString('say "hi"\n')).toBe('"say \\"hi\\"\\n"');
    expect(fromJsonString('"say \\"hi\\"\\n"')).toBe('say "hi"\n');
    expect(fromJsonString("a\\tb")).toBe("a\tb");
    expect(fromJsonString('  "x"  ')).toBe("x");
    expect(() => fromJsonString('"bad\\q"')).toThrow("Not a valid JSON string");
    expect(() => fromJsonString('a"b')).toThrow("Not a valid JSON string");
  });
});
