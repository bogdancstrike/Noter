/**
 * Diagram snippets (Obsidian's Mermaid Tools, Excalidraw quick insert):
 * a working Mermaid, PlantUML or C4 diagram to start from, inserted as a
 * code block that Noter draws, and quick inserts of Noter's own drawing
 * blocks (a diagram, a sequence diagram, an Excalidraw canvas).
 */
import { canvasBlock, diagramBlock, sequenceBlock, code } from "../../shared/document";
import type { Block } from "../../shared/types";
import { definePlugin, type PluginAPI } from "../../mainview/plugins/api";
import { SNIPPETS, snippetById } from "./snippets";

function insert(api: PluginAPI, block: Block, what: string): void {
  api.document.insertBlocks([block]);
  api.ui.toast(`${what} added below`, "ok");
}

export default definePlugin({
  id: "diagram-snippets",
  name: "Diagram snippets",
  version: "1.0.0",
  description: "Insert a starting Mermaid, PlantUML or C4 diagram, or a new diagram, sequence or Excalidraw block.",

  activate(api) {
    api.registerCommand({
      id: "pick",
      title: "Insert diagram snippet…",
      keywords: "mermaid plantuml c4 chart template",
      icon: "lucide:shapes",
      run: async () => {
        const id = await api.ui.pick(
          "Insert diagram snippet",
          SNIPPETS.map((snippet) => ({ value: snippet.id, label: snippet.title, hint: snippet.language })),
        );
        const snippet = id ? snippetById(id) : undefined;
        if (snippet) insert(api, code(snippet.text, snippet.language), snippet.title);
      },
    });
    for (const snippet of SNIPPETS) {
      api.registerCommand({
        id: snippet.id,
        title: `Insert ${snippet.title}`,
        keywords: `${snippet.keywords} ${snippet.language} diagram`,
        run: () => insert(api, code(snippet.text, snippet.language), snippet.title),
      });
    }
    api.registerCommand({
      id: "excalidraw",
      title: "Insert Excalidraw canvas",
      keywords: "excalidraw sketch whiteboard drawing hand drawn",
      run: () => insert(api, canvasBlock(), "An Excalidraw canvas"),
    });
    api.registerCommand({
      id: "noter-diagram",
      title: "Insert Noter diagram",
      keywords: "network architecture boxes arrows nodes studio",
      run: () => insert(api, diagramBlock(), "A diagram"),
    });
    api.registerCommand({
      id: "noter-sequence",
      title: "Insert Noter sequence diagram",
      keywords: "sequence lifelines messages uml",
      run: () => insert(api, sequenceBlock(), "A sequence diagram"),
    });
  },
});
