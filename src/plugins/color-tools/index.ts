/**
 * Colours (Sublime's ColorHelper, in palette form): convert the colours
 * in the selection between hex, rgb() and hsl(), lighten, darken or
 * invert them, mix two, check their WCAG contrast, or insert a random
 * one. The colour maths is color.ts.
 */
import { definePlugin } from "../../mainview/plugins/api";
import { insertText, sourceText, transformText } from "../common";
import {
  adjustLightness,
  contrastHtml,
  contrastRows,
  convertColors,
  cycleColors,
  findColors,
  formatColor,
  invertColors,
  mixColors,
  randomColor,
  swatchHtml,
} from "./color";

export default definePlugin({
  id: "color-tools",
  name: "Colors",
  version: "1.0.0",
  description: "Convert colours between hex, rgb() and hsl(); lighten, darken, invert, mix; WCAG contrast; a random colour.",

  activate(api) {
    const keywords = "colour color css hex rgb hsl";
    const transform = (id: string, title: string, words: string, fn: (text: string) => string) =>
      api.registerCommand({ id, title, keywords: `${keywords} ${words}`, run: () => void transformText(api, fn) });

    transform("to-hex", "Convert to hex", "convert #", (text) => convertColors(text, "hex"));
    transform("to-rgb", "Convert to rgb()", "convert rgba", (text) => convertColors(text, "rgb"));
    transform("to-hsl", "Convert to hsl()", "convert hsla", (text) => convertColors(text, "hsl"));
    transform("cycle", "Cycle format (hex → rgb → hsl)", "convert toggle next", cycleColors);
    transform("lighten", "Lighten 10%", "lighter brighter tint", (text) => adjustLightness(text, 10));
    transform("darken", "Darken 10%", "darker shade", (text) => adjustLightness(text, -10));
    transform("invert", "Invert", "negative opposite complement", invertColors);

    api.registerCommand({
      id: "contrast",
      title: "Show contrast (WCAG)",
      keywords: `${keywords} accessibility a11y ratio aa aaa readable`,
      run: () => {
        const colors = findColors(sourceText(api));
        if (!colors.length) {
          api.ui.toast("Select a colour, or two colours to compare");
          return;
        }
        api.ui.showHtml("Contrast", contrastHtml(contrastRows(colors)));
      },
    });
    api.registerCommand({
      id: "mix",
      title: "Mix two colours",
      keywords: `${keywords} blend average between`,
      run: async () => {
        const colors = findColors(sourceText(api));
        if (colors.length < 2) {
          api.ui.toast("Select two colours to mix");
          return;
        }
        const mixed = mixColors(colors[0]!, colors[1]!);
        await api.ui.copy(formatColor(mixed, "hex"));
        api.ui.showHtml("Mixed (copied)", `${swatchHtml(colors[0]!)} + ${swatchHtml(colors[1]!)} = ${swatchHtml(mixed)}`);
      },
    });
    api.registerCommand({
      id: "random",
      title: "Insert random colour",
      keywords: `${keywords} generate random`,
      run: () => insertText(api, randomColor()),
    });
  },
});
