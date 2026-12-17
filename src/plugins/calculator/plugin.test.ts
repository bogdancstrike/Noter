import { describe, expect, test } from "bun:test";
import plugin from "./index";
import { activateAll, fakeApi, fieldOf, type FakeOptions } from "../fakeapi";

const setup = (options: FakeOptions = {}) => activateAll(fakeApi(options), plugin);

describe("calculator plugin", () => {
  test("evaluate keeps surrounding spaces", async () => {
    const api = await setup({ field: fieldOf(" 6 * 7 ") });
    await api.run("calculator.evaluate");
    expect(api.field!.text).toBe(" 42 ");
  });
  test("bad input shows the error and changes nothing", async () => {
    const api = await setup({ field: fieldOf("1 / 0") });
    await api.run("calculator.evaluate");
    expect(api.field!.text).toBe("1 / 0");
    expect(api.toasts[0]).toEqual({ message: "Division by zero", kind: "error" });
  });
  test("append and lines", async () => {
    const api = await setup({ field: fieldOf("2 + 2") });
    await api.run("calculator.append");
    expect(api.field!.text).toBe("2 + 2 = 4");
    const lines = await setup({ field: fieldOf("a = 2\na * 3") });
    await lines.run("calculator.lines");
    expect(lines.field!.text).toBe("a = 2\na * 3 = 6");
  });
  test("calculate prompt: result copied; cancel, blank and errors", async () => {
    const api = await setup({ answers: ["2^10", null, " ", "nope"] });
    await api.run("calculator.prompt");
    expect(api.clipboard).toBe("1024");
    expect(api.toasts[0]!.message).toBe("2^10 = 1024 (copied)");
    await api.run("calculator.prompt");
    await api.run("calculator.prompt");
    await api.run("calculator.prompt");
    expect(api.toasts.at(-1)!.kind).toBe("error");
    expect(api.settings.get("last", "")).toBe("nope");
  });
});
