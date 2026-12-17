import { describe, expect, test } from "bun:test";
import plugin from "./index";
import { activateAll, fakeApi, fieldOf } from "../fakeapi";

describe("regex-tools plugin", () => {
  test("tester shows a report and remembers the pattern", async () => {
    const api = await activateAll(fakeApi({ field: fieldOf("a1 b2"), answers: ["/\\d/g"] }), plugin);
    await api.run("regex-tools.test");
    expect(api.shown[0]!.content).toContain("2 matches");
    expect(api.settings.get("pattern", "")).toBe("/\\d/g");
    await api.run("regex-tools.test");
    expect(api.prompts[1]!.value).toBe("/\\d/g");
  });
  test("tester: no text, cancelled, invalid", async () => {
    const api = await activateAll(fakeApi({ answers: [null, "(bad"] }), plugin);
    await api.run("regex-tools.test");
    expect(api.toasts[0]!.message).toMatch(/Select some text/);
    api.field = fieldOf("x");
    await api.run("regex-tools.test");
    await api.run("regex-tools.test");
    expect(api.toasts.at(-1)!.kind).toBe("error");
    expect(api.shown).toHaveLength(0);
  });
  test("replace, cancelled replacement, extract, count, escape", async () => {
    const api = await activateAll(fakeApi({ field: fieldOf("a1 b2"), answers: ["(\\w)(\\d)", "$2$1", "x", null, "\\d", "\\d"] }), plugin);
    await api.run("regex-tools.replace");
    expect(api.field!.text).toBe("1a 2b");
    await api.run("regex-tools.replace");
    expect(api.field!.text).toBe("1a 2b");
    api.field = fieldOf("a1 b2");
    await api.run("regex-tools.extract");
    expect(api.field.text).toBe("1\n2");
    await api.run("regex-tools.count");
    expect(api.toasts.at(-1)!.message).toBe("2 matches");
    api.field = fieldOf("a.b");
    await api.run("regex-tools.escape");
    expect(api.field.text).toBe("a\\.b");
  });
  test("cancelled patterns and counting nothing", async () => {
    const api = await activateAll(fakeApi({ field: fieldOf("aaa"), answers: [null, null, null] }), plugin);
    await api.run("regex-tools.replace");
    await api.run("regex-tools.extract");
    await api.run("regex-tools.count");
    expect(api.field!.text).toBe("aaa");
    const empty = await activateAll(fakeApi(), plugin);
    await empty.run("regex-tools.count");
    expect(empty.toasts[0]!.message).toMatch(/Select some text/);
  });
  test("count says when there are too many", async () => {
    const api = await activateAll(fakeApi({ field: fieldOf("a".repeat(100_001)), answers: ["a"] }), plugin);
    await api.run("regex-tools.count");
    expect(api.toasts[0]!.message).toBe("More than 100,000 matches");
  });
});
