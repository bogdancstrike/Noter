/**
 * Timestamps: convert Unix times in the selection to ISO 8601 and back,
 * show one moment every way (local, UTC, relative), and insert "now" in
 * a chosen form. The conversions are time.ts.
 */
import { definePlugin } from "../../mainview/plugins/api";
import { insertText, sourceText, transformText } from "../common";
import { describeTimestamp, formatNow, isoToUnix, NOW_FORMATS, unixToIso, type NowFormat } from "./time";

export default definePlugin({
  id: "timestamps",
  name: "Timestamps",
  version: "1.0.0",
  description: "Unix time to ISO 8601 and back, a moment shown every way (local, UTC, relative), and now in any form.",

  activate(api) {
    const keywords = "epoch unix iso 8601 time date convert timestamp";
    api.registerCommand({ id: "to-iso", title: "Unix → ISO 8601", keywords: `${keywords} seconds milliseconds`, run: () => void transformText(api, unixToIso) });
    api.registerCommand({ id: "to-unix", title: "ISO 8601 → Unix seconds", keywords, run: () => void transformText(api, (text) => isoToUnix(text)) });
    api.registerCommand({ id: "to-unix-ms", title: "ISO 8601 → Unix milliseconds", keywords: `${keywords} ms`, run: () => void transformText(api, (text) => isoToUnix(text, true)) });
    api.registerCommand({
      id: "show",
      title: "Show timestamp",
      keywords: `${keywords} explain inspect relative local utc`,
      run: () => {
        try {
          api.ui.show("Timestamp", describeTimestamp(sourceText(api), new Date()));
        } catch (error) {
          api.ui.toast((error as Error).message, "error");
        }
      },
    });
    api.registerCommand({
      id: "now",
      title: "Insert now as…",
      keywords: `${keywords} current insert rfc 2822 utc`,
      run: async () => {
        const now = new Date();
        const format = await api.ui.pick(
          "Insert the time now as",
          NOW_FORMATS.map((entry) => ({ value: entry.value, label: formatNow(now, entry.value), hint: entry.label })),
        );
        if (format) insertText(api, formatNow(now, format as NowFormat));
      },
    });
  },
});
