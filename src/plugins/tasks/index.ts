/**
 * Tasks (Obsidian's Tasks, Logseq's TODO query): every to-do of the note
 * in one view, by page, open or done, ticked off in place. Opened from
 * View › Tasks or the palette, over the document like Settings; "Keep
 * as a page" makes it a page of the note, in its tab and split view.
 *
 * Shows a plugin view (`registerView`) and a menu item
 * (`registerMenuItem`) working together. tasks.ts gathers the to-dos.
 */
import { definePlugin, type PluginAPI, type ViewContext } from "../../mainview/plugins/api";
import { byPage, filtered, stateOf, summary, tasksOf, tasksText, type TaskFilter, type TasksState } from "./tasks";

const FILTERS: { value: TaskFilter; label: string }[] = [
  { value: "open", label: "Open" },
  { value: "done", label: "Done" },
  { value: "all", label: "All" },
];

function draw(api: PluginAPI, ctx: ViewContext<TasksState>): void {
  const state = stateOf(ctx.state);
  const doc = api.document.doc();
  const all = tasksOf(doc);
  const root = document.createElement("div");
  root.className = "tasks";
  const head = document.createElement("div");
  head.className = "tasks__head";
  const counts = document.createElement("span");
  counts.className = "tasks__summary";
  counts.textContent = summary(all);
  const filters = document.createElement("div");
  filters.className = "tasks__filters";
  filters.setAttribute("role", "radiogroup");
  filters.setAttribute("aria-label", "Show");
  for (const filter of FILTERS) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "tasks__filter";
    button.textContent = filter.label;
    button.setAttribute("role", "radio");
    button.setAttribute("aria-checked", String(state.filter === filter.value));
    button.dataset.filter = filter.value;
    button.addEventListener("click", () => ctx.setState({ filter: filter.value }));
    filters.append(button);
  }
  head.append(counts, filters);
  root.append(head);

  const shown = filtered(all, state.filter);
  if (!shown.length) {
    const empty = document.createElement("p");
    empty.className = "tasks__empty";
    empty.textContent = all.length ? "Nothing here." : "Add a to-do list to any page (/todo) and its items show up here.";
    root.append(empty);
  }
  for (const group of byPage(shown)) {
    const section = document.createElement("section");
    section.className = "tasks__page";
    const title = document.createElement("button");
    title.type = "button";
    title.className = "tasks__pagetitle";
    title.textContent = group.page;
    title.title = `Open ${group.page}`;
    title.addEventListener("click", () => {
      ctx.close();
      api.workspace.goTo(group.pageId);
    });
    const list = document.createElement("ul");
    list.className = "tasks__list";
    for (const task of group.tasks) {
      const row = document.createElement("li");
      row.className = "tasks__row";
      const label = document.createElement("label");
      const box = document.createElement("input");
      box.type = "checkbox";
      box.checked = task.done;
      box.addEventListener("change", () => {
        // Ticked here, ticked in the note: one undo step.
        api.document.edit((note) => {
          const site = note.pages.find((page) => page.id === task.pageId)?.blocks.find((block) => block.id === task.blockId);
          const item = site?.kind === "list" ? site.items.find((entry) => entry.id === task.itemId) : undefined;
          if (item) item.done = box.checked;
        });
      });
      const text = document.createElement("span");
      text.textContent = task.text || "(empty)";
      label.append(box, text);
      const go = document.createElement("button");
      go.type = "button";
      go.className = "tasks__go";
      go.textContent = "\u2192";
      go.title = "Show it in the page";
      go.setAttribute("aria-label", `Show “${task.text}” in the page`);
      go.addEventListener("click", () => {
        ctx.close();
        api.workspace.goTo(task.pageId, task.blockId);
      });
      row.append(label, go);
      list.append(row);
    }
    section.append(title, list);
    root.append(section);
  }
  ctx.el.append(root);
}

export default definePlugin({
  id: "tasks",
  name: "Tasks",
  version: "1.0.0",
  apiVersion: 2,
  description: "Every to-do of the note in one view, by page: tick them off, jump to them, keep the view as a page.",

  activate(api) {
    api.registerView<TasksState>({
      id: "tasks",
      title: "Tasks",
      icon: "lucide:list-checks",
      initialState: () => ({ filter: "open" }),
      render: (ctx) => draw(api, ctx),
      text: (state) => tasksText(api.document.doc(), stateOf(state)),
    });
    api.registerMenuItem("view", { label: "Tasks", icon: "lucide:list-checks", command: "tasks.open" });
    api.registerCommand({
      id: "open",
      title: "Open the tasks",
      keywords: "todo to-do checklist checkbox done open view",
      icon: "lucide:list-checks",
      run: () => api.views.open("tasks"),
    });
    api.registerCommand({
      id: "open-page",
      title: "Add the tasks as a page of this note",
      keywords: "todo to-do checklist view page",
      run: () => api.views.open("tasks", { asPage: true }),
    });
    api.registerStyle(`
.tasks { max-width: 760px; margin: 0 auto; }
.tasks__head { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 12px; }
.tasks__summary { color: var(--text-dim); font-size: 13px; }
.tasks__filters { display: flex; gap: 2px; background: var(--bg); border: 1px solid var(--line); border-radius: var(--radius); padding: 2px; }
.tasks__filter { border: 0; background: none; font: inherit; font-size: 12px; color: var(--text-dim); padding: 3px 10px; border-radius: var(--radius); cursor: pointer; }
.tasks__filter[aria-checked="true"] { background: var(--accent-dim); color: var(--text); }
.tasks__page { margin: 14px 0; }
.tasks__pagetitle { border: 0; background: none; font: inherit; font-weight: 600; color: var(--text); padding: 0; cursor: pointer; }
.tasks__pagetitle:hover { color: var(--accent); }
.tasks__list { list-style: none; margin: 6px 0 0; padding: 0; }
.tasks__row { display: flex; align-items: center; gap: 8px; padding: 3px 0; }
.tasks__row label { flex: 1; display: flex; gap: 8px; align-items: baseline; cursor: pointer; }
.tasks__go { border: 0; background: none; color: var(--text-dim); cursor: pointer; }
.tasks__go:hover { color: var(--accent); }
.tasks__empty { color: var(--text-dim); }
`);
  },
});
