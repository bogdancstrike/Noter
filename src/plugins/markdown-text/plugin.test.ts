import { describe, expect, test } from "bun:test";
import plugin from "./index";
import { activateAll, docWith, fakeApi, fieldOf } from "../fakeapi";
import { code } from "../../shared/document";

describe("markdown-text commands", () => {
  test("every command runs over a field", async () => {
    const api = await activateAll(fakeApi(), plugin);
    for (const id of api.commandsById.keys()) {
      api.field = fieldOf("## h\n- b\n- a\n\n|a|b|\n|-|-|\n|1|2|");
      await api.run(id);
      expect(api.toasts.filter((t) => t.kind === "error")).toHaveLength(0);
    }
    expect(api.commandsById.size).toBe(10);
  });
  test("works on the code block the caret was last in, as one step", async () => {
    const block = code("|a|b|\n|-|-|", "markdown");
    const { doc } = docWith([block]);
    const api = await activateAll(fakeApi({ doc, caret: { blockId: block.id } }), plugin);
    await api.run("markdown-text.format-table");
    expect(block.text).toBe("| a   | b   |\n| --- | --- |");
    expect(api.edits).toBe(1);
  });
  test("an error for a list command on no list", async () => {
    const api = await activateAll(fakeApi({ field: fieldOf("plain") }), plugin);
    await api.run("markdown-text.sort-list");
    expect(api.toasts[0]!.kind).toBe("error");
    expect(api.field!.text).toBe("plain");
  });
});
