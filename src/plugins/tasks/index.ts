/**
 * Tasks (Obsidian's Tasks, Logseq's TODO query): every to-do and every
 * board card with a deadline, of every note or of the one in front,
 * marked done in place. Opened from View › Tasks or the palette, over
 * the document like Settings; "Keep as a page" makes it a page of the
 * note, in its tab and split view.
 *
 * Shows a plugin view (`registerView`), a menu item
 * (`registerMenuItem`) and the vault's tasks (`api.vault`) working
 * together. What a task is, and their order: shared/worklist.ts.
 */
import { definePlugin, type PluginAPI, type ViewContext } from "../../mainview/plugins/api";
import { formatDate, todayIso } from "../../shared/dates";
import { groupsOf, workKey, workSummary, workText, type WorkFilter, type WorkGroup, type WorkItem } from "../../shared/worklist";
import { inScope, stateOf, type TasksState } from "./tasks";

const FILTERS: { value: WorkFilter; label: string }[] = [
  { value: "open", label: "Open" },
  { value: "done", label: "Done" },
  { value: "all", label: "All" },
];
const SCOPES: { value: TasksState["scope"]; label: string }[] = [
  { value: "all", label: "All notes" },
  { value: "note", label: "This note" },
];

/** What the list keeps between two drawings of itself. */
interface Memory {
  /** The line being typed, and whether the caret is in it. */
  draft: string;
  typing: boolean;
  /** Marked here since the list was opened or filtered: they stay in sight, to take back. */
  marked: Set<string>;
  /** When the saved notes were last asked for. */
  readAt: number;
}

function choice<T extends string>(label: string, options: { value: T; label: string }[], current: T, data: string, pick: (value: T) => void): HTMLElement {
  const group = document.createElement("div");
  group.className = "tasks__filters";
  group.setAttribute("role", "radiogroup");
  group.setAttribute("aria-label", label);
  for (const option of options) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "tasks__filter";
    button.textContent = option.label;
    button.setAttribute("role", "radio");
    button.setAttribute("aria-checked", String(option.value === current));
    button.dataset[data] = option.value;
    button.addEventListener("click", () => pick(option.value));
    group.append(button);
  }
  return group;
}

function row(api: PluginAPI, ctx: ViewContext<TasksState>, task: WorkGroup["items"][number], memory: Memory, scope: TasksState["scope"]): HTMLElement {
  const el = document.createElement("li");
  el.className = `tasks__row${task.done ? " is-done" : ""}`;
  const label = document.createElement("label");
  const box = document.createElement("input");
  box.type = "checkbox";
  box.checked = task.done;
  if (task.fixed) {
    box.disabled = true;
    box.title = "Its board has one column, so there is no done to move it to";
  }
  box.addEventListener("change", () => {
    const done = box.checked;
    memory.marked.add(workKey(task));
    void api.vault.setTask(task, done).then(() => api.views.refresh("tasks"));
  });
  const text = document.createElement("span");
  text.className = "tasks__text";
  text.textContent = task.text || "(empty)";
  label.append(box, text);
  el.append(label);
  if (task.deadline) {
    const where = document.createElement("span");
    where.className = "tasks__where";
    where.textContent = [scope === "all" && task.noteTitle !== task.page ? task.noteTitle : "", task.page, task.column ?? ""].filter(Boolean).join(" \u203a ");
    const date = document.createElement("span");
    date.className = `tasks__date${task.overdue ? " is-overdue" : ""}`;
    date.textContent = task.overdue ? `${formatDate(task.deadline)}, overdue` : formatDate(task.deadline);
    el.append(where, date);
  }
  const go = document.createElement("button");
  go.type = "button";
  go.className = "tasks__go";
  go.textContent = "\u2192";
  go.title = "Show it in its note";
  go.setAttribute("aria-label", `Show \u201c${task.text}\u201d in its note`);
  go.addEventListener("click", () => {
    ctx.close();
    void api.vault.showTask(task);
  });
  el.append(go);
  return el;
}

