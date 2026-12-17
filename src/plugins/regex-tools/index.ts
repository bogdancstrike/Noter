/**
 * Regex: a tester (matches, groups and the text with the matches
 * marked), replace with a pattern, extract or count matches, and escape
 * text for use in a pattern. The last pattern is remembered. The
 * functions are in regex.ts.
 */
import { definePlugin, type PluginAPI } from "../../mainview/plugins/api";
import { plural, sourceText, transformText } from "../common";
import { escapeRegex, extractMatches, findMatches, parsePattern, replaceMatches, testerReport } from "./regex";

/** Asks for a pattern (remembering it); null when cancelled or it does not compile. */
async function askPattern(api: PluginAPI, title: string): Promise<RegExp | null> {
  const typed = await api.ui.prompt({
    title,
    label: "Pattern: a bare pattern, or /pattern/flags",
    value: api.settings.get("pattern", ""),
    placeholder: "/(\\w+)@(\\w+)/gi",
  });
  if (typed === null) return null;
  api.settings.set("pattern", typed);
  try {
    return parsePattern(typed);
  } catch (error) {
    api.ui.toast((error as Error).message, "error");
    return null;
  }
}

function needText(api: PluginAPI): string | null {
  const text = sourceText(api);
  if (!text) api.ui.toast("Select some text, or put the caret in a text or code block, first");
  return text || null;
}

export default definePlugin({
  id: "regex-tools",
  name: "Regex",
  version: "1.0.0",
  description: "Test a regular expression on the selection, replace with it, extract or count matches, escape text for a pattern.",

  activate(api) {
    api.registerCommand({
      id: "test",
      title: "Regex tester…",
      keywords: "regular expression match groups try debug find",
      run: async () => {
        const text = needText(api);
        if (text === null) return;
        const pattern = await askPattern(api, "Regex tester");
        if (pattern) api.ui.showHtml("Regex tester", testerReport(text, pattern));
      },
    });
    api.registerCommand({
      id: "replace",
      title: "Replace with regex…",
      keywords: "regular expression substitute sed find replace $1 groups",
      run: async () => {
        const pattern = await askPattern(api, "Replace with regex");
        if (!pattern) return;
        const replacement = await api.ui.prompt({ title: "Replace with regex", label: "Replace with ($1, $<name>, $& for the match)", value: api.settings.get("replacement", "") });
        if (replacement === null) return;
        api.settings.set("replacement", replacement);
        transformText(api, (text) => replaceMatches(text, pattern, replacement));
      },
    });
    api.registerCommand({
      id: "extract",
      title: "Extract matches…",
      keywords: "regular expression grep collect pull out list",
      run: async () => {
        const pattern = await askPattern(api, "Extract matches");
        if (pattern) transformText(api, (text) => extractMatches(text, pattern));
      },
    });
    api.registerCommand({
      id: "count",
      title: "Count matches…",
      keywords: "regular expression how many occurrences",
      run: async () => {
        const text = needText(api);
        if (text === null) return;
        const pattern = await askPattern(api, "Count matches");
        if (!pattern) return;
        const { matches, truncated } = findMatches(text, pattern, 100_000);
        api.ui.toast(truncated ? "More than 100,000 matches" : plural(matches.length, "match", "matches"), "ok");
      },
    });
    api.registerCommand({
      id: "escape",
      title: "Escape for regex",
      keywords: "regular expression literal quote special characters",
      run: () => void transformText(api, escapeRegex),
    });
  },
});
