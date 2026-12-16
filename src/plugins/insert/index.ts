/** Insert: today's date, the time, a timestamp, a UUID or lorem ipsum at the caret. */
import { paragraph } from "../../shared/document";
import { escapeHtml } from "../../shared/richtext";
import { definePlugin, type PluginAPI } from "../../mainview/plugins/api";
import { clockTime, isoDay, isoTimestamp, longDay, loremIpsum, uuid } from "./generate";

/** At the caret, or as a new paragraph after the current block when no field has the focus. */
function put(api: PluginAPI, text: string): void {
  if (api.editor.insertText(text)) return;
  api.document.insertBlocks(text.split(/\n{2,}/).map((part) => paragraph(escapeHtml(part))));
}

export default definePlugin({
  id: "insert",
  name: "Insert",
  version: "1.0.0",
  description: "Insert the date, the time, an ISO timestamp, a UUID or lorem ipsum.",

  activate(api) {
    const add = (id: string, title: string, keywords: string, make: () => string | Promise<string | null> | null) =>
      api.registerCommand({
        id,
        category: "Insert",
        title,
        keywords,
        run: async () => {
          const text = await make();
          if (text !== null) put(api, text);
        },
      });
    add("date", "Date (2026-12-16)", "today iso day", () => isoDay(new Date()));
    add("long-date", "Date, written out", "today long weekday", () => longDay(new Date()));
    add("time", "Time (14:05)", "now clock", () => clockTime(new Date()));
    add("timestamp", "ISO timestamp", "now datetime iso8601 rfc3339", () => isoTimestamp(new Date()));
    add("unix", "Unix timestamp", "epoch seconds now", () => String(Math.floor(Date.now() / 1000)));
    add("uuid", "UUID", "guid id random v4", () => uuid());
    add("lorem", "Lorem ipsum (1 paragraph)", "filler placeholder dummy text", () => loremIpsum(1));
    add("lorem-n", "Lorem ipsum…", "filler placeholder dummy text paragraphs", async () => {
      const count = await api.ui.prompt({ title: "Lorem ipsum", label: "Paragraphs", value: String(api.settings.get("loremCount", 3)) });
      if (count === null) return null;
      const n = Math.max(1, Math.min(50, Number.parseInt(count, 10) || 1));
      api.settings.set("loremCount", n);
      return loremIpsum(n, Date.now() & 0xffff);
    });
  },
});
