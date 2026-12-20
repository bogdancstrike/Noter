/**
 * Statistics (Obsidian's Vault Statistics, Better Word Count and Reading
 * Time): a report for the page or the whole note, and labels in every
 * page header's meta line — the reading time (on by default) and the
 * to-do progress (off by default), each turned on and off here.
 */
import { definePlugin, type Disposer } from "../../mainview/plugins/api";
import { readingTimeLabel, statsHtml, statsOf, todoLabel } from "./stats";

export default definePlugin({
  id: "statistics",
  name: "Statistics",
  version: "1.0.0",
  description: "Note and page statistics, and the reading time and to-do progress in the page header.",

  activate(api) {
    api.registerCommand({
      id: "note",
      title: "Note statistics",
      keywords: "vault count words pages links tags todos overview",
      icon: "lucide:bar-chart",
      run: () => {
        const doc = api.document.doc();
        api.ui.showHtml(`Statistics: ${doc.title || "this note"}`, statsHtml(statsOf(doc)));
      },
    });
    api.registerCommand({
      id: "page",
      title: "Page statistics",
      keywords: "count words links tags todos",
      run: () => {
        const page = api.document.page();
        api.ui.showHtml(`Statistics: ${page.title || "this page"}`, statsHtml(statsOf(api.document.doc(), [page])));
      },
    });

    // Its own section of Settings: the two header labels.
    api.registerSettings({
      description: "Labels this plugin adds to every page header's meta line, after the word count.",
      fields: [
        { key: "readingTime", type: "toggle", label: "Reading time", hint: "“4 min read”, at 230 words a minute", default: true },
        { key: "todoProgress", type: "toggle", label: "To-do progress", hint: "“3/5 done”, for pages with to-do lists", default: false },
      ],
    });

    // The header labels, each kept on or off in the plugin's settings.
    const labels = [
      { key: "readingTime", id: "toggle-reading-time", title: "reading time", fallback: true, badge: readingTimeLabel },
      { key: "todoProgress", id: "toggle-todo-progress", title: "to-do progress", fallback: false, badge: todoLabel },
    ];
    for (const label of labels) {
      let remove: Disposer | null = null;
      const apply = () => {
        const on = api.settings.get(label.key, label.fallback);
        if (on && !remove) remove = api.registerPageBadge((page) => label.badge(page));
        else if (!on && remove) {
          remove();
          remove = null;
        }
      };
      apply();
      // Settings › Statistics, or the command below: the label follows at once.
      api.settings.onChange((key) => {
        if (key === label.key) apply();
      });
      api.registerCommand({
        id: label.id,
        title: `Show or hide the ${label.title} in the page header`,
        keywords: "toggle badge status meta line",
        run: () => {
          const on = !api.settings.get(label.key, label.fallback);
          api.settings.set(label.key, on);
          api.ui.toast(`The ${label.title} is ${on ? "shown" : "hidden"} in the page header`, "ok");
        },
      });
    }
  },
});
