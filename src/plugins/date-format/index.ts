/**
 * Date format (Templater's tp.date, Obsidian's date formats): insert
 * the date in a moment-style format such as "dddd, MMMM Do YYYY", the
 * ISO week, the start or end of the week, or rewrite the ISO dates in
 * a text in another format. Your own formats are remembered. The
 * formatter is format.ts.
 */
import { definePlugin, type PluginAPI } from "../../mainview/plugins/api";
import { insertText, transformText } from "../common";
import { BUILTIN_FORMATS, endOfWeek, formatDate, reformatIsoDates, startOfWeek } from "./format";

const CUSTOM = "\u0000custom";

function savedFormats(api: PluginAPI): string[] {
  return api.settings.get<string[]>("formats", []);
}

function defaultFormat(api: PluginAPI): string {
  return api.settings.get("default", "YYYY-MM-DD");
}

/** Picks a format (or asks for a new one, which is remembered). Null when cancelled. */
async function chooseFormat(api: PluginAPI, title: string): Promise<string | null> {
  const now = new Date();
  const formats = [...new Set([defaultFormat(api), ...savedFormats(api), ...BUILTIN_FORMATS])];
  const picked = await api.ui.pick(title, [
    ...formats.map((format) => ({ value: format, label: formatDate(now, format), hint: format })),
    { value: CUSTOM, label: "Custom format…", hint: "YYYY MM DD dddd Do HH mm A W Q [text]" },
  ]);
  if (picked !== CUSTOM) return picked;
  const custom = await api.ui.prompt({
    title: "Custom date format",
    label: "Tokens: YYYY MM MMM MMMM DD Do ddd dddd HH hh mm ss A W Q; [text] is kept as it is",
    value: "dddd, MMMM Do YYYY",
  });
  if (custom === null || !custom.trim()) return null;
  const format = custom.trim();
  api.settings.set("formats", [format, ...savedFormats(api).filter((entry) => entry !== format)].slice(0, 10));
  return format;
}

export default definePlugin({
  id: "date-format",
  name: "Date format",
  version: "1.0.0",
  description: "Insert dates in moment-style formats (Templater), the ISO week, the start or end of the week; reformat ISO dates.",

  activate(api) {
    const keywords = "templater moment format today time insert";
    api.registerCommand({
      id: "insert",
      title: "Insert date (default format)",
      keywords: `${keywords} now`,
      run: () => insertText(api, formatDate(new Date(), defaultFormat(api))),
    });
    api.registerCommand({
      id: "insert-format",
      title: "Insert date in format…",
      keywords: `${keywords} custom pattern choose`,
      run: async () => {
        const format = await chooseFormat(api, "Insert the date as");
        if (format !== null) insertText(api, formatDate(new Date(), format));
      },
    });
    api.registerCommand({
      id: "week",
      title: "Insert ISO week (2026-W51)",
      keywords: `${keywords} week number`,
      run: () => insertText(api, formatDate(new Date(), "GGGG-[W]WW")),
    });
    api.registerCommand({
      id: "week-start",
      title: "Insert start of week (Monday)",
      keywords: `${keywords} monday week begin`,
      run: () => insertText(api, formatDate(startOfWeek(new Date()), defaultFormat(api))),
    });
    api.registerCommand({
      id: "week-end",
      title: "Insert end of week (Sunday)",
      keywords: `${keywords} sunday week finish`,
      run: () => insertText(api, formatDate(endOfWeek(new Date()), defaultFormat(api))),
    });
    api.registerCommand({
      id: "reformat",
      title: "Reformat ISO dates in selection…",
      keywords: `${keywords} convert rewrite yyyy-mm-dd page`,
      run: async () => {
        const format = await chooseFormat(api, "Rewrite ISO dates as");
        if (format !== null) transformText(api, (text) => reformatIsoDates(text, format), { page: true });
      },
    });
    api.registerCommand({
      id: "default",
      title: "Set default format…",
      keywords: `${keywords} preference setting`,
      run: async () => {
        const format = await chooseFormat(api, "Default date format");
        if (format === null) return;
        api.settings.set("default", format);
        api.ui.toast(`Dates will be written as ${formatDate(new Date(), format)}`, "ok");
      },
    });
    // The default format is also a setting of its own in Settings › Date format.
    api.registerSettings({
      fields: [
        {
          key: "default",
          type: "text",
          label: "Default format",
          hint: "Moment-style: YYYY-MM-DD, dddd D MMMM YYYY, HH:mm …; what “Insert date (default format)” writes",
          placeholder: "YYYY-MM-DD",
          default: "YYYY-MM-DD",
        },
      ],
    });
  },
});
