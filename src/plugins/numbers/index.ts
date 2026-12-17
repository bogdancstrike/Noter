/**
 * Numbers (Sublime's Increment Selection and Text Pastry, in palette
 * form): step every number in the selection, insert a sequence over
 * several cursors or number lines, add up the numbers, and format them.
 * The transforms are in numbers.ts.
 */
import { definePlugin } from "../../mainview/plugins/api";
import { askNumber, sourceText, transformText } from "../common";
import {
  addThousands,
  describeStats,
  numberLines,
  numberStats,
  parseSequenceSpec,
  removeThousands,
  roundNumbers,
  sequenceValue,
  shiftNumbers,
} from "./numbers";

export default definePlugin({
  id: "numbers",
  name: "Numbers",
  version: "1.0.0",
  description: "Increment and decrement numbers, insert a sequence over several cursors, sum and average, thousands separators, rounding.",

  activate(api) {
    const command = (id: string, title: string, keywords: string, run: () => void | Promise<void>) =>
      api.registerCommand({ id, title, keywords: `${keywords} number numeric`, run });

    command("increment", "Increment numbers (+1)", "increase add plus one bump", () => void transformText(api, (text) => shiftNumbers(text, 1)));
    command("decrement", "Decrement numbers (−1)", "decrease subtract minus one", () => void transformText(api, (text) => shiftNumbers(text, -1)));
    command("increment-by", "Increment by…", "add step amount", async () => {
      const answer = await api.ui.prompt({
        title: "Increment numbers",
        label: "Add (a negative number subtracts)",
        value: String(api.settings.get("step", 10)),
      });
      if (answer === null) return;
      const delta = Number(answer.trim());
      if (!answer.trim() || !Number.isFinite(delta)) {
        api.ui.toast(`“${answer}” is not a number`, "error");
        return;
      }
      api.settings.set("step", delta);
      transformText(api, (text) => shiftNumbers(text, delta));
    });
    command("sequence", "Insert sequence…", "multiple cursors counter enumerate 1 2 3 text pastry number lines", async () => {
      const answer = await api.ui.prompt({
        title: "Insert sequence",
        label: "Start, and optionally a step (“1”, “10, 5”, “01”)",
        value: api.settings.get("sequence", "1"),
      });
      if (answer === null) return;
      let spec;
      try {
        spec = parseSequenceSpec(answer);
      } catch (error) {
        api.ui.toast((error as Error).message, "error");
        return;
      }
      api.settings.set("sequence", answer.trim());
      const done = api.editor.transformSelections((text, index, count) =>
        count === 1 && text.includes("\n") ? numberLines(text, spec) : sequenceValue(spec, index),
      );
      if (!done) transformText(api, (text) => numberLines(text, spec));
    });
    command("stats", "Sum, average, min and max", "total statistics add up count mean median", async () => {
      const stats = numberStats(sourceText(api));
      if (!stats) {
        api.ui.toast("No numbers in the selection");
        return;
      }
      await api.ui.copy(String(stats.sum));
      api.ui.show("Numbers (the sum is copied)", describeStats(stats));
    });
    command("thousands", "Add thousands separators", "format group comma digits", () => void transformText(api, addThousands));
    command("no-thousands", "Remove thousands separators", "ungroup comma digits plain", () => void transformText(api, removeThousands));
    command("round", "Round to decimals…", "decimal places precision fixed", async () => {
      const places = await askNumber(api, { title: "Round numbers", label: "Decimal places", key: "places", fallback: 2, min: 0, max: 10 });
      if (places !== null) transformText(api, (text) => roundNumbers(text, places));
    });
  },
});
