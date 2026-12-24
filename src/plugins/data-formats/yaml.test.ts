import { describe, expect, test } from "bun:test";
import { isPlainSafe, jsonToYaml, parseYaml, plain, stripComment, toYaml, yamlScalar, yamlToJson } from "./yaml";

const yamlScalarOf = (value: unknown) => jsonToYaml(JSON.stringify(value));

describe("writing YAML", () => {
  test("plain-safe strings", () => {
    for (const ok of ["hello", "a b", "path/to/x", "x:y", "a#b", "caf\u00e9"]) expect(isPlainSafe(ok)).toBe(true);
    for (const bad of ["", " x", "x ", "true", "No", "null", "~", "12", "-1", "1.5", ".5", ".inf", "0x1F", "- x", "#c", "&a", "*a", "!t", "|", ">", "'q", '"q', "@x", "`x", "%x", "a: b", "a:", "a #b", "x\ty", "[a", "{a", "?x", ":x", ","]) {
      expect(isPlainSafe(bad)).toBe(false);
    }
  });
  test("scalars", () => {
    expect(yamlScalar(null)).toBe("null");
    expect(yamlScalar(true)).toBe("true");
    expect(yamlScalar(1.5)).toBe("1.5");
    expect(yamlScalar("yes")).toBe('"yes"');
    expect(yamlScalar("12")).toBe('"12"');
    expect(yamlScalar("plain")).toBe("plain");
    expect(() => yamlScalar(Number.NaN)).toThrow(/Infinity or NaN/);
  });
  test("nested structures", () => {
    const value = { name: "app", "a: b": 1, version: "1.0", tags: ["a", "b"], empty: [], none: {}, nested: { deep: { x: 1 } }, list: [{ a: 1, b: [1, 2] }, [3, 4], [], null], "odd key": true };
    expect(toYaml(value)).toBe(
      [
        "name: app",
        '"a: b": 1',
        'version: "1.0"',
        "tags:",
        "  - a",
        "  - b",
        "empty: []",
        "none: {}",
        "nested:",
        "  deep:",
        "    x: 1",
        "list:",
        "  - a: 1",
        "    b:",
        "      - 1",
        "      - 2",
        "  - - 3",
        "    - 4",
        "  - []",
        "  - null",
        "odd key: true",
        "",
      ].join("\n"),
    );
  });
  test("multi-line strings become blocks when they can", () => {
    expect(toYaml({ text: "line 1\nline 2\n" })).toBe("text: |\n  line 1\n  line 2\n");
    expect(toYaml({ text: "a\n\nb" })).toBe("text: |-\n  a\n\n  b\n");
    expect(toYaml(["a\nb"])).toBe("- |-\n  a\n  b\n");
    expect(toYaml({ text: " lead\nx" })).toBe('text: " lead\\nx"\n');
    expect(toYaml({ text: "trail \nx" })).toBe('text: "trail \\nx"\n');
    expect(toYaml({ text: "x\n\n" })).toBe('text: "x\\n\\n"\n');
  });
  test("top-level scalars and arrays", () => {
    expect(toYaml("x")).toBe("x\n");
    expect(toYaml([])).toBe("[]\n");
    expect(toYaml({})).toBe("{}\n");
  });
  test("jsonToYaml reports bad JSON", () => {
    expect(jsonToYaml('{"a":[1]}')).toBe("a:\n  - 1\n");
    expect(() => jsonToYaml("{")).toThrow(/^Invalid JSON/);
  });
  test("round trip through the reader", () => {
    const value = { a: "true", b: [{ c: "x: y", d: "#no" }, "multi\nline\n"], e: { f: null, g: -2.5e3, h: "" } };
    expect(parseYaml(toYaml(value))).toEqual(value);
  });
});

