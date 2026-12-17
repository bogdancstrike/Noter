import { describe, expect, test } from "bun:test";
import plugin from "./index";
import { activateAll, fakeApi, fieldOf, type FakeOptions } from "../fakeapi";

const setup = (options: FakeOptions = {}) => activateAll(fakeApi(options), plugin);

describe("id-generator plugin", () => {
  test("identifiers go in at the caret", async () => {
    const api = await setup({ field: fieldOf("", "code", 0) });
    await api.run("id-generator.ulid");
    expect(api.field!.text).toMatch(/^[0-9A-Z]{26}$/);
    api.field = fieldOf("", "code", 0);
    await api.run("id-generator.uuid7");
    expect(api.field.text).toMatch(/^[0-9a-f-]{36}$/);
    api.field = fieldOf("", "code", 0);
    await api.run("id-generator.nanoid");
    expect(api.field.text).toHaveLength(21);
  });
  test("password and hex ask for a size", async () => {
    const api = await setup({ field: fieldOf("", "code", 0), answers: ["12", "4", null] });
    await api.run("id-generator.password");
    expect(api.field!.text).toHaveLength(12);
    api.field = fieldOf("", "code", 0);
    await api.run("id-generator.hex");
    expect(api.field.text).toMatch(/^[0-9a-f]{8}$/);
    await api.run("id-generator.hex");
    expect(api.field.text).toHaveLength(8);
  });
  test("integers: in range, cancel, bad range", async () => {
    const api = await setup({ field: fieldOf("", "code", 0), answers: ["7-7", null, "oops"] });
    await api.run("id-generator.integer");
    expect(api.field!.text).toBe("7");
    expect(api.settings.get("range", "")).toBe("7-7");
    await api.run("id-generator.integer");
    await api.run("id-generator.integer");
    expect(api.toasts.at(-1)!.kind).toBe("error");
  });
  test("pick a line copies it; none to pick says so", async () => {
    const api = await setup({ field: fieldOf("only") });
    await api.run("id-generator.pick-line");
    expect(api.clipboard).toBe("only");
    expect(api.toasts[0]!.message).toBe("Picked: only (copied)");
    const none = await setup({ field: fieldOf("   ") });
    await none.run("id-generator.pick-line");
    expect(none.toasts[0]!.message).toMatch(/Select some lines/);
  });
  test("dice: a roll, cancel, bad dice", async () => {
    const api = await setup({ answers: ["1d2+10", null, "xyz"] });
    await api.run("id-generator.dice");
    expect(api.toasts[0]!.message).toMatch(/^1d2\+10: [12] \+ 10 = 1[12]$/);
    await api.run("id-generator.dice");
    await api.run("id-generator.dice");
    expect(api.toasts.at(-1)!.kind).toBe("error");
  });
});
