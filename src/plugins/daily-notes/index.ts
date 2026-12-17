/**
 * Daily notes (Obsidian's daily notes and its navigation): step to the
 * previous or next day page, open or make the page for any day, and
 * link to one. Day pages are titled YYYY-MM-DD and live under a
 * top-level "Journal" directory, as View › Today's daily note makes them.
 */
import { newFolder } from "../../shared/document";
import { pageLinkHtml } from "../../shared/links";
import { dailyPage } from "../../shared/notetemplates";
import { isoDate } from "../../shared/templatekit";
import { definePlugin, type PluginAPI } from "../../mainview/plugins/api";
import { adjacentDaily, dayOfTitle, findDaily, parseDay } from "./days";

/** Opens the page for a day, making it (and the Journal directory) when there is none. One undo step. */
function openDay(api: PluginAPI, date: Date): void {
  const { page, journal } = findDaily(api.document.doc().pages, date);
  if (page) api.workspace.goTo(page.id);
  else if (journal) api.workspace.addPages([dailyPage(date)], { parentId: journal.id });
  else api.workspace.addPages([newFolder("Journal", "Journal"), dailyPage(date, 1)], { atEnd: true });
}

async function askDay(api: PluginAPI, title: string): Promise<Date | null> {
  const answer = await api.ui.prompt({
    title,
    label: "Day: today, yesterday, tomorrow, +3, -2, 3 days ago, or YYYY-MM-DD",
    value: api.settings.get("lastDay", "today"),
  });
  if (answer === null) return null;
  const date = parseDay(answer, new Date());
  if (!date) {
    api.ui.toast(`“${answer}” is not a day Noter understands`, "error");
    return null;
  }
  api.settings.set("lastDay", answer.trim() || "today");
  return date;
}

export default definePlugin({
  id: "daily-notes",
  name: "Daily notes",
  version: "1.0.0",
  description: "Previous and next daily note, a daily note for any day, and links to day pages.",

  activate(api) {
    const step = (direction: -1 | 1) => {
      const title = api.document.page().title.trim();
      const from = dayOfTitle(title) ? title : isoDate(new Date());
      const target = adjacentDaily(api.document.doc().pages, from, direction);
      if (target) api.workspace.goTo(target.id);
      else api.ui.toast(direction < 0 ? "No earlier daily note" : "No later daily note");
    };
    api.registerCommand({
      id: "previous",
      title: "Previous daily note",
      keywords: "journal day back yesterday navigate",
      icon: "lucide:chevron-left",
      run: () => step(-1),
    });
    api.registerCommand({
      id: "next",
      title: "Next daily note",
      keywords: "journal day forward tomorrow navigate",
      icon: "lucide:chevron-right",
      run: () => step(1),
    });
    api.registerCommand({
      id: "open-day",
      title: "Open daily note for…",
      keywords: "journal day date create go to calendar",
      icon: "lucide:calendar",
      run: async () => {
        const date = await askDay(api, "Open daily note");
        if (date) openDay(api, date);
      },
    });
    api.registerCommand({
      id: "tomorrow",
      title: "Open tomorrow's daily note",
      keywords: "journal plan ahead next day",
      run: () => openDay(api, parseDay("tomorrow", new Date())!),
    });
    api.registerCommand({
      id: "link-day",
      title: "Insert link to daily note…",
      keywords: "journal day date reference wikilink",
      run: async () => {
        const date = await askDay(api, "Link to daily note");
        if (!date) return;
        const { page } = findDaily(api.document.doc().pages, date);
        if (!page) api.ui.toast(`There is no daily note for ${isoDate(date)} yet`);
        else if (!api.editor.insertHtml(pageLinkHtml(page))) api.ui.toast("Put the caret in a text block first");
      },
    });
  },
});
