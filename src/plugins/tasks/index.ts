/**
 * Tasks: one to-do planner over every note. A board (To do, In
 * progress, Done) or a list of every to-do, every board card with a
 * deadline, and the tasks added here, which are kept in the person's
 * note "Tasks". Added, moved, changed, ticked and deleted in place.
 * Opened from View › Tasks or the palette, over the document like
 * Settings; "Keep as a page" makes it a page of the note.
 *
 * Shows a plugin view (`registerView`), a menu item
 * (`registerMenuItem`) and the vault's tasks (`api.vault`) working
 * together. What a task is, and their order: shared/worklist.ts.
 */
import { definePlugin, type ViewContext } from "../../mainview/plugins/api";
import { todayIso } from "../../shared/dates";
import { groupsOf, workSummary, workText, type WorkFilter, type WorkItem } from "../../shared/worklist";
import { drawBoard } from "./board";
import { drawList } from "./list";
import { addLine } from "./fields";
import { deletedLine, make, type Drawing } from "./parts";
import { STYLE } from "./style";
import { freshMemory, inScope, stateOf, type TasksState } from "./tasks";

const LAYOUTS: { value: TasksState["layout"]; label: string }[] = [
  { value: "board", label: "Board" },
  { value: "list", label: "List" },
];
const FILTERS: { value: WorkFilter; label: string }[] = [
  { value: "open", label: "Open" },
  { value: "done", label: "Done" },
  { value: "all", label: "All" },
];
const SCOPES: { value: TasksState["scope"]; label: string }[] = [
  { value: "all", label: "All notes" },
  { value: "note", label: "This note" },
];

function choice<T extends string>(label: string, options: { value: T; label: string }[], current: T, data: string, pick: (value: T) => void): HTMLElement {
  const group = make("div", "tasks__filters");
  group.setAttribute("role", "radiogroup");
  group.setAttribute("aria-label", label);
  for (const option of options) {
    const button = make("button", "tasks__filter", option.label);
    button.type = "button";
    button.setAttribute("role", "radio");
    button.setAttribute("aria-checked", String(option.value === current));
    button.dataset[data] = option.value;
    button.addEventListener("click", () => pick(option.value));
    group.append(button);
  }
  return group;
}

/** Puts the caret or the focus back where it was before this drawing. */
function focusBack({ memory }: Drawing, root: HTMLElement): void {
  const editing = root.querySelector<HTMLInputElement>("input.tasks__edit");
  const field = editing ?? (memory.typing ? root.querySelector<HTMLInputElement>(`[data-add="${memory.typing}"]`) : null);
  if (field) {
    field.focus({ preventScroll: true });
    const end = field.value.length;
    field.setSelectionRange(...(memory.caret ?? [end, end]));
    return;
  }
  // Not taken from another field or the document: only when a drawing dropped it.
  if (!memory.focus || (document.activeElement && document.activeElement !== document.body)) return;
  [...root.querySelectorAll<HTMLElement>(".tasks__card")].find((card) => card.dataset.key === memory.focus)?.focus({ preventScroll: true });
}

function draw(at: Drawing, all: WorkItem[]): () => void {
  const { api, ctx, memory, state } = at;
  const today = todayIso();
  const change = (part: Partial<TasksState>) => {
    memory.marked.clear();
    // The view over the document opens next time as it was left; one kept as a page has its own.
    if (ctx.mode === "panel") for (const [key, value] of Object.entries(part)) api.settings.set(key, value);
    ctx.setState({ ...state, ...part });
  };
  const root = make("div", `tasks tasks--${state.layout}`);
  const head = make("div", "tasks__head");
  head.append(
    choice("Show as", LAYOUTS, state.layout, "layout", (layout) => change({ layout })),
    choice("Which notes", SCOPES, state.scope, "scope", (scope) => change({ scope })),
    make("span", "tasks__summary", workSummary(all, today)),
  );
  if (state.layout === "list") head.append(choice("Show", FILTERS, state.filter, "filter", (filter) => change({ filter })));
  root.append(head);
  const deleted = deletedLine(at);
  if (deleted) root.append(deleted);
  if (state.layout === "board") root.append(drawBoard(at, all, today));
  else {
    const groups = drawList(at, all, today);
    root.append(addLine(at, "todo"), ...groups);
    if (!groups.length) root.append(make("p", "tasks__empty", all.length ? "Nothing here." : "Add a task above. To-do lists on any page (/todo) and board cards with a deadline show up here too."));
  }
  ctx.el.append(root);
  focusBack(at, root);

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
  const press = (event: Event) => (memory.pressed = event.type === "pointerdown");
  const presses = ["pointerdown", "pointerup", "pointercancel", "dragend"];
  for (const event of presses) window.addEventListener(event, press, true);
  return () => {
    stop();
    window.removeEventListener("focus", read);
    for (const event of presses) window.removeEventListener(event, press, true);
  };
}

export default definePlugin({
  id: "tasks",
  name: "Tasks",
  version: "3.0.0",
  apiVersion: 6,
  description: "One to-do planner over every note: a board (To do, In progress, Done) or a list. Add tasks, drag them along, give them a deadline, tick them off, delete them.",

  activate(api) {
    const memory = freshMemory();
    const list = (state: TasksState) => inScope(api.vault.tasks(), state.scope, api.vault.front());
    const text = (raw: unknown) => {
      const state = stateOf(raw);
      return workText(groupsOf(list(state), state.layout === "board" ? "all" : state.filter, todayIso(), { noteNames: state.scope === "all" }));
    };
    const start = (): TasksState => stateOf({ layout: api.settings.get("layout", "board"), filter: api.settings.get("filter", "open"), scope: api.settings.get("scope", "all") });
    api.registerView<TasksState>({
      id: "tasks",
      title: "Tasks",
      icon: "lucide:list-checks",
      initialState: start,
      render: (ctx: ViewContext<TasksState>) => {
        const state = stateOf(ctx.state);
        return draw({ api, ctx, memory, state }, list(state));
      },
      text,
    });
    const open = () => {
      Object.assign(memory, freshMemory(), { drafts: memory.drafts, deleted: memory.deleted });
      api.views.open("tasks");
    };
    api.registerMenuItem("view", { label: "Tasks", icon: "lucide:list-checks", command: "tasks.open" });
    api.registerCommand({
      id: "open",
      title: "Open the tasks",
      keywords: "todo to-do checklist checkbox done open view due deadline overdue all notes vault kanban board planner",
      icon: "lucide:list-checks",
      run: open,
    });
    api.registerCommand({
      id: "add",
      title: "Add a task\u2026",
      keywords: "new todo to-do quick capture kanban",
      icon: "lucide:list-checks",
      run: async () => {
        const words = await api.ui.prompt({ title: "Add a task", label: "Task", placeholder: "What is there to do?", ok: "Add" });
        if (words?.trim() && (await api.vault.addTask(words))) {
          api.ui.toast("Task added", "ok");
          api.views.refresh("tasks");
        }
      },
    });
    api.registerCommand({
      id: "open-page",
      title: "Add the tasks as a page of this note",
      keywords: "todo to-do checklist view page board",
      run: () => api.views.open("tasks", { asPage: true }),
    });
    api.registerStyle(STYLE);
  },
});
