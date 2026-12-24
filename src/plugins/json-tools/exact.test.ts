import { describe, expect, test } from "bun:test";
import { JSON_DEPTH } from "../../shared/limits";
import { ExactNumber, nodeOf, numberOf, readJson, valueOf, writeJson } from "./exact";

describe("reading and writing", () => {
  test("lays ordinary JSON out as JSON.stringify does", () => {
    const value = { a: [1, 2.5, -3e-7, [], {}, [[]]], "b c": { d: null, e: true, "": "q\"\\\n" }, f: "[1,2]:{}" };
    for (const source of [JSON.stringify(value), JSON.stringify(value, null, "\t \n".slice(0, 2))])
      for (const indent of [0, 1, 2, 4, 20, "\t"]) expect(writeJson(readJson(source), indent)).toBe(JSON.stringify(value, null, indent));
    for (const top of ['"x"', "1", "null", " [ ] ", "{}"]) expect(writeJson(readJson(top))).toBe(top.replace(/ /g, ""));
  });

  test("changes no number, key or string", () => {
    const source = '{"id":1234567890123456789,"big":1e400,"f":1.10,"z":-0,"a":1,"a":2,"s":"\\u00e9\\/"}';
    expect(writeJson(readJson(source))).toBe(source);
  });

  test("what is not JSON is refused; so is what nests too deep", () => {
    expect(() => readJson('{"a" 1}')).toThrow();
    expect(() => readJson("")).toThrow();
    const nested = (depth: number) => "[".repeat(depth) + "]".repeat(depth);
    expect(writeJson(readJson(nested(JSON_DEPTH)))).toBe(nested(JSON_DEPTH));
    expect(() => readJson(nested(JSON_DEPTH + 1))).toThrow("nested more than");
  });
});

describe("values", () => {
  test("a number is a number when that says the same, else as written", () => {
    for (const same of ["0", "1", "-5", "1.50", "1e3", "0.1", "100000000000000000000", "9007199254740991", "5e-324", "1E+2", "0.0"]) expect(numberOf(same)).toBe(Number(same));
    for (const text of ["1234567890123456789", "9007199254740993", "1e400", "3.14159265358979323846", "-0", "1e-400"]) expect(numberOf(text)).toEqual(new ExactNumber(text));
  });

  test("there and back; two keys of one name have no value", () => {
    const source = '{"a":[1,1234567890123456789,"x"],"__proto__":{"b":null}}';
    expect(writeJson(nodeOf(valueOf(readJson(source))))).toBe(source);
    expect(() => valueOf(readJson('{"a":1,"a":2}'))).toThrow("“a” is repeated");
  });
});
