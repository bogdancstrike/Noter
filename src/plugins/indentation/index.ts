/**
 * Indentation: tabs ↔ spaces, reindent 2 ↔ 4, remove the common
 * indentation, indent and outdent (Sublime's Convert Indentation).
 * The tab width is asked once and remembered. The transforms are in
 * indent.ts.
 */
import { definePlugin } from "../../mainview/plugins/api";
import { askNumber, transformText } from "../common";
import * as i from "./indent";

export default definePlugin({
  id: "indentation",
  name: "Indentation",
  version: "1.0.0",
  description: "Tabs to spaces and back, reindent 2↔4, remove common indentation, indent and outdent lines.",

  activate(api) {
    const width = () => askNumber(api, { title: "Tab width", label: "Spaces per tab", key: "tabWidth", fallback: 4, min: 1, max: 16 });
    const add = (id: string, title: string, keywords: string, fn: (text: string) => string) =>
      api.registerCommand({ id, title, keywords: `${keywords} indentation whitespace`, run: () => void transformText(api, fn) });
    const withWidth = (id: string, title: string, keywords: string, fn: (text: string, width: number) => string) =>
      api.registerCommand({
        id,
        title,
        keywords: `${keywords} indentation whitespace`,
        run: async () => {
          const size = await width();
          if (size !== null) transformText(api, (text) => fn(text, size));
        },
      });

    withWidth("tabs-to-spaces", "Tabs → spaces…", "convert expand untabify", i.tabsToSpaces);
    withWidth("spaces-to-tabs", "Spaces → tabs…", "convert tabify", i.spacesToTabs);
    add("reindent-2-4", "Reindent 2 → 4 spaces", "indent size width", (text) => i.reindent(text, 2, 4));
    add("reindent-4-2", "Reindent 4 → 2 spaces", "indent size width", (text) => i.reindent(text, 4, 2));
    add("dedent", "Remove common indentation", "dedent unindent strip leading", i.dedent);
    add("indent", "Indent lines", "shift right tab", (text) => i.indentLines(text));
    add("outdent", "Outdent lines", "shift left unindent dedent", (text) => i.outdentLines(text));
  },
});
