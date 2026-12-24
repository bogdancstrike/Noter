/**
 * View › Tasks over every note (issue 3), in the real app: the list,
 * marked in a note that is not open, added at the top, and still so after
 * a restart; and the board (row 175), added to, dragged, changed, deleted.
 */
import { scenario, sleep, visible, type T } from "../harness";
import { defaultPrint, list, newPage } from "../../shared/document";
import { addCard, boardBlock } from "../../shared/kanban";
import { toHtml } from "../../shared/serialize";
import { DOC_VERSION, type Block } from "../../shared/types";

const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)].filter(visible);
const note = (title: string, blocks: Block[]) => toHtml({ version: DOC_VERSION, title, print: defaultPrint(), pages: [newPage("Page", blocks)] });
const row = (text: string) => all(".view-panel .tasks__row").find((el) => el.querySelector(".tasks__text")?.textContent === text);
const button = (label: string) => all(".view-panel button").find((el) => el.textContent?.trim() === label);

async function openTasks(t: T): Promise<void> {
  await t.escape(2);
  await t.click(await t.waitFor("#tb-menu-view", 5000));
  await t.click(await t.waitFor(() => all(".pop [role^=menuitem]").find((el) => el.textContent?.trim().startsWith("Tasks")), 3000, "View › Tasks"));
  await t.waitFor(".view-panel .tasks", 4000);
}

/** Until a file in the home folder says `text`. */
async function says(t: T, path: string, text: string): Promise<void> {
  for (let i = 0; i < 40; i++) {
    if ((await t.file(path)).text?.includes(text)) return;
    await sleep(100);
  }
  throw new Error(`${path} does not say ${text}`);
}

const NAME = "Issue 3: View › Tasks lists every note's, and what is done or added there is there after a restart";
scenario(NAME, async (t) => {
  if (!t.restarted) {
    const board = boardBlock("Launch", ["To do", "Done"]);
    addCard(board, board.columns[0]!.id, "VT late card").deadline = "2026-01-05";
    addCard(board, board.columns[0]!.id, "VT later card").deadline = "2099-01-05";
    await t.writeFile("~/Noter/VT Launch.noter.html", note("VT Launch", [board]));
    await t.writeFile("~/Noter/VT Home.noter.html", note("VT Home", [list("todo", ["VT fix the tap", "VT paint"])]));
    await t.writeFile("~/Noter/VT Shop.md", "# VT Shop\n\n- [ ] VT milk\n");
    await openTasks(t);
    await t.click(button("List")!);
    await t.waitFor(() => row("VT fix the tap") && row("VT milk") && row("VT late card"), 6000, "the saved notes' tasks");
    const order = all(".view-panel .tasks__text").map((el) => el.textContent);
    t.expect(order.indexOf("VT late card") === 0 && order.indexOf("VT later card") < order.indexOf("VT fix the tap"), `the dated first, the overdue at the top (${order.join(", ")})`);
    t.expect(!!row("VT late card")!.querySelector(".is-overdue") && !row("VT later card")!.querySelector(".is-overdue"), "only the late one is marked");
    await t.shot("vault-tasks", { window: true });

    await t.click(row("VT fix the tap")!.querySelector<HTMLElement>("input")!);
    await t.waitFor(() => row("VT fix the tap")?.classList.contains("is-done") || null, 3000, "struck through");
    await says(t, "~/Noter/VT Home.noter.html", '"done":true');
    await t.click(row("VT milk")!.querySelector<HTMLElement>("input")!);
    await says(t, "~/Noter/VT Shop.md", "- [x] VT milk");
    t.expect(!all("#tabs .tab").some((el) => /VT Home/.test(el.textContent ?? "")), "the note was not opened for it");

    await t.click(".view-panel .tasks__field");
    await t.type("VT call Ada\n");
    await t.waitFor(() => row("VT call Ada"), 4000, "the task added");
    await says(t, "~/Noter/Tasks.noter.html", "VT call Ada");
    // The caret stays for the next one.
    await t.type("VT second\n");
    await t.waitFor(() => row("VT second"), 4000, "the second one added");
    await t.click(row("VT second")!.querySelector<HTMLElement>("input")!);
    await t.waitFor(() => row("VT second")?.classList.contains("is-done") || null, 3000, "the second done");
    await sleep(300);
    await t.quitAndRestart(NAME, async () => {
      await t.escape(2);
      await t.click(".tb__win--close");
    });
  }
  await openTasks(t);
  await t.waitFor(() => row("VT call Ada") && row("VT paint"), 6000, "the open ones after the restart");
  t.expect(!row("VT fix the tap") && !row("VT milk") && !row("VT second"), "the finished ones are not among the open");
  await t.click(button("Done")!);
  await t.waitFor(() => row("VT fix the tap") && row("VT milk") && row("VT second"), 4000, "the finished ones under Done");
  await t.click(button("Open")!);
  await t.click(await t.waitFor(() => row("VT paint")?.querySelector<HTMLElement>(".tasks__go"), 3000, "its arrow"));
  await t.waitFor(() => /VT paint/.test(document.querySelector(".sheet")?.textContent ?? "") || null, 5000, "its note opened");
});

