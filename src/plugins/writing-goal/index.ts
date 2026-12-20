/**
 * Writing goal (Obsidian's Better Word Count goals, Scrivener's project
 * targets): a word target for the note or the page in front, and how far
 * along it is in the status bar, with a toast when it is reached.
 *
 * Shows a status-bar item (`registerStatusItem`), a settings section
 * (`registerSettings`) and events (`events.on("change")`) working
 * together. goal.ts does the counting.
 */
import { definePlugin } from "../../mainview/plugins/api";
import { progress, statusText, wordsIn, type GoalScope } from "./goal";

export default definePlugin({
  id: "writing-goal",
  name: "Writing goal",
  version: "1.0.0",
  apiVersion: 2,
  description: "A word target for the note or the page, with the progress in the status bar.",

  activate(api) {
    api.registerSettings({
      description: "The goal shows in the status bar once it is turned on here (or set with “Set the writing goal…”); click it to change the target.",
      fields: [
        { key: "enabled", type: "toggle", label: "Show the goal in the status bar", default: false },
        { key: "goal", type: "number", label: "Target", hint: "Words", default: 1000, min: 1, max: 1000000, step: 50 },
        {
          key: "scope",
          type: "select",
          label: "Counts",
          default: "note",
          options: [
            { value: "note", label: "The whole note" },
            { value: "page", label: "The page in front" },
          ],
        },
      ],
    });
    const words = () => wordsIn(api.document.doc(), api.settings.get<GoalScope>("scope"), api.document.page().id);
    const goal = () => Number(api.settings.get<number>("goal")) || 1000;

    api.registerStatusItem({
      id: "progress",
      align: "right",
      text: () => (api.settings.get<boolean>("enabled") ? statusText(words(), goal()) : null),
      title: () => `Writing goal: ${words().toLocaleString("en")} of ${goal().toLocaleString("en")} words (${api.settings.get<GoalScope>("scope") === "page" ? "this page" : "this note"}). Click to change it.`,
      run: () => api.commands.run("writing-goal.set").then(() => undefined),
    });
    api.registerCommand({
      id: "set",
      title: "Set the writing goal…",
      keywords: "word target count words progress",
      icon: "lucide:target",
      run: async () => {
        const answer = await api.ui.prompt({ title: "Writing goal", label: "Words", value: String(goal()), ok: "Set" });
        if (answer === null) return;
        const target = Math.round(Number(answer.replace(/[,\s]/g, "")));
        if (!Number.isFinite(target) || target < 1) {
          api.ui.toast("A goal is a number of words, 1 or more", "error");
          return;
        }
        api.settings.set("goal", target);
        api.settings.set("enabled", true);
      },
    });

    // The bar follows the settings by itself; a goal reached is said once per note.
    const told = new Set<string>();
    api.events.on("change", ({ noteId }) => {
      if (!api.settings.get<boolean>("enabled")) return;
      const now = progress(words(), goal());
      const key = `${noteId}:${now.goal}`;
      if (now.reached && !told.has(key)) {
        told.add(key);
        api.ui.toast(`Writing goal reached: ${now.words.toLocaleString("en")} words`, "ok");
      }
    });
  },
});
