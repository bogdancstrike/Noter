import { describe, expect, test } from "bun:test";
import plugin from "./index";
import { activateAll, docWith, fakeApi, fieldOf } from "../fakeapi";
import { paragraph } from "../../shared/document";

describe("unicode commands", () => {
  test("every command runs", async () => {
    const api = await activateAll(fakeApi(), plugin);
    for (const id of api.commandsById.keys()) {
      api.field = fieldOf("café\u200b", "rich");
      await api.run(id);
    }
    expect(api.commandsById.size).toBe(9);
  });
  test("strip accents over the page when nothing is focused", async () => {
    const { doc, page } = docWith([paragraph("<i>café</i>")]);
    const api = await activateAll(fakeApi({ doc }), plugin);
    await api.run("unicode.strip-accents");
    expect((page.blocks[0] as { html: string }).html).toBe("<i>cafe</i>");
  });
  test("escape has no page fallback", async () => {
    const api = await activateAll(fakeApi(), plugin);
    await api.run("unicode.escape");
    expect(api.toasts[0]!.message).toMatch(/Select/);
  });
  test("code points dialog, and a hint with nothing to show", async () => {
    const api = await activateAll(fakeApi({ field: fieldOf("a\u200b") }), plugin);
    await api.run("unicode.code-points");
    expect(api.shown[0]!.title).toBe("Code points (1 invisible)");
    api.field = fieldOf("a");
    await api.run("unicode.code-points");
    expect(api.shown[1]!.title).toBe("Code points");
    api.field = null;
    await api.run("unicode.code-points");
    expect(api.toasts.at(-1)!.message).toMatch(/Select/);
  });
});