function quickAdd(api: PluginAPI, memory: Memory): HTMLFormElement {
  const form = document.createElement("form");
  form.className = "tasks__add";
  const field = document.createElement("input");
  field.type = "text";
  field.className = "input tasks__field";
  field.placeholder = "Add a task to the note \u201cTasks\u201d, and press Enter";
  field.setAttribute("aria-label", "Add a task");
  field.value = memory.draft;
  field.addEventListener("input", () => (memory.draft = field.value));
  field.addEventListener("focus", () => (memory.typing = true));
  // Taken away by a new drawing it is not the person who left.
  field.addEventListener("blur", () => field.isConnected && (memory.typing = false));
  form.append(field);
  let adding = false;
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const text = field.value.trim();
    if (!text || adding) return;
    adding = true;
    void api.vault.addTask(text).then((added) => {
      adding = false;
      // What could not be added stays in the field.
      if (added && memory.draft.trim() === text) memory.draft = "";
      api.views.refresh("tasks");
    });
  });
  return form;
}

function draw(api: PluginAPI, ctx: ViewContext<TasksState>, memory: Memory, list: (state: TasksState) => WorkItem[]): () => void {
  const state = stateOf(ctx.state);
  const today = todayIso();
  const all = list(state);
  const change = (part: Partial<TasksState>) => {
    memory.marked.clear();
    const next = { ...state, ...part };
    // The list over the document opens next time as it was left; one kept as a page has its own.
    if (ctx.mode === "panel") for (const [key, value] of Object.entries(part)) api.settings.set(key, value);
    ctx.setState(next);
  };
  const root = document.createElement("div");
  root.className = "tasks";
  const head = document.createElement("div");
  head.className = "tasks__head";
  const counts = document.createElement("span");
  counts.className = "tasks__summary";
  counts.textContent = workSummary(all, today);
  head.append(choice("Which notes", SCOPES, state.scope, "scope", (scope) => change({ scope })), counts, choice("Show", FILTERS, state.filter, "filter", (filter) => change({ filter })));
  const form = quickAdd(api, memory);
  root.append(form, head);

  const groups = groupsOf(all, state.filter, today, { noteNames: state.scope === "all", keep: memory.marked });
  if (!groups.length) {
    const empty = document.createElement("p");
    empty.className = "tasks__empty";
    empty.textContent = all.length ? "Nothing here." : "Add a to-do list to any page (/todo), or a deadline to a board\u2019s card, and it shows up here.";
    root.append(empty);
  }
  for (const group of groups) {
    const section = document.createElement("section");
    section.className = "tasks__page";
    section.dataset.group = group.kind;
    const first = group.items[0]!;
    const title = document.createElement(group.kind === "due" ? "h2" : "button");
    title.className = "tasks__pagetitle";
    title.textContent = group.title;
    if (title instanceof HTMLButtonElement) {
      title.type = "button";
      title.title = `Open ${group.title}`;
      title.addEventListener("click", () => {
        ctx.close();
        void api.vault.showTask(first);
      });
    }
    const items = document.createElement("ul");
    items.className = "tasks__list";
    items.append(...group.items.map((task) => row(api, ctx, task, memory, state.scope)));
    section.append(title, items);
    root.append(section);
  }
  ctx.el.append(root);
  if (memory.typing) {
    const field = form.querySelector("input")!;
    field.focus({ preventScroll: true });
    field.setSelectionRange(field.value.length, field.value.length);
  }

  const read = () => {
    memory.readAt = Date.now();
    void api.vault
      .readTasks()
      .then((changed) => changed && api.views.refresh("tasks"))
      .catch((error) => api.log("the saved notes' tasks could not be read", error));
  };
  if (state.scope === "all" && Date.now() - memory.readAt > 1000) read();
  const stop = api.events.on("vault-change", read);
  // Back from another program, which may have written a note.
  window.addEventListener("focus", read);
  return () => {
    stop();
    window.removeEventListener("focus", read);
  };
}

