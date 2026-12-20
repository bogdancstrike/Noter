import { describe, expect, test } from "bun:test";
import { activateAll, fakeApi, fieldOf } from "../fakeapi";
import plugin from "./index";

describe("json-tools settings", () => {
  test("the indentation is a number setting, 2 by default, that Format uses", async () => {
    const api = await activateAll(fakeApi({ field: fieldOf('{"a":1}', "code") }), plugin);
    expect(api.settingsSpecs[0]).toMatchObject({ title: "JSON", fields: [{ key: "indent", type: "number", default: 2 }] });
    await api.run("json-tools.format");
    expect(api.field!.text).toBe('{\n  "a": 1\n}');
    api.settings.set("indent", 4);
    await api.run("json-tools.format");
    expect(api.field!.text).toBe('{\n    "a": 1\n}');
  });
});
