/**
 * Typography: curly quotes, dashes and ellipses, and tidy spaces
 * (SmartyPants; Obsidian's Smart Typography). Each works on the
 * selection, else the field, else the code block; with no field
 * focused, on the words of every block on the page, keeping bold and
 * links. One undo step. The transforms are in typography.ts.
 */
import { definePlugin } from "../../mainview/plugins/api";
import { transformText } from "../common";
import * as t from "./typography";

const TOOLS: { id: string; title: string; keywords: string; fn: (text: string) => string }[] = [
  { id: "smart-quotes", title: "Straight → smart quotes", keywords: "curly typographic apostrophe smartypants", fn: t.smartQuotes },
  { id: "straight-quotes", title: "Smart → straight quotes", keywords: "dumb plain ascii apostrophe", fn: t.straightQuotes },
  { id: "dashes", title: "Dashes and ellipses", keywords: "em en dash ellipsis hyphen smartypants", fn: t.smartDashes },
  { id: "plain-dashes", title: "Dashes and ellipses → ASCII", keywords: "em en dash ellipsis hyphen plain", fn: t.plainDashes },
  { id: "spaces", title: "Normalize spaces", keywords: "nbsp no-break double spaces whitespace tidy", fn: t.normalizeSpaces },
  { id: "fix-all", title: "Fix all (quotes, dashes, spaces)", keywords: "smart typography tidy clean smartypants", fn: t.fixAll },
];

export default definePlugin({
  id: "typography",
  name: "Typography",
  version: "1.0.0",
  description: "Smart quotes and apostrophes, en/em dashes and ellipses, and tidy spaces, on a selection or a whole page.",

  activate(api) {
    for (const tool of TOOLS) {
      api.registerCommand({
        id: tool.id,
        title: tool.title,
        keywords: `${tool.keywords} page selection`,
        run: () => void transformText(api, tool.fn, { page: true }),
      });
    }
  },
});