describe("reading YAML", () => {
  test("mappings, sequences, scalars and comments", () => {
    const source = [
      "# config",
      "---",
      "name: My app  # trailing comment",
      "port: 8080",
      "ratio: 0.5",
      "debug: false",
      "nothing: ~",
      "empty:",
      "hex: 0xff",
      "oct: 0o17",
      "big: 1_000",
      "exp: 1e3",
      "url: http://x.org/#frag",
      "quoted: 'it''s # here'",
      'dq: "a\\tb\\x41\\u00e9 \\"q\\""',
      "list:",
      "  - one",
      "  - two: 2",
      "    three: 3",
      "  -",
      "    nested: yes",
      "  - - deep",
      "    - deeper",
      "same-indent:",
      "- a",
      "- b",
      "flow: [1, 'two', \"three\", {k: v, n: [x, y]}, []]",
      "map: {a: 1, b: null}",
      '"quoted key": 1',
      "'single key' : 2",
    ].join("\n");
    expect(parseYaml(source)).toEqual({
      name: "My app",
      port: 8080,
      ratio: 0.5,
      debug: false,
      nothing: null,
      empty: null,
      hex: 255,
      oct: 15,
      big: 1000,
      exp: 1000,
      url: "http://x.org/#frag",
      quoted: "it's # here",
      dq: 'a\tbA\u00e9 "q"',
      list: ["one", { two: 2, three: 3 }, { nested: "yes" }, ["deep", "deeper"]],
      "same-indent": ["a", "b"],
      flow: [1, "two", "three", { k: "v", n: ["x", "y"] }, []],
      map: { a: 1, b: null },
      "quoted key": 1,
      "single key": 2,
    });
  });
  test("block scalars: literal, folded, chomping", () => {
    const source = ["lit: |", "  one", "    two", "", "fold: >", "  a", "  b", "", "  c", "    d", "strip: |-", "  x", "", "keep: |+", "  y", "", "", "none: |", "last: 1"].join("\n");
    expect(parseYaml(source)).toEqual({ lit: "one\n  two\n", fold: "a b\nc\n  d\n", strip: "x", keep: "y\n\n\n", none: "", last: 1 });
    expect(parseYaml("- |\n  in a list\n- after")).toEqual(["in a list\n", "after"]);
  });
  test("top level forms", () => {
    expect(parseYaml("")).toBeNull();
    expect(parseYaml("# only a comment\n")).toBeNull();
    expect(parseYaml("just text")).toBe("just text");
    expect(parseYaml("[1, 2]")).toEqual([1, 2]);
    expect(parseYaml("- a\n-\n- c")).toEqual(["a", null, "c"]);
    expect(parseYaml("k:\nnext: 1")).toEqual({ k: null, next: 1 });
    expect(parseYaml("a:\n  b:\n    c: 1\nd: 2")).toEqual({ a: { b: { c: 1 } }, d: 2 });
    expect(parseYaml("---\na: 1\n")).toEqual({ a: 1 });
    expect(parseYaml("x:\n  - 1\n")).toEqual({ x: [1] });
  });
  test("double-quoted escapes", () => {
    expect(parseYaml('"\\0\\a\\b\\e\\f\\n\\r\\v\\/\\\\\\ \\N\\_\\L\\P\\U0001F600"')).toBe(
      "\0\x07\b\x1b\f\n\r\v/\\ \x85\xa0" + String.fromCharCode(0x2028, 0x2029) + "\u{1F600}",
    );
  });
  test("refuses what it does not support, with the line", () => {
    expect(() => parseYaml("a: &x 1")).toThrow("YAML line 1: anchors, aliases and tags are not supported");
    expect(() => parseYaml("a: *x")).toThrow(/aliases/);
    expect(() => parseYaml("a: !!str 1")).toThrow(/tags/);
    expect(() => parseYaml("a: [&x]")).toThrow(/anchors/);
    expect(() => parseYaml("a: 1\n---\nb: 2")).toThrow("YAML line 2: only one document is supported");
    expect(() => parseYaml("a: 1\n...")).toThrow(/only one document/);
    expect(() => parseYaml("--- x")).toThrow(/content after ---/);
    expect(() => parseYaml("%YAML 1.2")).toThrow(/directives/);
    expect(() => parseYaml("? complex\n: value")).toThrow(/complex keys/);
    expect(() => parseYaml("a:\n\tb: 1")).toThrow(/tabs/);
  });
  test("structure errors", () => {
    expect(() => parseYaml("a: 1\na: 2")).toThrow(/repeated/);
    expect(() => parseYaml("a: 1\n- b")).toThrow(/list item where a key/);
    expect(() => parseYaml("a: 1\njust text")).toThrow(/expected “key: value”|expected/);
    expect(() => parseYaml("a: 1\n    b: 2")).toThrow(/bad indentation/);
    expect(() => parseYaml("- a\n    - b")).toThrow(/bad indentation/);
    expect(() => parseYaml("text\n  more")).toThrow(/unexpected content/);
    expect(() => parseYaml("  a: 1\nb: 2")).toThrow(/bad indentation/);
    expect(() => parseYaml('a: "x" y')).toThrow(/must end the value/);
    expect(() => parseYaml('a: "\\q"')).toThrow(/unknown escape/);
  });
  test("flow errors", () => {
    expect(() => parseYaml("['a' 2]")).toThrow(/expected “,” or “\]”/);
    expect(() => parseYaml("{a 1}")).toThrow(/expected “:”/);
    expect(() => parseYaml("{a: 'x' b}")).toThrow(/expected “,” or “}”/);
    expect(() => parseYaml("[1] x")).toThrow(/unexpected “x”/);
    expect(() => parseYaml("['open]")).toThrow(/unclosed quote/);
  });
  test("keys that only look quoted", () => {
    expect(() => parseYaml('"a" b: 1')).toThrow(/must end the value/);
    expect(() => parseYaml("'unclosed: 1")).toThrow(/must end the value/);
  });
  test("stripComment and plain", () => {
    expect(stripComment("a # c")).toBe("a");
    expect(stripComment("# c")).toBe("");
    expect(stripComment("a#b")).toBe("a#b");
    expect(stripComment("it's # c")).toBe("it's");
    expect(stripComment('"a \\" # b" # c')).toBe('"a \\" # b"');
    expect(plain("TRUE")).toBe(true);
    expect(plain("Null")).toBeNull();
    expect(plain("+5")).toBe(5);
    expect(plain("1.2.3")).toBe("1.2.3");
  });
  test("yamlToJson", () => {
    expect(yamlToJson("a: [1]")).toBe('{\n  "a": [\n    1\n  ]\n}');
  });
  test("any string comes back as it was, and as PyYAML reads it", () => {
    // Quoted: a break or a space first, a break alone, what looks like the end of the text, what YAML does not print.
    const quoted = ["\n    SELECT 1\n      FROM t\n", "\n", "\n---", "  a\nb", "=", "<<", "a\u0085b", "a\u2028b", "\ufeffa", "a\n\u00a0"];
    for (const text of quoted) expect(yamlScalarOf({ k: text })).toStartWith('k: "');
    expect(jsonToYaml('"a\\n---"')).toBe('"a\\n---"\n');
    expect(jsonToYaml('{"a":"\\u0085\\u2028"}')).toBe('a: "\\u0085\\u2028"\n');
    const parts = ["a", "b", " ", "\n", "\t", '"', "\\", ":", "#", "-", "{", "]", ",", "'", "1", "&", "*", "|", ">", "%", "@", "~", "é", "\u00a0", "\u0085", "\u2028", "?", "=", "---", "...", "true", "12:30", "\u{1F600}"];
    let seed = 3;
    const rand = (n: number) => Math.floor(((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x80000000) * n);
    const text = () => Array.from({ length: 1 + rand(5) }, () => parts[rand(parts.length)]).join("");
    for (let i = 0; i < 3_000; i++) {
      const json = JSON.stringify({ k: text(), l: [text(), { [text()]: text() }] });
      expect(JSON.stringify(JSON.parse(yamlToJson(jsonToYaml(json))))).toBe(json);
      const alone = JSON.stringify(text());
      expect(yamlToJson(jsonToYaml(alone))).toBe(alone);
    }
  });
  test("no number is changed on the way, nor a key lost", () => {
    const json = '{\n  "id": 1234567890123456789,\n  "big": 1e400,\n  "constructor": 1,\n  "__proto__": 2\n}';
    const yaml = "id: 1234567890123456789\nbig: 1e400\nconstructor: 1\n__proto__: 2\n";
    expect(jsonToYaml(json)).toBe(yaml);
    expect(yamlToJson(yaml)).toBe(json);
    expect(yamlToJson("- +9_007_199_254_740_993\n- 0xFFFFFFFFFFFFFFFF\n- .5\n- -.50\n- 5.\n- 007")).toBe(JSON.stringify([1, 2, 0.5, -0.5, 5, 7], null, 2).replace("1,", "9007199254740993,").replace("2,", "18446744073709551615,"));
    expect(() => jsonToYaml('{"a":1,"a":2}')).toThrow("“a” is repeated");
    expect(() => yamlToJson("{a: 1, a: 2}")).toThrow("“a” is repeated");
  });
});
