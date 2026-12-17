/**
 * Natural dates (Obsidian's Natural Language Dates): "tomorrow", "next
 * friday", "in 3 days", "dec 25 at 3pm" become 2026-12-18 and friends.
 * Convert the selected words, turn every "@phrase" in a text into its
 * date, or type the words in a prompt. The parser is parse.ts.
 */
import { definePlugin } from "../../mainview/plugins/api";
import { insertText, transformText } from "../common";
import { convertAtDates, convertPhrase } from "./parse";

export default definePlugin({
  id: "natural-dates",
  name: "Natural dates",
  version: "1.0.0",
  description: "Turn words such as “tomorrow”, “next friday”, “in 3 days” or “@dec-25 at 3pm” into dates.",

  activate(api) {
    const keywords = "nldates natural language date parse today tomorrow weekday relative";
    api.registerCommand({
      id: "convert",
      title: "Convert selection to date",
      keywords: `${keywords} words replace`,
      run: () =>
        void transformText(api, (text) =>
          text.replace(/^(\s*)([\s\S]*?)(\s*)$/, (_all, lead: string, body: string, tail: string) => lead + convertPhrase(body, new Date()) + tail),
        ),
    });
    api.registerCommand({
      id: "insert",
      title: "Insert date from words…",
      keywords: `${keywords} prompt type`,
      run: async () => {
        const words = await api.ui.prompt({
          title: "Insert date",
          label: "When? (today, next friday, in 2 weeks, dec 25 at 3pm)",
          value: api.settings.get("last", "tomorrow"),
        });
        if (words === null || !words.trim()) return;
        let date: string;
        try {
          date = convertPhrase(words, new Date());
        } catch (error) {
          api.ui.toast((error as Error).message, "error");
          return;
        }
        api.settings.set("last", words.trim());
        insertText(api, date);
      },
    });
    api.registerCommand({
      id: "at-dates",
      title: "Convert @dates in text",
      keywords: `${keywords} at mention @today @tomorrow page`,
      run: () => void transformText(api, (text) => convertAtDates(text, new Date()), { page: true }),
    });
  },
});
