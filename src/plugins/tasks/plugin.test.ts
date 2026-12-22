import { describe, expect, test } from "bun:test";
import { emptyDoc, list, newPage } from "../../shared/document";
import type { ListBlock } from "../../shared/types";
import type { ViewContext } from "../../mainview/plugins/api";
import { activateAll, fakeApi } from "../fakeapi";
import { workOf, type WorkItem } from "../../shared/worklist";
import { inScope, stateOf, type TasksState } from "./tasks";
import plugin from "./index";

function note() {
  const doc = emptyDoc("n");
  const groceries = list("todo", ["milk", "bread"]);
  groceries.items[1]!.done = true;
  doc.pages = [newPage("Shop", [groceries]), newPage("Empty"), newPage("Work", [list("todo", ["report"]), list("bullet", ["not a task"])])];
  return doc;
}

describe("the view's state", () => {
  test("a filter and which notes; a list kept as a page before there was a choice is of its note", () => {
    expect(stateOf({ filter: "bogus" })).toEqual({ filter: "open", scope: "note" });
    expect(stateOf({ filter: "done", scope: "all" })).toEqual({ filter: "done", scope: "all" });
  });

  test("this note's: by its session, or by its file", () => {
    const at = (path: string | null, noteId: string) => ({ note: { path, noteId } }) as WorkItem;
    const tasks = [at("/a", "one"), at(null, "two"), at("/b", "")];
    expect(inScope(tasks, "all", { path: "/a", noteId: "one" })).toHaveLength(3);
    expect(inScope(tasks, "note", { path: "/a", noteId: "one" })).toEqual([tasks[0]!]);
    expect(inScope(tasks, "note", { path: "/b", noteId: "" })).toEqual([tasks[2]!]);
  });
});