export default definePlugin({
  id: "tasks",
  name: "Tasks",
  version: "2.0.0",
  apiVersion: 5,
  description: "The to-dos of every note, and the board cards with a deadline, in one list: tick them off, add one, jump to them, keep the list as a page.",

  activate(api) {
    const memory: Memory = { draft: "", typing: false, marked: new Set(), readAt: 0 };
    const list = (state: TasksState) => inScope(api.vault.tasks(), state.scope, api.vault.front());
    const text = (raw: unknown) => {
      const state = stateOf(raw);
      return workText(groupsOf(list(state), state.filter, todayIso(), { noteNames: state.scope === "all" }));
    };
    const start = (): TasksState => stateOf({ filter: api.settings.get("filter", "open"), scope: api.settings.get("scope", "all") });
    api.registerView<TasksState>({
      id: "tasks",
      title: "Tasks",
      icon: "lucide:list-checks",
      initialState: start,
      render: (ctx) => draw(api, ctx, memory, list),
      text,
    });
    api.registerMenuItem("view", { label: "Tasks", icon: "lucide:list-checks", command: "tasks.open" });
    api.registerCommand({
      id: "open",
      title: "Open the tasks",
      keywords: "todo to-do checklist checkbox done open view due deadline overdue all notes vault",
      icon: "lucide:list-checks",
      run: () => {
        memory.marked.clear();
        memory.readAt = 0;
        api.views.open("tasks");
      },
    });
    api.registerCommand({
      id: "open-page",
      title: "Add the tasks as a page of this note",
      keywords: "todo to-do checklist view page",
      run: () => api.views.open("tasks", { asPage: true }),
    });
    api.registerStyle(`
.tasks { max-width: 760px; margin: 0 auto; }
.tasks__add { margin-bottom: 12px; }
.tasks__field { width: 100%; box-sizing: border-box; }
.tasks__head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 12px; margin-bottom: 12px; }
.tasks__summary { flex: 1; color: var(--text-dim); font-size: 13px; }
.tasks__filters { display: flex; gap: 2px; background: var(--bg); border: 1px solid var(--line); border-radius: var(--radius); padding: 2px; }
.tasks__filter { border: 0; background: none; font: inherit; font-size: 12px; color: var(--text-dim); padding: 3px 10px; border-radius: var(--radius); cursor: pointer; }
.tasks__filter[aria-checked="true"] { background: var(--accent-dim); color: var(--text); }
.tasks__page { margin: 14px 0; }
.tasks__pagetitle { display: block; margin: 0; border: 0; background: none; font: inherit; font-weight: 600; color: var(--text); padding: 0; text-align: start; }
button.tasks__pagetitle { cursor: pointer; }
button.tasks__pagetitle:hover { color: var(--accent); }
.tasks__list { list-style: none; margin: 6px 0 0; padding: 0; }
.tasks__row { display: flex; align-items: baseline; gap: 10px; padding: 3px 0; }
.tasks__row label { flex: 1; min-width: 0; display: flex; gap: 8px; align-items: baseline; cursor: pointer; }
.tasks__text { min-width: 0; overflow-wrap: anywhere; }
.tasks__row.is-done .tasks__text { color: var(--text-dim); text-decoration: line-through; }
.tasks__where { max-width: 40%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text-dim); font-size: 12px; }
.tasks__date { white-space: nowrap; color: var(--text-dim); font-size: 12px; }
.tasks__date.is-overdue { color: var(--danger); font-weight: 600; }
.tasks__go { border: 0; background: none; color: var(--text-dim); cursor: pointer; }
.tasks__go:hover { color: var(--accent); }
.tasks__empty { color: var(--text-dim); }
`);
  },
});
