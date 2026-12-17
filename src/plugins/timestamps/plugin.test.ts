import { describe, expect, test } from "bun:test";
import plugin from "./index";
import { activateAll, fakeApi, fieldOf, type FakeOptions } from "../fakeapi";

const setup = (options: FakeOptions = {}) => activateAll(fakeApi(options), plugin);

describe("timestamps plugin", () => {
  test("round trip", async () => {
    const api = await setup({ field: fieldOf("1797500000") });
    await api.run("timestamps.to-iso");
    expect(api.field!.text).toBe("2026-12-17T09:33:20Z");
    await api.run("timestamps.to-unix-ms");
    expect(api.field!.text).toBe("1797500000000");
    await api.run("timestamps.to-iso");
    await api.run("timestamps.to-unix");
    expect(api.field!.text).toBe("1797500000");
  });
  test("show, and an error for something else", async () => {
    const api = await setup({ field: fieldOf("1797500000") });
    await api.run("timestamps.show");
    expect(api.shown[0]!.content).toContain("2026-12-17T09:33:20Z");
    const bad = await setup({ field: fieldOf("hello") });
    await bad.run("timestamps.show");
    expect(bad.toasts[0]!.kind).toBe("error");
  });
  test("insert now as, or cancel", async () => {
    const api = await setup({ field: fieldOf("", "code", 0), picks: ["unix", null] });
    await api.run("timestamps.now");
    expect(api.field!.text).toMatch(/^\d{10}$/);
    await api.run("timestamps.now");
    expect(api.field!.text).toMatch(/^\d{10}$/);
  });
});
