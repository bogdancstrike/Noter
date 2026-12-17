import { describe, expect, test } from "bun:test";
import plugin from "./index";
import { activateAll, fakeApi, fieldOf } from "../fakeapi";

describe("align commands", () => {
  test("every command runs", async () => {
    const api = await activateAll(fakeApi({ answers: ["=", "="] }), plugin);
    for (const id of api.commandsById.keys()) {
      api.field = fieldOf("a = 1, b: |c|\nlonger = 2, dd: |e|");
      await api.run(id);
    }
    expect(api.commandsById.size).toBe(6);
  });
  test("align on… asks, remembers; cancel does nothing", async () => {
    const api = await activateAll(fakeApi({ field: fieldOf("a -> 1\nbbb -> 2"), answers: ["->", null] }), plugin);
    await api.run("align.custom");
    expect(api.field!.text).toBe("a   -> 1\nbbb -> 2");
    expect(api.settings.get("separator", "")).toBe("->");
    api.field = fieldOf("a -> 1\nbbb -> 2");
    await api.run("align.custom-all");
    expect(api.field.text).toBe("a -> 1\nbbb -> 2");
  });
  test("an empty separator is reported", async () => {
    const api = await activateAll(fakeApi({ field: fieldOf("a"), answers: [""] }), plugin);
    await api.run("align.custom");
    expect(api.toasts[0]!.kind).toBe("error");
  });
});
