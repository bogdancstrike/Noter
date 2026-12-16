/** Word count: words, characters and reading time of the selection, the page or the whole note. */
import { definePlugin } from "../../mainview/plugins/api";
import { blocksText, describeStats, textStats } from "./count";

export default definePlugin({
  id: "word-count",
  name: "Word count",
  version: "1.0.0",
  description: "Words, characters, lines and reading time of the selection, the page or the note.",

  activate(api) {
    const report = (title: string, text: string) => api.ui.show(title, describeStats(textStats(text)));
    api.registerCommand({
      id: "selection",
      category: "Word count",
      title: "Selection",
      keywords: "count words characters statistics",
      run: () => {
        const text = api.editor.selection();
        if (!text) api.ui.toast("Nothing is selected");
        else report("Word count: selection", text);
      },
    });
    api.registerCommand({
      id: "page",
      category: "Word count",
      title: "This page",
      keywords: "count words characters reading time statistics",
      run: () => report(`Word count: ${api.document.page().title || "this page"}`, blocksText(api.document.page().blocks)),
    });
    api.registerCommand({
      id: "note",
      category: "Word count",
      title: "Whole note",
      keywords: "count words characters reading time statistics document",
      run: () => {
        const doc = api.document.doc();
        report(`Word count: ${doc.title || "this note"}`, doc.pages.map((page) => blocksText(page.blocks)).join("\n\n"));
      },
    });
  },
});
