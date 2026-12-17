import { describe, expect, test } from "bun:test";
import plugin from "./index";
import { activateAll, docWith, fakeApi, fieldOf, type FakeOptions } from "../fakeapi";
import { code } from "../../shared/document";

async function setup(options: FakeOptions = {}) {
  return activateAll(fakeApi(options), plugin);
}

describe("numbers plugin", () => {
  test("increment, decrement, increment by", async () => {
    const api = await setup({ field: fieldOf("a 1 b 009") });
    await api.run("numbers.increment");
    expect(api.field!.text).toBe("a 2 b 010");
    await api.run("numbers.decrement");
    expect(api.field!.text).toBe("a 1 b 009");
    const by = await setup({ field: fieldOf("5"), answers: ["-2.5"] });
    await by.run("numbers.increment-by");
    expect(by.field!.text).toBe("2.5");
    expect(by.settings.get("step", 0)).toBe(-2.5);
  });

  test("increment by: cancel and bad input", async () => {
    const api = await setup({ field: fieldOf("5"), answers: [null, "abc", ""] });
    await api.run("numbers.increment-by");
    await api.run("numbers.increment-by");
    await api.run("numbers.increment-by");
    expect(api.field!.text).toBe("5");
    expect(api.toasts.filter((toast) => toast.kind === "error")).toHaveLength(2);
  });

  test("sequence over several cursors", async () => {
    const field = { kind: "code" as const, text: "a\nb\nc", from: 0, to: 0, more: [{ from: 2, to: 2 }, { from: 4, to: 4 }] };
    const api = await setup({ field, answers: ["10, 5"] });
    await api.run("numbers.sequence");
    expect(api.field!.text).toBe("10a\n15b\n20c");
    expect(api.settings.get("sequence", "")).toBe("10, 5");
  });

  test("sequence numbers the lines of one selection", async () => {
    const api = await setup({ field: fieldOf("x\ny"), answers: ["1"] });
    await api.run("numbers.sequence");
    expect(api.field!.text).toBe("1. x\n2. y");
  });

  test("sequence: a code block without focus, cancel, bad spec", async () => {
    const block = code("a\nb");
    const { doc } = docWith([block]);
    const api = await setup({ doc, caret: { blockId: block.id }, answers: ["1", null, "x"] });
    await api.run("numbers.sequence");
    expect(block.text).toBe("1. a\n2. b");
    await api.run("numbers.sequence");
    await api.run("numbers.sequence");
    expect(api.toasts.at(-1)!.kind).toBe("error");
  });

  test("stats copies the sum, and says so when there are no numbers", async () => {
    const api = await setup({ field: fieldOf("1 2 3.5") });
    await api.run("numbers.stats");
    expect(api.clipboard).toBe("6.5");
    expect(api.shown[0]!.content).toContain("Average");
    const none = await setup({ field: fieldOf("words") });
    await none.run("numbers.stats");
    expect(none.toasts[0]!.message).toMatch(/No numbers/);
  });

  test("thousands and rounding", async () => {
    const api = await setup({ field: fieldOf("1234567.891"), answers: ["1", null] });
    await api.run("numbers.thousands");
    expect(api.field!.text).toBe("1,234,567.891");
    await api.run("numbers.round");
    expect(api.field!.text).toBe("1,234,567.9");
    await api.run("numbers.round");
    await api.run("numbers.no-thousands");
    expect(api.field!.text).toBe("1234567.9");
  });

  test("nothing to work on", async () => {
    const api = await setup();
    await api.run("numbers.increment");
    expect(api.toasts[0]!.message).toMatch(/Select some text/);
  });
});
