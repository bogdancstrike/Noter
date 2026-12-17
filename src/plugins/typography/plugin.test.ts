import { describe, expect, test } from "bun:test";
import plugin from "./index";
import { activateAll, docWith, fakeApi, fieldOf } from "../fakeapi";
import { paragraph } from "../../shared/document";

describe("typography commands", () => {
  test("every command runs on a field", async () => {
    const api = await activateAll(fakeApi(), plugin);
    for (const id of api.commandsById.keys()) {
      api.field = fieldOf('"a" -- b...  c', "rich");
      await api.run(id);
    }
    expect(api.commandsById.size).toBe(6);
  });
  test("smart quotes on a selection", async () => {
    const api = await activateAll(fakeApi({ field: fieldOf("it's", "input") }), plugin);
    await api.run("typography.smart-quotes");
    expect(api.field!.text).toBe("it’s");
  });
  test("with no field, the whole page, keeping formatting, in one step", async () => {
    const { doc, page } = docWith([paragraph('<b>"Hi</b>" -- there'), paragraph("plain")]);
    const api = await activateAll(fakeApi({ doc }), plugin);
    await api.run("typography.fix-all");
    expect((page.blocks[0] as { html: string }).html).toBe("<b>“Hi</b>” – there");
    expect(api.edits).toBe(1);
    expect(api.toasts.at(-1)!.message).toMatch(/Changed 1 block/);
    await api.run("typography.fix-all");
    expect(api.edits).toBe(1);
    expect(api.toasts.at(-1)!.message).toMatch(/Nothing/);
  });
});
