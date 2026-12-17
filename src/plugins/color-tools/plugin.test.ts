import { describe, expect, test } from "bun:test";
import plugin from "./index";
import { activateAll, fakeApi, fieldOf, type FakeOptions } from "../fakeapi";

const setup = (options: FakeOptions = {}) => activateAll(fakeApi(options), plugin);

describe("color-tools plugin", () => {
  test("conversions and adjustments", async () => {
    const api = await setup({ field: fieldOf("#ff0000") });
    const steps: [string, string][] = [
      ["to-rgb", "rgb(255, 0, 0)"],
      ["to-hsl", "hsl(0, 100%, 50%)"],
      ["lighten", "hsl(0, 100%, 60%)"],
      ["darken", "hsl(0, 100%, 50%)"],
      ["to-hex", "#ff0000"],
      ["cycle", "rgb(255, 0, 0)"],
      ["invert", "rgb(0, 255, 255)"],
    ];
    for (const [command, expected] of steps) {
      api.field!.from = 0;
      api.field!.to = 0;
      await api.run(`color-tools.${command}`);
      expect(api.field!.text).toBe(expected);
    }
  });
  test("no colour: the error is shown", async () => {
    const api = await setup({ field: fieldOf("plain") });
    await api.run("color-tools.to-hex");
    expect(api.toasts[0]!.kind).toBe("error");
  });
  test("contrast and mix show markup; they need colours", async () => {
    const api = await setup({ field: fieldOf("#000 #fff") });
    await api.run("color-tools.contrast");
    expect(api.shown[0]!.content).toContain("21:1");
    await api.run("color-tools.mix");
    expect(api.clipboard).toBe("#808080");
    const none = await setup({ field: fieldOf("red") });
    await none.run("color-tools.mix");
    none.field = fieldOf("words");
    await none.run("color-tools.contrast");
    expect(none.toasts.map((toast) => toast.message)).toEqual(["Select two colours to mix", "Select a colour, or two colours to compare"]);
  });
  test("random colour at the caret", async () => {
    const api = await setup({ field: fieldOf("", "code", 0) });
    await api.run("color-tools.random");
    expect(api.field!.text).toMatch(/^#[0-9a-f]{6}$/);
  });
});
