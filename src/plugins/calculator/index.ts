/**
 * Calculator: work out the maths in the selection, safely (calc.ts has
 * its own parser; nothing is run as code). Evaluate the selection in
 * place, append " = result", work out every line of a block as a
 * scratchpad (Numi, Obsidian's Numerals), or ask for an expression.
 */
import { definePlugin } from "../../mainview/plugins/api";
import { transformText } from "../common";
import { appendResult, evaluate, evaluateLines, evaluateText, formatResult } from "./calc";

export default definePlugin({
  id: "calculator",
  name: "Calculator",
  version: "1.0.0",
  description: "Evaluate maths in the selection or line by line (variables, sum), safely: no code is run.",

  activate(api) {
    const keywords = "math maths calculate compute expression arithmetic evaluate";
    api.registerCommand({
      id: "evaluate",
      title: "Evaluate selection",
      keywords: `${keywords} replace result`,
      run: () => void transformText(api, (text) => text.replace(/^(\s*)([\s\S]*?)(\s*)$/, (_all, lead: string, body: string, tail: string) => lead + evaluateText(body) + tail)),
    });
    api.registerCommand({
      id: "append",
      title: "Append result (= …)",
      keywords: `${keywords} equals show`,
      run: () => void transformText(api, appendResult),
    });
    api.registerCommand({
      id: "lines",
      title: "Evaluate each line",
      keywords: `${keywords} scratchpad numi numerals variables sum total lines`,
      run: () => void transformText(api, evaluateLines),
    });
    api.registerCommand({
      id: "prompt",
      title: "Calculate…",
      keywords: `${keywords} quick`,
      run: async () => {
        const expression = await api.ui.prompt({
          title: "Calculate",
          label: "Expression (e.g. sqrt(2) * 10^3, 15% * 80, max(3, 7))",
          value: api.settings.get("last", ""),
        });
        if (expression === null || !expression.trim()) return;
        api.settings.set("last", expression);
        let result: string;
        try {
          result = formatResult(evaluate(expression));
        } catch (error) {
          api.ui.toast((error as Error).message, "error");
          return;
        }
        const copied = await api.ui.copy(result);
        api.ui.toast(`${expression.trim()} = ${result}${copied ? " (copied)" : ""}`, "ok");
      },
    });
  },
});
