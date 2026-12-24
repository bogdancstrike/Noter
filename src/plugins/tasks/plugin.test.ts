import { describe, expect, test } from "bun:test";
import { emptyDoc, list, newPage } from "../../shared/document";
import type { ListBlock } from "../../shared/types";
import type { ViewContext } from "../../mainview/plugins/api";
import { afterRelease } from "../../mainview/finishedit";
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
    expect(stateOf({ filter: "bogus" })).toEqual({ layout: "list", filter: "open", scope: "note" });
    expect(stateOf({ layout: "board", filter: "done", scope: "all" })).toEqual({ layout: "board", filter: "done", scope: "all" });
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

  test("a view, a View menu item and its commands", async () => {
    const api = await activateAll(fakeApi({ doc: note() }), plugin);
    expect(api.viewSpecs.map((spec) => [spec.id, spec.title])).toEqual([["tasks", "Tasks"]]);
    expect(api.menuItems.map((entry) => [entry.menu, (entry.item as { command?: string }).command])).toEqual([["view", "tasks.open"]]);
    await api.run("tasks.open");
    await api.run("tasks.open-page");
    expect(api.openedViews).toEqual([{ id: "tasks" }, { id: "tasks", options: { asPage: true } }]);
  });

  const texts = (el: HTMLElement) => [...el.querySelectorAll(".tasks__text")].map((span) => span.textContent);
  const NOTE: TasksState = { layout: "list", filter: "open", scope: "note" };
  const ALL: TasksState = { layout: "list", filter: "open", scope: "all" };
  /** A task of a note that is not open. */
  const other = (text: string, more: Partial<WorkItem> = {}): WorkItem => ({ ...workOf(note(), { path: "/vault/Other.noter.html", noteId: "" }, "Other")[0]!, itemId: text, text, ...more });

  test("the view lists open tasks, filters, ticks one off in the note and shows it there", async () => {
    const api = await activateAll(fakeApi({ doc: note() }), plugin);
    const { el, states, closed } = view(api, NOTE);
    expect(texts(el)).toEqual(["milk", "report"]);
    expect(el.querySelector(".tasks__summary")!.textContent).toBe("2 open, 1 done");
    el.querySelector<HTMLButtonElement>('[data-filter="done"]')!.click();
    expect(states).toEqual([{ layout: "list", filter: "done", scope: "note" }]);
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
    expect(api.viewSpecs[0]!.initialState!()).toEqual({ ...ALL, layout: "board" });
    const { el } = view(api, ALL);
    el.querySelector<HTMLButtonElement>('[data-layout="list"]')!.click();
    el.querySelector<HTMLButtonElement>('[data-scope="note"]')!.click();
    el.querySelector<HTMLButtonElement>('[data-filter="all"]')!.click();
    expect(api.viewSpecs[0]!.initialState!()).toEqual({ layout: "list", filter: "all", scope: "note" });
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

  describe("the board", () => {
    const BOARD: TasksState = { layout: "board", filter: "open", scope: "all" };
    const column = (el: HTMLElement, status: string) => el.querySelector<HTMLElement>(`[data-status="${status}"]`)!;
    const card = (el: HTMLElement, text: string) => [...el.querySelectorAll<HTMLElement>(".tasks__card")].find((one) => one.querySelector(".tasks__text")?.textContent === text)!;
    const mine = (text: string, more: Partial<WorkItem> = {}) => other(text, { kind: "card", own: true, stages: ["todo", "doing", "done"], ...more });
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
    const press = (el: HTMLElement, key: string, init: KeyboardEventInit = {}) => el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }));

    async function board() {
      const api = await activateAll(fakeApi(), plugin);
      api.savedTasks.push(mine("write"), mine("review", { status: "doing" }), mine("ship", { status: "done", done: true }), other("on a page"));
      return { api, el: view(api, BOARD).el };
    }

    test("a column for each stage, with its tasks and how many", async () => {
      const { el } = await board();
      expect(["todo", "doing", "done"].map((status) => texts(column(el, status)))).toEqual([["write", "on a page"], ["review"], ["ship"]]);
      expect([...el.querySelectorAll(".tasks__count")].map((count) => count.textContent)).toEqual(["2", "1", "1"]);
      expect(card(el, "on a page").querySelector(".tasks__where")!.textContent).toBe("Other \u203a Shop");
    });

    test("a card dragged to a column goes to its stage", async () => {
      const { api, el } = await board();
      card(el, "write").dispatchEvent(new Event("dragstart", { bubbles: true }));
      column(el, "doing").dispatchEvent(new Event("dragover", { bubbles: true, cancelable: true }));
      expect(column(el, "doing").classList.contains("is-over")).toBe(true);
      column(el, "doing").dispatchEvent(new Event("drop", { bubbles: true, cancelable: true }));
      await settle();
      expect(api.taskChanges).toEqual([{ text: "write", status: "doing" }]);
      expect(texts(column(view(api, BOARD).el, "doing"))).toEqual(["write", "review"]);
    });

    test("the keyboard: Ctrl and an arrow move it on, a stage it cannot be at is stepped over, Delete deletes", async () => {
      const { api, el } = await board();
      press(card(el, "write"), "ArrowRight", { ctrlKey: true });
      press(card(el, "on a page"), "ArrowRight", { ctrlKey: true });
      press(card(el, "ship"), "ArrowRight", { ctrlKey: true });
      expect(api.taskChanges).toEqual([{ text: "write", status: "doing" }, { text: "on a page", status: "done" }]);
      press(card(el, "review"), "Delete");
      await settle();
      expect(api.savedTasks.map((task) => task.text)).not.toContain("review");
    });

    test("deleted, it can be put back", async () => {
      const { api, el } = await board();
      card(el, "review").querySelector<HTMLElement>(".tasks__delete")!.click();
      await settle();
      const after = view(api, BOARD).el;
      expect(after.querySelector(".tasks__deleted")!.textContent).toContain("review");
      after.querySelector<HTMLElement>(".tasks__undo")!.click();
      await settle();
      const back = view(api, BOARD).el;
      expect(texts(column(back, "doing"))).toEqual(["review"]);
      expect(back.querySelector(".tasks__deleted")).toBeNull();
    });

    test("its words change in place: Enter keeps them, Escape does not", async () => {
      const { api, el } = await board();
      const edit = (from: HTMLElement) => {
        card(from, "write").querySelector<HTMLElement>("button.tasks__edit")!.click();
        const field = view(api, BOARD).el.querySelector<HTMLInputElement>("input.tasks__edit")!;
        field.value = "write it up";
        field.dispatchEvent(new Event("input"));
        return field;
      };
      press(edit(el), "Escape");
      expect(api.taskChanges).toEqual([]);
      press(edit(view(api, BOARD).el), "Enter");
      expect(api.taskChanges).toEqual([{ text: "write it up" }]);
    });

    test("a note that changes meanwhile leaves the caret where it was", async () => {
      const { api } = await board();
      const el = document.body.appendChild(document.createElement("div"));
      const show = () => {
        el.replaceChildren();
        api.viewSpecs[0]!.render({ el, state: BOARD, mode: "panel", setState() {}, close() {} } as never);
      };
      show();
      const field = column(el, "todo").querySelector<HTMLInputElement>(".tasks__field")!;
      field.focus();
      field.value = "one three";
      field.setSelectionRange(4, 4);
      field.dispatchEvent(new Event("input"));
      show();
      const after = column(el, "todo").querySelector<HTMLInputElement>(".tasks__field")!;
      expect([after === field, after.value, after.selectionStart, document.activeElement === after]).toEqual([false, "one three", 4, true]);
      el.remove();
    });

    test("Delete on a card is not heard by the document behind", async () => {
      const { el } = await board();
      const heard: string[] = [];
      const outer = document.body.appendChild(document.createElement("div"));
      outer.append(el);
      outer.addEventListener("keydown", (event) => heard.push(event.key));
      for (const key of ["Delete", "Backspace", "Enter", "ArrowDown", "z"]) press(card(el, "write"), key);
      expect(heard).toEqual(["z"]);
      outer.remove();
    });

    test("not put back, it is still offered", async () => {
      const { api, el } = await board();
      api.vault.removeTask = async () => async () => false;
      card(el, "review").querySelector<HTMLElement>(".tasks__delete")!.click();
      await settle();
      view(api, BOARD).el.querySelector<HTMLElement>(".tasks__undo")!.click();
      await settle();
      const after = view(api, BOARD).el;
      expect(after.querySelector(".tasks__deleted")!.textContent).toContain("review");
      after.querySelector<HTMLElement>(".tasks__dismiss")!.click();
      expect(view(api, BOARD).el.querySelector(".tasks__deleted")).toBeNull();
    });

    test("words that could not be kept stay in the field; those of a Markdown file are not opened for change", async () => {
      const { api, el } = await board();
      api.savedTasks.push(mine("in md", { tickOnly: true }));
      card(el, "write").querySelector<HTMLElement>("button.tasks__edit")!.click();
      const shown = view(api, BOARD).el;
      expect(card(shown, "in md").querySelectorAll(".tasks__act")).toHaveLength(1);
      const field = shown.querySelector<HTMLInputElement>("input.tasks__edit")!;
      api.vault.changeTask = async () => false;
      field.value = "typed";
      press(field, "Enter");
      await settle();
      expect(view(api, BOARD).el.querySelector<HTMLInputElement>("input.tasks__edit")!.value).toBe("typed");
    });

    test("leaving a field by a click waits for the click before drawing again", async () => {
      const { api } = await board();
      api.ui.afterRelease = afterRelease;
      const el = document.body.appendChild(document.createElement("div"));
      const show = () => {
        el.replaceChildren();
        api.viewSpecs[0]!.render({ el, state: BOARD, mode: "panel", setState() {}, close() {} } as never);
      };
      show();
      card(el, "write").querySelector<HTMLElement>("button.tasks__edit")!.click();
      show();
      const field = el.querySelector<HTMLInputElement>("input.tasks__edit")!;
      field.value = "write more";
      document.dispatchEvent(new Event("pointerdown"));
      field.dispatchEvent(new Event("blur"));
      await settle();
      expect(api.taskChanges).toEqual([]);
      window.dispatchEvent(new Event("pointerup"));
      await settle();
      expect(api.taskChanges).toEqual([{ text: "write more" }]);
      el.remove();
    });

    test("typed faster than it is saved: every line is added, in order; one refused is back in the field", async () => {
      const { api, el } = await board();
      const field = column(el, "todo").querySelector<HTMLInputElement>(".tasks__field")!;
      const enter = (text: string) => {
        field.value = text;
        field.dispatchEvent(new Event("input"));
        field.form!.dispatchEvent(new Event("submit", { cancelable: true }));
      };
      const answers: ((added: boolean) => void)[] = [];
      const asked: string[] = [];
      api.vault.addTask = (text) => (asked.push(text), new Promise((resolve) => answers.push(resolve)));
      enter("one");
      expect(field.value).toBe("");
      enter("two");
      enter("two");
      enter("");
      expect(asked).toEqual(["one", "two", "two"]);
      field.value = "thr";
      field.dispatchEvent(new Event("input"));
      answers[0]!(true);
      answers[1]!(false);
      await settle();
      expect(field.value).toBe("two \u21b5 thr");
      // The next one too: in the order they were typed, each a task of its own when Enter is pressed again.
      answers[2]!(false);
      await settle();
      const again = column(view(api, BOARD).el, "todo").querySelector<HTMLInputElement>(".tasks__field")!;
      expect(again.value).toBe("two \u21b5 two \u21b5 thr");
      asked.length = 0;
      again.form!.dispatchEvent(new Event("submit", { cancelable: true }));
      expect(asked).toEqual(["two", "two", "thr"]);
    });

    test("added in a column, it starts there", async () => {
      const { api, el } = await board();
      const field = column(el, "doing").querySelector<HTMLInputElement>(".tasks__field")!;
      field.value = "started";
      field.form!.dispatchEvent(new Event("submit", { cancelable: true }));
      await settle();
      expect([api.addedTasks, api.taskOptions]).toEqual([["started"], [{ status: "doing" }]]);
    });

    test("many finished ones are folded until asked for", async () => {
      const { api } = await board();
      for (let i = 0; i < 30; i++) api.savedTasks.push(mine(`old ${i}`, { status: "done", done: true }));
      const { el } = view(api, BOARD);
      expect(column(el, "done").querySelectorAll(".tasks__card")).toHaveLength(20);
      column(el, "done").querySelector<HTMLElement>(".tasks__more")!.click();
      expect(column(view(api, BOARD).el, "done").querySelectorAll(".tasks__card")).toHaveLength(31);
    });
  });
});
