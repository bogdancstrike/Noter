import { describe, expect, test } from "bun:test";
import plugin from "./index";
import { activateAll, fakeApi, fieldOf } from "../fakeapi";

const cases: [string, string, string][] = [
  ["xml-format", "<a><b>1</b></a>", "<a>\n  <b>1</b>\n</a>"],
  ["xml-minify", "<a>\n <b/>\n</a>", "<a><b/></a>"],
  ["json-to-yaml", '{"a":1}', "a: 1\n"],
  ["yaml-to-json", "a: 1", '{\n  "a": 1\n}'],
  ["json-to-ts", '{"a":1}', "export interface Root {\n  a: number;\n}\n"],
  ["query-to-json", "a=1", '{\n  "a": "1"\n}'],
  ["json-to-query", '{"a":1}', "a=1"],
  ["to-json-string", "x", '"x"'],
  ["from-json-string", '"x"', "x"],
];

describe("data-formats plugin", () => {
  test("every command converts the selection", async () => {
    const api = await activateAll(fakeApi(), plugin);
    expect(api.commandsById.size).toBe(cases.length);
    for (const [id, input, output] of cases) {
      api.field = fieldOf(input);
      await api.run(`data-formats.${id}`);
      expect(api.field.text).toBe(output);
    }
  });
  test("bad input shows the error and changes nothing", async () => {
    const api = await activateAll(fakeApi({ field: fieldOf("not xml") }), plugin);
    await api.run("data-formats.xml-format");
    expect(api.toasts[0]).toEqual({ message: "This does not look like XML or HTML", kind: "error" });
    expect(api.field!.text).toBe("not xml");
  });
  test("with nothing to work on, a hint", async () => {
    const api = await activateAll(fakeApi(), plugin);
    await api.run("data-formats.json-to-yaml");
    expect(api.toasts[0]!.message).toMatch(/Select some text/);
  });
});
