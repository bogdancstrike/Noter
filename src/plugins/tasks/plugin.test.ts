import { describe, expect, test } from "bun:test";
import { emptyDoc, list, newPage } from "../../shared/document";
import type { ListBlock } from "../../shared/types";
import type { ViewContext } from "../../mainview/plugins/api";
import { activateAll, fakeApi } from "../fakeapi";
import { byPage, filtered, stateOf, summary, tasksOf, tasksText, type TasksState } from "./tasks";
import plugin from "./index";

function note() {
  const doc = emptyDoc("n");
  const groceries = list("todo", ["milk", "bread"]);
  groceries.items[1]!.done = true;
  doc.pages = [newPage("Shop", [groceries]), newPage("Empty"), newPage("Work", [list("todo", ["report"]), list("bullet", ["not a task"])])];
  return doc;
}

describe("tasks", () => {
  test("gathers to-do items by page, filtered", () => {
    const doc = note();
    const all = tasksOf(doc);
    expect(all.map((task) => [task.page, task.text, task.done])).toEqual([
      ["Shop", "milk", false],
      ["Shop", "bread", true],
      ["Work", "report", false],
    ]);
    expect(filtered(all, "open").map((task) => task.text)).toEqual(["milk", "report"]);
    expect(filtered(all, "done").map((task) => task.text)).toEqual(["bread"]);
    expect(byPage(all).map((group) => [group.page, group.tasks.length])).toEqual([
      ["Shop", 2],
      ["Work", 1],
    ]);
    expect(summary(all)).toBe("1 of 3 done");
    expect(summary([])).toBe("No to-dos in this note");
    expect(stateOf({ filter: "bogus" })).toEqual({ filter: "open" });
    expect(tasksText(doc, { filter: "all" })).toBe("[ ] milk\n[x] bread\n[ ] report");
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

  test("the view lists open tasks, filters, ticks one off in the note and jumps to it", async () => {
    const api = await activateAll(fakeApi({ doc: note() }), plugin);
    const { el, states, closed } = view(api, { filter: "open" });
    expect([...el.querySelectorAll(".tasks__row span")].map((span) => span.textContent)).toEqual(["milk", "report"]);
    expect(el.querySelector(".tasks__summary")!.textContent).toBe("1 of 3 done");
    el.querySelector<HTMLButtonElement>('[data-filter="done"]')!.click();
    expect(states).toEqual([{ filter: "done" }]);
    const box = el.querySelector<HTMLInputElement>(".tasks__row input")!;
    box.checked = true;
    box.dispatchEvent(new Event("change"));
    expect((api.docState.pages[0]!.blocks[0] as ListBlock).items[0]!.done).toBe(true);
    expect(api.edits).toBe(1);
    el.querySelectorAll<HTMLButtonElement>(".tasks__go")[1]!.click();
    expect(closed()).toBe(1);
    expect(api.visited.at(-1)).toEqual({ pageId: api.docState.pages[2]!.id, blockId: api.docState.pages[2]!.blocks[0]!.id });
  });

  test("an empty note says how to add to-dos; text() for search follows the filter", async () => {
    const api = await activateAll(fakeApi(), plugin);
    const { el } = view(api, { filter: "open" });
    expect(el.querySelector(".tasks__empty")!.textContent).toContain("/todo");
    api.docState = note();
    expect(api.viewSpecs[0]!.text!({ filter: "done" })).toBe("[x] bread");
  });
});