const column = (status: string) => all(`.view-panel [data-status="${status}"]`)[0]!;
const card = (text: string, status?: string) => all(`.view-panel ${status ? `[data-status="${status}"] ` : ""}.tasks__card`).find((el) => el.querySelector(".tasks__text")?.textContent === text);
const middle = (el: HTMLElement): [number, number] => {
  const box = el.getBoundingClientRect();
  return [Math.round(box.left + box.width / 2), Math.round(box.top + box.height / 2)];
};

scenario("Row 175: the tasks' board: add, drag on, change, give a deadline, delete and undo", async (t) => {
  await openTasks(t);
  await t.click(button("Board")!);
  await t.click(await t.waitFor(() => column("todo")?.querySelector<HTMLElement>(".tasks__field"), 4000, "the add line"));
  await t.type("TB write\n");
  await t.waitFor(() => card("TB write", "todo"), 4000, "added to To do");
  const long = "TB a task whose words go on for much longer than a column of the board is wide, to its very end";
  await t.type(`${long}\n`);
  const wide = await t.waitFor(() => card(long, "todo"), 4000, "a long one");
  t.expect(wide.getBoundingClientRect().right <= column("todo").getBoundingClientRect().right, "a card stays inside its column");
  await t.type("TB plan\n");
  await t.waitFor(() => card("TB plan", "todo"), 4000, "the next one, with the caret still there");

  await t.drag(card("TB write")!.querySelector<HTMLElement>(".tasks__text")!, middle(column("doing")));
  await t.waitFor(() => card("TB write", "doing"), 4000, "dragged to In progress");
  await t.shot("tasks-board", { window: true });

  await t.click(card("TB plan")!.querySelector<HTMLElement>("button.tasks__edit")!);
  await t.waitFor(".view-panel input.tasks__edit", 2000);
  await t.key("ctrl+a");
  await t.type("TB plan it\n");
  await t.waitFor(() => card("TB plan it", "todo"), 4000, "its words changed");
  await says(t, "~/Noter/Tasks.noter.html", "TB plan it");

  await t.click(card("TB plan it")!.querySelector<HTMLElement>(".tasks__date.tasks__act")!);
  await t.click(await t.waitFor(".dp .dp__day--focus", 3000));
  await t.waitFor(() => card("TB plan it")?.querySelector("span.tasks__date"), 4000, "a deadline");

  await t.click(card("TB write")!.querySelector<HTMLElement>("input[type=checkbox]")!);
  await t.waitFor(() => card("TB write", "done"), 4000, "ticked, it is in Done");

  await t.click(card("TB plan it")!.querySelector<HTMLElement>(".tasks__delete")!);
  await t.waitFor(() => (!card("TB plan it") && all(".view-panel .tasks__undo")[0]) || null, 4000, "deleted, with a way back");
  await t.click(".view-panel .tasks__undo");
  await t.waitFor(() => card("TB plan it", "todo"), 4000, "put back");
});

