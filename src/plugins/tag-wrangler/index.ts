/**
 * Tag wrangler (Obsidian's Tag Wrangler): rename or merge a tag —
 * hashtags, tag chips and the `tags` property, nested tags with it — in
 * this note as one undo step, and in every other note through Replace
 * across notes' preview; list the tags; add or remove one on a page.
 */
import { escapeHtml } from "../../shared/richtext";
import { normalizeTag, pageTags, tagIndex, type TagInfo } from "../../shared/tags";
import { definePlugin, type PluginAPI } from "../../mainview/plugins/api";
import { addTagToPage, hashtagSource, removeTagFromPage, renameTagInDoc } from "./tagops";

function tagChoices(tags: TagInfo[]) {
  return tags.map((tag) => ({ value: tag.name, label: `#${tag.name}`, hint: `${tag.total} page${tag.total === 1 ? "" : "s"}` }));
}

/** Renames in the note in front (one undo step), then, for "everywhere", previews the rest. */
async function rename(api: PluginAPI, from: string, to: string, everywhere: boolean): Promise<void> {
  const trial = structuredClone(api.document.doc());
  const count = renameTagInDoc(trial, from, to);
  if (count) api.document.edit((doc) => renameTagInDoc(doc, from, to));
  api.ui.toast(`#${from} → #${to}: ${count} place${count === 1 ? "" : "s"} in this note`, count ? "ok" : "info");
  if (everywhere) await api.workspace.replaceAcross({ query: hashtagSource(from), replacement: `#${normalizeTag(to)}$1`, regex: true }, "everywhere");
}

async function chooseScope(api: PluginAPI): Promise<boolean | null> {
  const scope = await api.ui.pick("Where", [
    { value: "note", label: "This note", hint: "hashtags, tag chips and the tags property; one undo step" },
    { value: "all", label: "Every note", hint: "this note, then a preview of the hashtags in the others" },
  ]);
  return scope === null ? null : scope === "all";
}

export default definePlugin({
  id: "tag-wrangler",
  name: "Tags",
  version: "1.0.0",
  description: "Rename or merge a tag across the note or every note, list tags, add or remove a page's tags.",

  activate(api) {
    const tags = () => tagIndex(api.document.doc()).tags;

    api.registerCommand({
      id: "rename",
      title: "Rename tag…",
      keywords: "tag wrangler hashtag label refactor",
      icon: "lucide:tag",
      run: async () => {
        const all = tags();
        if (!all.length) return api.ui.toast("This note has no tags yet");
        const from = await api.ui.pick("Rename which tag", tagChoices(all));
        if (!from) return;
        const answer = await api.ui.prompt({ title: `Rename #${from}`, label: "New name (nested tags follow: #old/x → #new/x)", value: from });
        if (answer === null) return;
        const to = normalizeTag(answer);
        if (!to) return api.ui.toast("A tag needs a name", "error");
        if (to === from) return;
        const everywhere = await chooseScope(api);
        if (everywhere === null) return;
        await rename(api, from, to, everywhere);
      },
    });

    api.registerCommand({
      id: "merge",
      title: "Merge tag into…",
      keywords: "tag wrangler combine hashtag label",
      run: async () => {
        const all = tags();
        if (all.length < 2) return api.ui.toast("Merging needs two tags");
        const from = await api.ui.pick("Merge which tag", tagChoices(all));
        if (!from) return;
        const into = await api.ui.pick(`Merge #${from} into`, tagChoices(all.filter((tag) => tag.name !== from)));
        if (!into) return;
        const everywhere = await chooseScope(api);
        if (everywhere === null) return;
        await rename(api, from, into, everywhere);
      },
    });

    api.registerCommand({
      id: "list",
      title: "All tags in this note",
      keywords: "tag pane overview count hashtags",
      run: () => {
        const all = [...tags()].sort((a, b) => b.total - a.total || a.key.localeCompare(b.key));
        if (!all.length) return api.ui.toast("This note has no tags yet");
        const rows = all
          .map((tag) => `<tr><td>#${escapeHtml(tag.name)}</td><td style="text-align:right">${tag.total}</td></tr>`)
          .join("");
        api.ui.showHtml(`Tags (${all.length})`, `<table class="plugin-table"><thead><tr><th>Tag</th><th>Pages</th></tr></thead><tbody>${rows}</tbody></table>`);
      },
    });

    api.registerCommand({
      id: "page-tags",
      title: "Tags on this page",
      keywords: "hashtags labels",
      run: () => {
        const own = pageTags(api.document.page());
        if (own.length) api.ui.show("Tags on this page", own.map((tag) => `#${tag}`).join("\n"));
        else api.ui.toast("This page has no tags");
      },
    });

    api.registerCommand({
      id: "add",
      title: "Add tag to this page…",
      keywords: "tag label property hashtag",
      run: async () => {
        const answer = await api.ui.prompt({ title: "Add tag", label: "Tag (added to the page's tags property)", placeholder: "project/alpha" });
        if (answer === null) return;
        const tag = normalizeTag(answer);
        if (!tag) return api.ui.toast("A tag needs a name", "error");
        const pageId = api.document.page().id;
        const trial = structuredClone(api.document.page());
        if (!addTagToPage(trial, tag)) return api.ui.toast(`This page already has #${tag}`);
        api.document.edit((doc) => {
          const page = doc.pages.find((entry) => entry.id === pageId);
          if (page) addTagToPage(page, tag);
        });
        api.ui.toast(`Tagged #${tag}`, "ok");
      },
    });

    api.registerCommand({
      id: "remove",
      title: "Remove tag from this page…",
      keywords: "untag label property hashtag delete",
      run: async () => {
        const own = pageTags(api.document.page());
        if (!own.length) return api.ui.toast("This page has no tags");
        const tag = await api.ui.pick("Remove which tag", own.map((entry) => ({ value: entry, label: `#${entry}` })));
        if (!tag) return;
        const pageId = api.document.page().id;
        if (!removeTagFromPage(structuredClone(api.document.page()), tag)) {
          return api.ui.toast(`#${tag} is written in the page's text: edit it there`);
        }
        api.document.edit((doc) => {
          const page = doc.pages.find((entry) => entry.id === pageId);
          if (page) removeTagFromPage(page, tag);
        });
        api.ui.toast(`Removed #${tag}`, "ok");
      },
    });
  },
});
