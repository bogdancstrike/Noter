/**
 * Lines: the line commands Sublime Text and its packages have beyond
 * sorting and case (text-tools): shuffle, join, split, sort by length or
 * number, filter, number, prefix. Each works on the selection, else the
 * whole field, else the code block the caret was last in, as one undo
 * step. The transforms are in lines.ts.
 */
import { definePlugin } from "../../mainview/plugins/api";
import { transformText } from "../common";
import * as l from "./lines";

export default definePlugin({
  id: "line-tools",
  name: "Lines",
  version: "1.0.0",
  description: "Shuffle, join, split, filter, number and sort lines by length or by number.",

  activate(api) {
    const add = (id: string, title: string, keywords: string, fn: (text: string) => string) =>
      api.registerCommand({ id, title, keywords: `${keywords} lines selection`, run: () => void transformText(api, fn) });

    /** A command that asks for something first; cancelling changes nothing. */
    const ask = (id: string, title: string, keywords: string, label: string, key: string, fn: (text: string, answer: string) => string) =>
      api.registerCommand({
        id,
        title,
        keywords: `${keywords} lines selection`,
        run: async () => {
          const answer = await api.ui.prompt({ title, label, value: api.settings.get(key, "") });
          if (answer === null) return;
          api.settings.set(key, answer);
          transformText(api, (text) => fn(text, answer));
        },
      });

    add("shuffle", "Shuffle lines", "random permute order", (text) => l.shuffleLines(text));
    add("join", "Join lines", "merge one line unwrap", (text) => l.joinLines(text));
    ask("join-with", "Join lines with…", "merge separator delimiter comma", "Separator", "joinSeparator", (text, sep) => l.joinLines(text, sep));
    ask("split", "Split on…", "explode separator delimiter break", "Separator", "splitSeparator", (text, sep) => l.splitOn(text, sep));
    add("sort-length", "Sort by length", "shortest longest order", (text) => l.sortByLength(text));
    add("sort-length-desc", "Sort by length (longest first)", "order descending", (text) => l.sortByLength(text, true));
    add("sort-number", "Sort numerically", "numeric number order values", (text) => l.sortNumerically(text));
    add("sort-number-desc", "Sort numerically (largest first)", "numeric number order descending", (text) => l.sortNumerically(text, true));
    add("unique-ignore-case", "Unique lines (ignore case)", "dedupe duplicates distinct case insensitive", l.uniqueIgnoreCase);
    add("adjacent-duplicates", "Remove adjacent duplicates", "uniq repeated consecutive dedupe", l.removeAdjacentDuplicates);
    add("trim-trailing", "Trim trailing whitespace", "strip spaces end", l.trimTrailing);
    add("collapse-blank", "Collapse blank lines", "empty squeeze multiple", l.collapseBlankLines);
    add("number", "Number lines", "enumerate count ordered prefix", (text) => l.numberLines(text));
    add("remove-numbers", "Remove line numbers and bullets", "strip markers list unnumber", l.removeLineNumbers);
    ask("prefix", "Add prefix…", "prepend start each line", "Text to put before each line", "prefix", (text, prefix) => l.wrapLines(text, prefix));
    ask("suffix", "Add suffix…", "append end each line", "Text to put after each line", "suffix", (text, suffix) => l.wrapLines(text, "", suffix));
    ask("keep-matching", "Keep lines matching…", "filter grep include regex", "Text or /regular expression/", "filter", (text, p) => l.filterLines(text, p, true));
    ask("remove-matching", "Remove lines matching…", "filter grep exclude delete regex", "Text or /regular expression/", "filter", (text, p) =>
      l.filterLines(text, p, false),
    );
    add("duplicate", "Duplicate lines", "copy repeat twice", l.duplicateLines);
  },
});
