/** JSON tools: format, minify, sort keys and validate the selection or the code block; JSON → table. */
import { definePlugin } from "../../mainview/plugins/api";
import { rowsToTable } from "../csv-tools";
import { checkJson, formatJson, jsonToRows, minifyJson, sortJsonKeys } from "./json";

export default definePlugin({
  id: "json-tools",
  name: "JSON tools",
  version: "1.0.0",
  description: "Format, minify, sort keys and validate JSON; turn an array of objects into a table.",

  activate(api) {
    api.registerSettings({
      title: "JSON",
      fields: [{ key: "indent", type: "number", label: "Indentation", hint: "Spaces per level when formatting or sorting keys", default: 2, min: 0, max: 8, step: 1 }],
    });
    const transform = (id: string, title: string, keywords: string, fn: (text: string) => string) =>
      api.registerCommand({
        id,
        category: "JSON",
        title,
        keywords,
        run: () => {
          if (!api.editor.transformSelection(fn)) api.ui.toast("Select JSON, or put the caret in a code block holding JSON");
        },
      });
    transform("format", "Format (pretty-print)", "beautify indent prettify", (text) => formatJson(text, api.settings.get("indent", 2)));
    transform("minify", "Minify", "compact compress one line", minifyJson);
    transform("sort-keys", "Sort keys", "order alphabetical canonical", (text) => sortJsonKeys(text, api.settings.get("indent", 2)));

    api.registerCommand({
      id: "validate",
      category: "JSON",
      title: "Validate",
      keywords: "check lint parse",
      run: () => {
        const text = api.editor.selection() || api.editor.fieldText() || api.document.codeBlock()?.text || "";
        const check = checkJson(text);
        api.ui.toast(check.message, check.ok ? "ok" : "error");
      },
    });

    api.registerCommand({
      id: "to-table",
      category: "JSON",
      title: "Convert array of objects to table",
      keywords: "records grid csv",
      run: () => {
        const selected = api.editor.selection();
        const block = api.document.codeBlock();
        const text = selected || block?.text || "";
        const rows = jsonToRows(text);
        const tableBlock = rowsToTable(rows);
        if (!selected && block) api.document.replaceBlock(block.id, [tableBlock]);
        else api.document.insertBlocks([tableBlock]);
      },
    });
  },
});
