/**
 * Align: lines up `=`, `:`, `,`, `|` or any text across lines, as
 * Sublime's Alignment package does. Works on the selection, else the
 * field, else the code block. The transforms are in align.ts.
 */
import { definePlugin } from "../../mainview/plugins/api";
import { transformText } from "../common";
import { alignAll, alignAssignments, alignOn } from "./align";

export default definePlugin({
  id: "align",
  name: "Align",
  version: "1.0.0",
  description: "Line up =, :, commas, | or any text across the selected lines, like Sublime's Alignment.",

  activate(api) {
    const add = (id: string, title: string, keywords: string, fn: (text: string) => string) =>
      api.registerCommand({ id, title, keywords: `${keywords} alignment columns line up`, run: () => void transformText(api, fn) });
    const ask = (id: string, title: string, keywords: string, fn: (text: string, separator: string) => string) =>
      api.registerCommand({
        id,
        title,
        keywords: `${keywords} alignment columns line up`,
        run: async () => {
          const separator = await api.ui.prompt({ title, label: "Align on", value: api.settings.get("separator", "") });
          if (separator === null) return;
          api.settings.set("separator", separator);
          transformText(api, (text) => fn(text, separator));
        },
      });

    add("equals", "Align on =", "assignment equals operator", alignAssignments);
    add("colon", "Align on :", "colon key value yaml object", (text) => alignOn(text, ":", { attach: true }));
    add("comma", "Align on , (columns)", "comma csv columns", (text) => alignAll(text, ",", { attach: true }));
    add("pipe", "Align on | (columns)", "pipe table markdown columns", (text) => alignAll(text, "|"));
    ask("custom", "Align on…", "custom separator text", (text, separator) => alignOn(text, separator));
    ask("custom-all", "Align all occurrences of…", "custom separator columns every", (text, separator) => alignAll(text, separator));
  },
});
