import { describe, expect, test } from "bun:test";
import plugin from "./index";
import { activateAll, fakeApi, fieldOf } from "../fakeapi";

async function run(command: string, text: string, answers: (string | null)[] = []) {
  const api = await activateAll(fakeApi({ field: fieldOf(text), answers }), plugin);
  await api.run(`line-tools.${command}`);
  return api;
}

describe("line-tools commands", () => {
  test("every command runs over the selection", async () => {
    const api = await activateAll(fakeApi({ field: fieldOf("b\na") }), plugin);
    for (const id of api.commandsById.keys()) {
      api.field = fieldOf("b 2\n\n\na 1\na 1\n");
      await api.run(id);
      expect(typeof api.field.text).toBe("string");
    }
    expect(api.commandsById.size).toBe(19);
  });
  test("prompted commands use the answer and remember it", async () => {
    const api = await run("join-with", "a\nb", [" | "]);
    expect(api.field!.text).toBe("a | b");
    expect(api.settings.get("joinSeparator", "")).toBe(" | ");
    expect((await run("split", "a;b", [";"])).field!.text).toBe("a\nb");
    expect((await run("prefix", "a\nb", ["- "])).field!.text).toBe("- a\n- b");
    expect((await run("suffix", "a\nb", [";"])).field!.text).toBe("a;\nb;");
    expect((await run("keep-matching", "x1\ny\nx2", ["x"])).field!.text).toBe("x1\nx2");
    expect((await run("remove-matching", "x1\ny\nx2", ["x"])).field!.text).toBe("y");
  });
  test("cancelling a prompt changes nothing", async () => {
    const api = await run("join-with", "a\nb", [null]);
    expect(api.field!.text).toBe("a\nb");
  });
  test("a bad pattern shows an error and keeps the text", async () => {
    const api = await run("keep-matching", "a", ["/(/"]);
    expect(api.field!.text).toBe("a");
    expect(api.toasts.at(-1)!.kind).toBe("error");
  });
  test("with no field and no code block, a hint", async () => {
    const api = await activateAll(fakeApi(), plugin);
    await api.run("line-tools.shuffle");
    expect(api.toasts).toHaveLength(1);
  });
  test("join and number", async () => {
    expect((await run("join", "a\nb\n")).field!.text).toBe("a b\n");
    expect((await run("number", "a\nb")).field!.text).toBe("1. a\n2. b");
  });
});
