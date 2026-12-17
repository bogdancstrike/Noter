/**
 * Unicode: strip accents, normal forms, remove invisible characters,
 * transliterate to ASCII, show code points, and \u escapes. The
 * clean-ups also work over a whole page when no field has the focus.
 * The transforms are in unicode.ts.
 */
import { definePlugin } from "../../mainview/plugins/api";
import { sourceText, transformText } from "../common";
import * as u from "./unicode";

export default definePlugin({
  id: "unicode",
  name: "Unicode",
  version: "1.0.0",
  description: "Strip accents, normalise, remove invisible characters, transliterate to ASCII, show code points, \\u escapes.",

  activate(api) {
    const add = (id: string, title: string, keywords: string, fn: (text: string) => string, page = true) =>
      api.registerCommand({ id, title, keywords: `${keywords} unicode characters`, run: () => void transformText(api, fn, { page }) });

    add("strip-accents", "Strip accents", "diacritics remove marks deaccent latinize", u.stripAccents);
    add("nfc", "Normalize (NFC, composed)", "normalise compose canonical", (text) => u.normalizeForm(text, "NFC"));
    add("nfd", "Normalize (NFD, decomposed)", "normalise decompose canonical", (text) => u.normalizeForm(text, "NFD"));
    add("nfkc", "Normalize (NFKC, compatibility)", "normalise ligatures fullwidth compatibility", (text) => u.normalizeForm(text, "NFKC"));
    add("remove-invisible", "Remove invisible characters", "zero width space joiner bom soft hyphen bidi hidden", u.removeInvisible);
    add("to-ascii", "Transliterate to ASCII", "ascii latin plain umlaut ligature", u.toAscii);
    add("escape", "Escape as \\uXXXX", "encode escape javascript json non-ascii", u.escapeUnicode, false);
    add("unescape", "Unescape \\uXXXX", "decode unescape javascript json", u.unescapeUnicode, false);
    api.registerCommand({
      id: "code-points",
      title: "Show code points",
      keywords: "inspect character info hex utf-8 bytes unicode",
      run: () => {
        const text = sourceText(api);
        if (!text) {
          api.ui.toast("Select some text first");
          return;
        }
        const invisible = u.countInvisible(text);
        api.ui.showHtml(
          invisible ? `Code points (${invisible} invisible)` : "Code points",
          u.codePointsHtml(text),
        );
      },
    });
  },
});