describe("tasks plugin", () => {
  function view(api: Awaited<ReturnType<typeof activateAll>>, state: TasksState) {
    const el = document.createElement("div");
    const states: TasksState[] = [];
    let closed = 0;
    const ctx: ViewContext<TasksState> = { el, state, mode: "panel", setState: (next) => states.push(next as TasksState), close: () => closed++ };
    api.viewSpecs[0]!.render(ctx as never);
    return { el, states, closed: () => closed };
  }

  test("a view, a View menu item and two commands", async () => {
    const api = await activateAll(fakeApi({ doc: note() }), plugin);
    expect(api.viewSpecs.map((spec) => [spec.id, spec.title])).toEqual([["tasks", "Tasks"]]);
    expect(api.menuItems.map((entry) => [entry.menu, (entry.item as { command?: string }).command])).toEqual([["view", "tasks.open"]]);
    await api.run("tasks.open");
    await api.run("tasks.open-page");
    expect(api.openedViews).toEqual([{ id: "tasks" }, { id: "tasks", options: { asPage: true } }]);
  });

  const texts = (el: HTMLElement) => [...el.querySelectorAll(".tasks__text")].map((span) => span.textContent);
  const NOTE: TasksState = { filter: "open", scope: "note" };
  const ALL: TasksState = { filter: "open", scope: "all" };
  /** A task of a note that is not open. */
  const other = (text: string, more: Partial<WorkItem> = {}): WorkItem => ({ ...workOf(note(), { path: "/vault/Other.noter.html", noteId: "" }, "Other")[0]!, itemId: text, text, ...more });

  test("the view lists open tasks, filters, ticks one off in the note and shows it there", async () => {
    const api = await activateAll(fakeApi({ doc: note() }), plugin);
    const { el, states, closed } = view(api, NOTE);
    expect(texts(el)).toEqual(["milk", "report"]);
    expect(el.querySelector(".tasks__summary")!.textContent).toBe("2 open, 1 done");
    el.querySelector<HTMLButtonElement>('[data-filter="done"]')!.click();
    expect(states).toEqual([{ filter: "done", scope: "note" }]);
    const box = el.querySelector<HTMLInputElement>(".tasks__row input")!;
    box.checked = true;
    box.dispatchEvent(new Event("change"));
    await Promise.resolve();
    expect((api.docState.pages[0]!.blocks[0] as ListBlock).items[0]!.done).toBe(true);
    expect(api.edits).toBe(1);
    // Ticked here, it stays in sight to take back, though the list is of the open ones.
    expect(texts(view(api, NOTE).el)).toEqual(["milk", "report"]);
    await api.run("tasks.open");
    expect(texts(view(api, NOTE).el)).toEqual(["report"]);
    el.querySelectorAll<HTMLButtonElement>(".tasks__go")[1]!.click();
    expect(closed()).toBe(1);
    expect(api.shownTasks.at(-1)).toMatchObject({ text: "report", pageId: api.docState.pages[2]!.id });
  });

  test("all notes: the dated first under Due, the overdue marked, then the others' to-dos by note", async () => {
    const api = await activateAll(fakeApi({ doc: note() }), plugin);
    api.savedTasks.push(other("call Ada"), other("Ship", { kind: "card", deadline: "2000-01-02", column: "Doing" }), other("Plan", { kind: "card", deadline: "2999-01-02" }));
    const { el } = view(api, ALL);
    expect([...el.querySelectorAll(".tasks__pagetitle")].map((title) => title.textContent)).toEqual(["Due", "n \u203a Shop", "n \u203a Work", "Other \u203a Shop"]);
    expect(texts(el)).toEqual(["Ship", "Plan", "milk", "report", "call Ada"]);
    expect([...el.querySelectorAll(".tasks__date.is-overdue")]).toHaveLength(1);
    expect(el.querySelector(".tasks__where")!.textContent).toBe("Other \u203a Shop \u203a Doing");
    expect(texts(view(api, NOTE).el)).toEqual(["milk", "report"]);
  });

  test("a card with nowhere to go has a box that cannot be ticked", async () => {
    const api = await activateAll(fakeApi(), plugin);
    api.savedTasks.push(other("Lone", { kind: "card", deadline: "2999-01-02", fixed: true }));
    expect(view(api, ALL).el.querySelector<HTMLInputElement>(".tasks__row input")!.disabled).toBe(true);
  });

  test("opened, it reads the saved notes once, not at each drawing", async () => {
    const api = await activateAll(fakeApi(), plugin);
    await api.run("tasks.open");
    view(api, ALL);
    view(api, ALL);
    expect(api.taskReads).toBe(1);
  });

  test("which notes and which tasks are remembered for the next time it opens", async () => {
    const api = await activateAll(fakeApi({ doc: note() }), plugin);
    expect(api.viewSpecs[0]!.initialState!()).toEqual(ALL);
    const { el } = view(api, ALL);
    el.querySelector<HTMLButtonElement>('[data-scope="note"]')!.click();
    el.querySelector<HTMLButtonElement>('[data-filter="all"]')!.click();
    expect(api.viewSpecs[0]!.initialState!()).toEqual({ filter: "all", scope: "note" });
  });

  test("the line at the top adds a task, and is empty again after", async () => {
    const api = await activateAll(fakeApi(), plugin);
    const { el } = view(api, ALL);
    const field = el.querySelector<HTMLInputElement>(".tasks__field")!;
    field.value = " buy milk ";
    field.dispatchEvent(new Event("input"));
    // Drawn again under the person's fingers, what is typed is still there.
    expect(view(api, ALL).el.querySelector<HTMLInputElement>(".tasks__field")!.value).toBe(" buy milk ");
    field.form!.dispatchEvent(new Event("submit", { cancelable: true }));
    await Promise.resolve();
    await Promise.resolve();
    expect(api.addedTasks).toEqual(["buy milk"]);
    expect(view(api, ALL).el.querySelector<HTMLInputElement>(".tasks__field")!.value).toBe("");
  });

  test("an empty note says how to add to-dos; text() for search follows the filter", async () => {
    const api = await activateAll(fakeApi(), plugin);
    const { el } = view(api, NOTE);
    expect(el.querySelector(".tasks__empty")!.textContent).toContain("/todo");
    api.docState = note();
    expect(api.viewSpecs[0]!.text!({ filter: "done" })).toBe("Shop\n[x] bread");
  });
});
