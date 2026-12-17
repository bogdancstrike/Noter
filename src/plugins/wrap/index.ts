/**
 * Wrap: hard-wraps paragraphs at a column (Sublime's Wrap Paragraph at
 * Ruler), keeping list markers, "> " quote marks and indentation, or
 * joins hard-wrapped lines back into paragraphs. The transforms are in
 * wrap.ts.
 */
import { definePlugin } from "../../mainview/plugins/api";
import { askNumber, transformText } from "../common";
import { unwrapText, wrapText } from "./wrap";

export default definePlugin({
  id: "wrap",
  name: "Wrap",
  version: "1.0.0",
  description: "Hard-wrap paragraphs at 72, 80, 100 or any column, or unwrap them, keeping lists and quotes.",

  activate(api) {
    for (const width of [72, 80, 100]) {
      api.registerCommand({
        id: `wrap-${width}`,
        title: `Wrap at ${width} columns`,
        keywords: "hard wrap paragraph ruler reflow fill gq column width",
        run: () => void transformText(api, (text) => wrapText(text, width)),
      });
    }
    api.registerCommand({
      id: "wrap-at",
      title: "Wrap at…",
      keywords: "hard wrap paragraph ruler reflow fill column width custom",
      run: async () => {
        const width = await askNumber(api, { title: "Wrap at", label: "Columns", key: "width", fallback: 80, min: 10, max: 1000 });
        if (width !== null) transformText(api, (text) => wrapText(text, width));
      },
    });
    api.registerCommand({
      id: "unwrap",
      title: "Unwrap paragraphs",
      keywords: "join lines reflow unfill soft wrap",
      run: () => void transformText(api, unwrapText),
    });
  },
});
