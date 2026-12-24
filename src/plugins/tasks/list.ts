/** The tasks as a list: the dated first, by date, then the to-dos by note and page. */
import { groupsOf, workKey, type WorkItem } from "../../shared/worklist";
import { words } from "./fields";
import { actions, box, dateOf, follow, make, type Drawing, type ShownTask } from "./parts";

function row(at: Drawing, task: ShownTask): HTMLElement {
  const el = make("li", `tasks__row${task.done ? " is-done" : ""}`);
  follow(at, el, workKey(task));
  const main = make("span", "tasks__main");
  main.append(box(at, task), words(at, task));
  el.append(main);
  if (task.deadline) {
    const where = [at.state.scope === "all" && task.noteTitle !== task.page ? task.noteTitle : "", task.page, task.column ?? ""].filter(Boolean).join(" \u203a ");
    el.append(make("span", "tasks__where", where), dateOf(task)!);
  }
  el.append(actions(at, task));
  return el;
}

export function drawList(at: Drawing, items: WorkItem[], today: string): HTMLElement[] {
  const { api, ctx, memory, state } = at;
  return groupsOf(items, state.filter, today, { noteNames: state.scope === "all", keep: memory.marked }).map((group) => {
    const section = make("section", "tasks__page");
    section.dataset.group = group.kind;
    const title = make(group.kind === "due" ? "h2" : "button", "tasks__pagetitle", group.title);
    if (title instanceof HTMLButtonElement) {
      title.type = "button";
      title.title = `Open ${group.title}`;
      title.addEventListener("click", () => {
        ctx.close();
        void api.vault.showTask(group.items[0]!);
      });
    }
    const rows = make("ul", "tasks__list");
    rows.append(...group.items.map((task) => row(at, task)));
    section.append(title, rows);
    return section;
  });
}
