import { describe, expect, test } from "bun:test";
import plugin from "./index";
import { activateAll, fakeApi, fieldOf } from "../fakeapi";

const long = "word ".repeat(40).trim();

describe("wrap commands", () => {
  test("fixed widths", async () => {
    const api = await activateAll(fakeApi(), plugin);
    for (const width of [72, 80, 100]) {
      api.field = fieldOf(long);
      await api.run(`wrap.wrap-${width}`);
      expect(Math.max(...api.field.text.split("\n").map((line) => line.length))).toBeLessThanOrEqual(width);
    }
  });
  test("wrap at… asks, remembers, and cancels", async () => {
    const api = await activateAll(fakeApi({ field: fieldOf(long), answers: ["20", null] }), plugin);
    await api.run("wrap.wrap-at");
    expect(api.field!.text.split("\n")[0]!.length).toBeLessThanOrEqual(20);
    expect(api.settings.get("width", 0)).toBe(20);
    const before = api.field!.text;
    api.field = fieldOf(before);
    await api.run("wrap.wrap-at");
    expect(api.field.text).toBe(before);
  });
  test("unwrap", async () => {
    const api = await activateAll(fakeApi({ field: fieldOf("a\nb") }), plugin);
    await api.run("wrap.unwrap");
    expect(api.field!.text).toBe("a b");
  });
});
