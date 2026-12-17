/**
 * Random note (Obsidian's core plugin, and Smart Random Note): open a
 * page of this note at random, one carrying a tag, or a note from the
 * vault folder. Good for resurfacing old ideas.
 */
import { tagIndex } from "../../shared/tags";
import { definePlugin } from "../../mainview/plugins/api";
import { noteFiles, pickRandom, randomCandidates } from "./pick";

export default definePlugin({
  id: "random-note",
  name: "Random",
  version: "1.0.0",
  description: "Open a random page of this note, a random page with a tag, or a random note from the vault.",

  activate(api) {
    api.registerCommand({
      id: "page",
      title: "Open a random page",
      keywords: "shuffle surprise serendipity resurface",
      icon: "lucide:shuffle",
      run: () => {
        const page = pickRandom(randomCandidates(api.document.doc().pages, { exclude: api.document.page().id }));
        if (page) api.workspace.goTo(page.id);
        else api.ui.toast("This note has no other page with something on it");
      },
    });
    api.registerCommand({
      id: "tagged",
      title: "Open a random page with tag…",
      keywords: "shuffle surprise hashtag label",
      run: async () => {
        const tags = tagIndex(api.document.doc()).tags.filter((tag) => tag.total > 0);
        if (!tags.length) {
          api.ui.toast("This note has no tags yet");
          return;
        }
        const chosen = await api.ui.pick(
          "Random page with tag",
          tags.map((tag) => ({ value: tag.name, label: `#${tag.name}`, hint: `${tag.total} page${tag.total === 1 ? "" : "s"}` })),
        );
        if (!chosen) return;
        const page = pickRandom(randomCandidates(api.document.doc().pages, { tag: chosen, exclude: api.document.page().id }));
        if (page) api.workspace.goTo(page.id);
        else api.ui.toast(`No other page carries #${chosen}`);
      },
    });
    api.registerCommand({
      id: "vault",
      title: "Open a random note from the vault",
      keywords: "shuffle surprise file folder disk",
      run: async () => {
        const files = noteFiles(await api.workspace.vaultFiles(), api.workspace.recentFiles().slice(0, 1));
        const chosen = pickRandom(files);
        if (chosen) await api.workspace.openFile(chosen.path);
        else api.ui.toast("No notes in the vault folder (Settings › Files)");
      },
    });
  },
});
