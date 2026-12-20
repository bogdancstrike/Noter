import { describe, expect, test } from "bun:test";
import { activateAll, docWith, fakeApi } from "../fakeapi";
import { code } from "../../shared/document";
import plugin from "./index";
import { SNIPPETS } from "./snippets";

describe("diagram-snippets commands", () => {
  test("every insert adds one block, one undo step each", async () => {
    const api = await activateAll(fakeApi(), plugin);
    const tools = ["toggle-source", "draw-as", "copy-svg", "save-svg"].map((id) => `diagram-snippets.${id}`);
    const ids = [...api.commandsById.keys()].filter((id) => !tools.includes(id));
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

describe("diagram tools", () => {
  test("hide the source, draw as another language, copy and save the SVG", async () => {
    const block = code("graph TD; A-->B", "mermaid");
    block.svg = "<svg><g/></svg>";
    const plain = code("x = 1", "python");
    const { doc } = docWith([block, plain], "Flow");
    const api = await activateAll(fakeApi({ doc, caret: { blockId: block.id }, picks: ["plantuml"] }), plugin);
    expect(api.commandsById.get("diagram-snippets.toggle-source")!.when!()).toBe(true);
    await api.run("diagram-snippets.toggle-source");
    expect(block.hideSource).toBe(true);
    await api.run("diagram-snippets.toggle-source");
    expect(block.hideSource).toBe(false);
    await api.run("diagram-snippets.copy-svg");
    expect(api.clipboard).toBe("<svg><g/></svg>");
    await api.run("diagram-snippets.save-svg");
    expect(api.savedText).toEqual([{ text: "<svg><g/></svg>", extension: ".svg", filename: "Flow diagram" }]);
    await api.run("diagram-snippets.draw-as");
    expect(block.language).toBe("plantuml");
    // Plain code: the diagram tools are hidden, and drawing it as Mermaid makes it one.
    api.caretState.blockId = plain.id;
    expect(api.commandsById.get("diagram-snippets.toggle-source")!.when!()).toBe(false);
    await api.run("diagram-snippets.copy-svg");
    expect(api.toasts.at(-1)!.message).toContain("Mermaid, PlantUML or C4");
    expect(api.edits).toBe(3);
  });
  test("a diagram not drawn yet has no SVG to copy", async () => {
    const block = code("graph TD;", "mermaid");
    const { doc } = docWith([block]);
    const api = await activateAll(fakeApi({ doc, caret: { blockId: block.id } }), plugin);
    await api.run("diagram-snippets.save-svg");
    expect(api.savedText).toEqual([]);
    expect(api.toasts.at(-1)!.message).toContain("not been drawn");
  });
});
