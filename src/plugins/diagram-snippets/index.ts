/**
 * Diagram snippets (Obsidian's Mermaid Tools, Excalidraw quick insert):
 * a working Mermaid, PlantUML or C4 diagram to start from, inserted as a
 * code block that Noter draws, and quick inserts of Noter's own drawing
 * blocks (a diagram, a sequence diagram, an Excalidraw canvas).
 */
import { canvasBlock, diagramBlock, sequenceBlock, code } from "../../shared/document";
import type { Block, CodeBlock } from "../../shared/types";
import { DIAGRAM_LANGUAGE_LABEL, diagramLanguage } from "../../shared/mdinput";
import { definePlugin, type PluginAPI } from "../../mainview/plugins/api";
import { SNIPPETS, snippetById } from "./snippets";

function insert(api: PluginAPI, block: Block, what: string): void {
  api.document.insertBlocks([block]);
  api.ui.toast(`${what} added below`, "ok");
}

/** The diagram code block at the caret, or null (with a word on the screen). */
function diagramAt(api: PluginAPI, quiet = false): CodeBlock | null {
  const block = api.document.codeBlock();
  if (block && diagramLanguage(block.language)) return block;
  if (!quiet) api.ui.toast("Put the caret in a Mermaid, PlantUML or C4 block first");
  return null;
}

function svgOf(api: PluginAPI): string | null {
  const block = diagramAt(api);
  if (!block) return null;
  if (!block.svg) api.ui.toast("The diagram has not been drawn yet: fix its source, or wait for it to draw");
  return block.svg ?? null;
}

export default definePlugin({
  id: "diagram-snippets",
  name: "Diagram snippets",
  version: "1.1.0",
  apiVersion: 3,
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
    api.registerCommand({
      id: "toggle-source",
      title: "Show or hide the diagram's source",
      keywords: "mermaid plantuml c4 code hide picture only",
      when: () => diagramAt(api, true) !== null,
      run: () => {
        const block = diagramAt(api);
        if (!block) return;
        const hide = !block.hideSource;
        api.document.edit((doc) => {
          for (const page of doc.pages) for (const entry of page.blocks) if (entry.id === block.id && entry.kind === "code") entry.hideSource = hide;
        });
        api.ui.toast(hide ? "Only the diagram shows now" : "The source shows again", "ok");
      },
    });
    api.registerCommand({
      id: "draw-as",
      title: "Draw this code block as a diagram…",
      keywords: "mermaid plantuml c4 structurizr language convert",
      when: () => api.document.codeBlock() !== null,
      run: async () => {
        const block = api.document.codeBlock();
        if (!block) {
          api.ui.toast("Put the caret in a code block first");
          return;
        }
        const language = await api.ui.pick(
          "Draw it as",
          (["mermaid", "plantuml", "structurizr"] as const).map((value) => ({ value, label: DIAGRAM_LANGUAGE_LABEL[value], hint: diagramLanguage(block.language) === value ? "now" : undefined })),
        );
        if (!language) return;
        api.document.edit((doc) => {
          for (const page of doc.pages) for (const entry of page.blocks) if (entry.id === block.id && entry.kind === "code") entry.language = language;
        });
      },
    });
    api.registerCommand({
      id: "copy-svg",
      title: "Copy the diagram as SVG",
      keywords: "mermaid plantuml picture image vector clipboard",
      when: () => diagramAt(api, true) !== null,
      run: async () => {
        const svg = svgOf(api);
        if (!svg) return;
        await api.ui.copy(svg);
        api.ui.toast("SVG copied", "ok");
      },
    });
    api.registerCommand({
      id: "save-svg",
      title: "Save the diagram as an SVG file…",
      keywords: "mermaid plantuml picture image vector export",
      when: () => diagramAt(api, true) !== null,
      run: async () => {
        const svg = svgOf(api);
        if (svg) await api.files.saveText(svg, { extension: ".svg", filename: `${api.document.page().title || "Diagram"} diagram`, title: "Save the diagram" });
      },
    });
  },
});
