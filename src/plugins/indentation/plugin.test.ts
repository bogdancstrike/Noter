import { describe, expect, test } from "bun:test";
import plugin from "./index";
import { activateAll, fakeApi, fieldOf } from "../fakeapi";

describe("indentation commands", () => {
  test("every command runs", async () => {
    const api = await activateAll(fakeApi(), plugin);
    for (const id of api.commandsById.keys()) {
      api.field = fieldOf("\t  a\n    b");
      await api.run(id);
    }
    expect(api.commandsById.size).toBe(7);
  });
  test("the tab width is asked and remembered; cancel changes nothing", async () => {
    const api = await activateAll(fakeApi({ field: fieldOf("\ta"), answers: ["2", null] }), plugin);
    await api.run("indentation.tabs-to-spaces");
    expect(api.field!.text).toBe("  a");
    expect(api.settings.get("tabWidth", 0)).toBe(2);
    api.field = fieldOf("    a");
    await api.run("indentation.spaces-to-tabs");
    expect(api.field.text).toBe("    a");
  });
  test("a non-number is refused", async () => {
    const api = await activateAll(fakeApi({ field: fieldOf("\ta"), answers: ["wide"] }), plugin);
    await api.run("indentation.tabs-to-spaces");
    expect(api.field!.text).toBe("\ta");
    expect(api.toasts[0]!.kind).toBe("error");
  });
});