scenario("Row 175: a task dated by the mouse is the one Delete deletes, Ctrl Z puts it back, and lines typed without a pause are all kept", async (t) => {
  await openTasks(t);
  await t.click(button("Board")!);
  await t.click(await t.waitFor(() => column("todo")?.querySelector<HTMLElement>(".tasks__field"), 4000, "the add line"));
  const names = Array.from({ length: 12 }, (_, i) => `QT${i}x`);
  await t.type(`${names.join("\n")}\n`);
  await t.waitFor(() => names.every((name) => card(name, "todo")) || null, 6000, "every line typed is a task");
  t.expect(all(".view-panel .tasks__text").filter((el) => /^QT/.test(el.textContent ?? "")).length === names.length, "each once, none run together");
  await t.shot("tasks-fast-entry", { window: true });

  // The keyboard was on one card; the mouse dates another.
  await t.click(card("QT2x")!.querySelector<HTMLElement>(".tasks__cardfoot")!);
  await t.click(card("QT5x")!.querySelector<HTMLElement>(".tasks__date.tasks__act")!);
  await t.click(await t.waitFor(".dp .dp__day--focus", 3000));
  await t.waitFor(() => card("QT5x")?.querySelector("span.tasks__date"), 4000, "a deadline");
  await sleep(300);
  t.expect(document.activeElement === card("QT5x"), "the dated card has the focus");
  const next = card("QT5x")!.nextElementSibling as HTMLElement;
  const nextWords = next.querySelector(".tasks__text")!.textContent!;
  await t.key("Delete");
  await t.waitFor(() => (!card("QT5x") && all(".view-panel .tasks__undo")[0]) || null, 4000, "the dated one deleted");
  t.expect(!!card("QT2x"), "the one the keyboard was on is still there");
  await sleep(200);
  t.expect(document.activeElement === card(nextWords), `the next card (${nextWords}) has the focus`);
  const offer = all(".view-panel .tasks__deleted")[0]!.getBoundingClientRect();
  t.expect(offer.top >= document.querySelector(".view-panel .view__body")!.getBoundingClientRect().top - 1, "Undo is in sight, however far the board is scrolled");
  await t.shot("tasks-deleted", { window: true });
  await t.key("ctrl+z");
  await t.waitFor(() => (card("QT5x", "todo") && !all(".view-panel .tasks__undo").length) || null, 4000, "put back by Ctrl Z");
  await says(t, "~/Noter/Tasks.noter.html", "QT5x");
  t.expect(document.activeElement === card("QT5x"), "it has the focus again");
});

scenario("Row 175: a template saved under a taken name asks first: a free name keeps both", async (t) => {
  const save = async () => {
    await t.escape(2);
    await t.click(await t.waitFor("#tb-menu-file", 4000));
    for (const label of ["This note", "Save as a template"])
      await t.click(await t.waitFor(() => all(".pop [role^=menuitem]").find((el) => el.textContent?.trim().startsWith(label)), 3000, label));
    await t.click(await t.waitFor(() => all(".modal input")[0], 3000, "the template's name"));
    await t.key("ctrl+a");
    await t.type("QT weekly\n");
  };
  const toasted = (words: string) => () => all("#toasts .toast").some((el) => el.textContent?.includes(words)) || null;
  await save();
  await t.waitFor(toasted("“QT weekly”"), 4000, "saved the first time without a question");
  await save();
  const free = await t.waitFor(() => all(".modal button").find((el) => /Save as “QT weekly 2/.test(el.textContent ?? "")), 4000, "the question, with a free name");
  await t.shot("template-taken", { window: true });
  await t.click(free);
  await t.waitFor(toasted("“QT weekly 2”"), 4000, "saved under the free name");
});
