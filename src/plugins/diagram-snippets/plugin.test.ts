import { describe, expect, test } from "bun:test";
import { activateAll, fakeApi } from "../fakeapi";
import plugin from "./index";
import { SNIPPETS } from "./snippets";

describe("diagram-snippets commands", () => {
  test("every insert adds one block, one undo step each", async () => {
    const api = await activateAll(fakeApi(), plugin);
    const ids = [...api.commandsById.keys()];
    for (const id of ids) await api.run(id);
    const blocks = api.document.page().blocks.slice(1);
    expect(blocks).toHaveLength(ids.length);
    expect(api.edits).toBe(ids.length);
    expect(blocks.filter((block) => block.kind === "code")).toHaveLength(SNIPPETS.length + 1);
    expect(blocks.map((block) => block.kind)).toContain("canvas");
    expect(blocks.map((block) => block.kind)).toContain("diagram");
    expect(blocks.map((block) => block.kind)).toContain("sequence");
  });
  test("the picker can be cancelled", async () => {
    const api = await activateAll(fakeApi({ picks: [null, "missing"] }), plugin);
    await api.run("diagram-snippets.pick");
    await api.run("diagram-snippets.pick");
    expect(api.edits).toBe(0);
  });
});
