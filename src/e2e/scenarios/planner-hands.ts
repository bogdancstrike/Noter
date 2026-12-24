/**
 * The planner under real hands: what is typed is kept whatever is clicked
 * next, it stays in its own note, and dates no plan can hold are said.
 * What each click and key left is read back from the saved file.
 */
import { scenario, sleep, visible, type T } from "../harness";
import { emptyProject, makeTask } from "../../plugins/planner/project";
import { projectDoc } from "../../plugins/planner/planblock";
import { toHtml } from "../../shared/serialize";
import type { Project } from "../../shared/types";

const el = <E extends HTMLElement = HTMLInputElement>(id: string) => document.getElementById(id) as E | null;
const cell = (task: string, field: string) => document.querySelector<HTMLElement>(`#pl-row-${task} [data-field="${field}"]`);
const bar = (task: string) => document.querySelector<HTMLElement>(`.ng-hit[data-task="${task}"]`);
const editBox = () => document.querySelector<HTMLInputElement>(".pl-cell__edit");
const front = () => document.querySelector<HTMLElement>("#tabs [role=tab][aria-selected=true]")?.textContent?.trim() ?? "";
const focused = () => document.activeElement?.id || document.activeElement?.tagName || "";

/** Four tasks in a chain, all on screen, with ids a scenario can name. */
export function smallPlan(name: string): Project {
  const project = emptyProject(name, "2026-03-02");
  const names = ["Design", "Build", "Review", "Ship"];
  project.tasks = names.map((title, i) =>
    makeTask({ id: `t${i + 1}`, uid: i + 1, name: title, duration: 4, start: "2026-03-02", links: i ? [{ taskId: `t${i}`, type: "FS", lag: 0 }] : [] }),
  );
  return project;
}

/** Opens a note file as the file manager does, and its plan in the planner. */
export async function openPlan(t: T, name: string, html: string): Promise<string> {
  const path = `Plans/${name}.noter.html`;
  await t.writeFile(path, html);
  await t.writeFile("Noter/open.queue", `${await t.home()}/${path}\n`);
  await t.waitFor(() => front().includes(name) || null, 15000, `${name} in front`);
  await sleep(400);
  if (!(el("pl-grid") && visible(el("pl-grid")!))) {
    await t.click(await t.waitFor(() => [...document.querySelectorAll<HTMLElement>(".sheet button")].find((b) => visible(b) && b.textContent?.trim() === "Open planner"), 5000, "Open planner"));
  }
  await t.waitFor("#pl-grid", 8000);
  // "Opened …" lies over the form's lower right corner, and takes the clicks there.
  await t.waitFor(() => ![...document.querySelectorAll("#toasts .toast")].some(visible) || null, 12000, "the messages to go");
  return path;
}

async function details(t: T, task: string): Promise<void> {
  await sleep(500);
  await t.click(cell(task, "name")!);
  if (!el("pl-details")) await t.click("#pl-details-toggle");
  await t.waitFor("#pl-details", 3000);
  // Longer than a double click: the next press on the row is a first one.
  await sleep(500);
}

/** Replaces a field's text by keys. */
async function retype(t: T, id: string, text: string): Promise<void> {
  await t.click(await t.waitFor(`#${id}`));
  await t.key("ctrl+a");
  await t.type(text);
  await t.waitFor(() => el(id)?.value === text || null, 3000, `"${text}" in ${id}`);
}

/** Saves by the button (it leaves the field first), and gives the plan as its file holds it. */
async function saved(t: T, path: string): Promise<Project> {
  await t.click("#pl-save");
  await t.waitFor(() => !document.querySelector(".pl-dirty") || null, 5000, "the unsaved dot to go");
  await sleep(200);
  return planIn(t, path);
}

async function planIn(t: T, path: string): Promise<Project> {
  const text = (await t.file(path)).text ?? "";
  const page = new DOMParser().parseFromString(text, "text/html");
  for (const script of page.querySelectorAll('script[type="application/json"]')) {
    const block = JSON.parse(script.textContent ?? "null")?.pages?.[0]?.blocks?.find((b: { kind: string }) => b.kind === "project");
    if (block) return block.project;
  }
  throw new Error(`no plan in ${path}`);
}

const taskOf = (project: Project, id: string) => project.tasks.find((task) => task.id === id)!;

scenario("Planner by hand: a duration typed in the form is kept, and the click after it counts, on Save, a button and the next field", async (t) => {
  const path = await openPlan(t, "PH form", toHtml(projectDoc(smallPlan("PH form"))));
  await details(t, "t1");

  await retype(t, "pl-d-duration", "7d");
  await t.click("#pl-save");
  await t.waitFor(() => !document.querySelector(".pl-dirty") || null, 5000, "Save to save");
  await sleep(300);
  t.equal(taskOf(await planIn(t, path), "t1").duration, 7, "the duration in the file Save wrote");
  t.log(`after Save the focus is on ${focused()}`);
  t.expect(document.activeElement !== document.body, "the focus is not lost after Save");

  await retype(t, "pl-d-duration", "8d");
  const pressed = el("pl-critical")!.getAttribute("aria-pressed");
  await t.click("#pl-critical");
  await t.waitFor(() => el("pl-critical")!.getAttribute("aria-pressed") !== pressed || null, 3000, "Critical path to switch");
  t.equal(focused(), "pl-critical", "the focus is on the button clicked");
  t.expect(/^8\b|^8d/.test(el("pl-d-duration")!.value), `the form says 8 days (${el("pl-d-duration")!.value})`);

  await retype(t, "pl-d-duration", "9d");
  await t.click("#pl-d-percent");
  await sleep(300);
  t.equal(focused(), "pl-d-percent", "the focus is in the next field");
  await t.key("ctrl+a");
  await t.type("40");
  await t.click("#pl-save");
  await t.waitFor(() => !document.querySelector(".pl-dirty") || null, 5000, "saved");
  await sleep(200);
  const project = await planIn(t, path);
  t.equal([taskOf(project, "t1").duration, taskOf(project, "t1").percent, project.view.critical], [9, 40, true], "all of it in the file");
});

scenario("Planner by hand: Tab after a change in the form goes to the next field, where typing goes on", async (t) => {
  const path = await openPlan(t, "PH tab", toHtml(projectDoc(smallPlan("PH tab"))));
  await details(t, "t1");
  await retype(t, "pl-d-duration", "6d");
  await t.key("Tab");
  await sleep(300);
  t.equal(focused(), "pl-d-start", "Tab from Duration goes to Start");
  await t.key("ctrl+a");
  await t.type("2026-03-09");
  await t.key("Return");
  await sleep(300);
  await t.click("#pl-save");
  await sleep(600);
  const task = taskOf(await planIn(t, path), "t1");
  t.equal([task.name, task.duration, task.start], ["Design", 6, "2026-03-09"], "the file");
});

scenario("Planner by hand: Ctrl S saves what is half typed in a field or a cell, or does not say it is saved", async (t) => {
  const path = await openPlan(t, "PH save", toHtml(projectDoc(smallPlan("PH save"))));
  const missing: string[] = [];
  const keyed = async (what: string, has: (project: Project) => boolean) => {
    await t.key("ctrl+s");
    await sleep(900);
    if (!has(await planIn(t, path))) missing.push(`${what}${document.querySelector(".pl-dirty") ? "" : ", and no unsaved dot"}`);
    await t.click(".pl-details__name");
    await sleep(200);
  };
  await details(t, "t1");
  await retype(t, "pl-d-notes", "Half typed notes");
  await keyed("the notes", (project) => taskOf(project, "t1").notes === "Half typed notes");
  await retype(t, "pl-d-duration", "6d");
  await keyed("the duration", (project) => taskOf(project, "t1").duration === 6);
  await t.doubleClick(cell("t2", "name")!);
  await t.waitFor(editBox, 3000, "the cell open");
  await t.key("ctrl+a");
  await t.type("Half typed name");
  await keyed("a cell", (project) => taskOf(project, "t2").name === "Half typed name");
  t.equal(missing, [], "not in the file after Ctrl S");
});

scenario("Planner by hand: Ctrl S half way through a name or a note, and typing goes on where it was", async (t) => {
  const path = await openPlan(t, "PH go on", toHtml(projectDoc(smallPlan("PH go on"))));
  const keep = async (has: (project: Project) => boolean, what: string) => {
    await t.key("ctrl+s");
    await t.waitFor(async () => has(await planIn(t, path)) || null, 5000, `${what} in the file`);
    await sleep(500);
  };
  await t.doubleClick(cell("t2", "name")!);
  await t.waitFor(editBox, 3000, "the cell open");
  await t.key("ctrl+a");
  await t.type("Drawing up the ");
  await keep((project) => taskOf(project, "t2").name === "Drawing up the", "the first words");
  await t.type("plan");
  t.equal(editBox()?.value, "Drawing up the plan", "the cell after typing on");
  await t.key("Return");
  await keep((project) => taskOf(project, "t2").name === "Drawing up the plan", "the whole name");

  await details(t, "t1");
  await retype(t, "pl-d-notes", "Ask Dan");
  await t.key("Left");
  await keep((project) => taskOf(project, "t1").notes === "Ask Dan", "the note");
  await t.type("iela a");
  t.equal(el("pl-d-notes")?.value, "Ask Daiela an", "the notes after typing on");
});

scenario("Planner by hand: a flat plan of 300 tasks leaves room for its sheet", async (t) => {
  const project = emptyProject("PH flat", "2026-01-05");
  project.tasks = Array.from({ length: 300 }, (_, i) => makeTask({ id: `f${i}`, uid: i + 1, name: `Task ${i}`, duration: 1 + (i % 5), start: "2026-01-05", links: i ? [{ taskId: `f${i - 1}`, type: "FS", lag: 0 }] : [] }));
  await openPlan(t, "PH flat", toHtml(projectDoc(project)));
  const sheet = el("pl-grid")!.getBoundingClientRect();
  t.expect(sheet.height >= 200 && sheet.top < innerHeight - 200, `the sheet is on screen (${Math.round(sheet.height)} px high at ${Math.round(sheet.top)})`);
});

scenario("Planner by hand: text in a cell or in Notes is kept when a bar, a link or the empty chart is clicked", async (t) => {
  const path = await openPlan(t, "PH chart", toHtml(projectDoc(smallPlan("PH chart"))));
  await details(t, "t1");
  const link = () => {
    const line = document.querySelector<SVGPathElement>('.pl-chart [data-link="t2>t3"]');
    if (!line?.getTotalLength) return null;
    const at = line.getPointAtLength(line.getTotalLength() / 2).matrixTransform(line.getScreenCTM()!);
    return [Math.round(at.x), Math.round(at.y)] as [number, number];
  };
  const empty = (): [number, number] => {
    const box = document.querySelector<HTMLElement>("#pl-grid .pl-chart")!.getBoundingClientRect();
    return [Math.round(Math.min(box.right, innerWidth) - 60), Math.round(bar("t1")!.getBoundingClientRect().top + 8)];
  };
  const places: [string, () => [number, number] | HTMLElement | null][] = [["bar", () => bar("t3")], ["link", link], ["empty", empty]];
  for (const [what, where] of places) {
    await t.doubleClick(cell("t1", "name")!);
    await t.waitFor(editBox, 3000, "the cell open");
    await t.key("ctrl+a");
    await t.type(`Cell ${what}`);
    let place = where();
    t.expect(place, `a ${what} to click`);
    await t.click(place!);
    await t.waitFor(() => (!editBox() && cell("t1", "name")?.textContent?.includes(`Cell ${what}`)) || null, 3000, `the cell's text after a click on the ${what}`);

    await details(t, "t1");
    await retype(t, "pl-d-notes", `Notes ${what}`);
    place = where();
    await t.click(place!);
    await sleep(350);
    await details(t, "t1");
    t.equal(el("pl-d-notes")!.value, `Notes ${what}`, `the notes after a click on the ${what}`);
  }
  await t.shot("planner-hands-chart", { window: true });
  const task = taskOf(await saved(t, path), "t1");
  t.equal([task.name, task.notes], ["Cell empty", "Notes empty"], "the file");
});

scenario("Planner by hand: text half typed, then Ctrl Tab, goes into its own note, also when the other is its copy", async (t) => {
  const html = toHtml(projectDoc(smallPlan("PH twin")));
  const pathA = await openPlan(t, "PH twin A", html);
  await details(t, "t1");
  const pathB = await openPlan(t, "PH twin B", html);
  await details(t, "t1");
  const go = async (name: string) => {
    for (let i = 0; i < 20 && !front().includes(name); i++) {
      await t.key("ctrl+Tab");
      await sleep(350);
    }
    t.expect(front().includes(name), `${name} in front (${front()})`);
    await t.waitFor("#pl-grid", 3000);
  };
  await go("PH twin A");
  await details(t, "t1");
  await retype(t, "pl-d-name", "Name for A");
  await go("PH twin B");
  t.equal(el("pl-d-name")?.value, "Design", "B's form is its own");
  await go("PH twin A");
  await details(t, "t1");
  t.equal(el("pl-d-name")!.value, "Name for A", "A has what was typed in it");
  await retype(t, "pl-d-notes", "Notes for A");
  await go("PH twin B");
  await go("PH twin A");
  await t.doubleClick(cell("t2", "name")!);
  await t.waitFor(editBox, 3000, "the cell open");
  await t.key("ctrl+a");
  await t.type("Cell for A");
  await go("PH twin B");
  t.expect(!editBox(), "no cell open in B");
  t.equal(cell("t2", "name")?.textContent?.includes("Build"), true, "B's row as it was");
  t.expect(!document.querySelector(".pl-dirty"), "B is not changed");
  // A change of B's own: its file has only that.
  await details(t, "t4");
  await retype(t, "pl-d-notes", "Only in B");
  const b = await saved(t, pathB);
  t.equal(b.tasks.map((task) => [task.name, task.notes]), [["Design", ""], ["Build", ""], ["Review", ""], ["Ship", "Only in B"]], "B's file");
  await go("PH twin A");
  const a = await saved(t, pathA);
  t.equal(a.tasks.map((task) => [task.name, task.notes]), [["Name for A", "Notes for A"], ["Cell for A", ""], ["Review", ""], ["Ship", ""]], "A's file");
});

scenario("Planner by hand: Add task with a filter on shows the new row, named by typing", async (t) => {
  const path = await openPlan(t, "PH filter", toHtml(projectDoc(smallPlan("PH filter"))));
  await t.click("#pl-filter");
  await t.type("Review");
  await t.waitFor(() => (!cell("t1", "name") && cell("t3", "name")) || null, 3000, "only Review");
  await t.click("#pl-add");
  await t.waitFor(editBox, 3000, "the new row open for its name");
  await t.type("Added while filtered\n");
  await sleep(300);
  t.expect([...document.querySelectorAll<HTMLElement>(".pl-row")].some((row) => visible(row) && row.textContent?.includes("Added while filtered")), "the row is on show");
  const project = await saved(t, path);
  t.equal(project.tasks.filter((task) => task.name === "Added while filtered").length, 1, "in the file once");
});

/* ---------- dates ---------- */

async function theme(t: T, name: "light" | "dark"): Promise<void> {
  if (document.documentElement.dataset.theme === name) return;
  await t.key("ctrl+shift+p");
  await t.waitFor(".cmdp__input");
  await t.type(`Theme ${name}`);
  const row = () => [...document.querySelectorAll<HTMLElement>(".cmdp__row")].find((r) => visible(r) && (r.textContent ?? "").toLowerCase().includes(name));
  await t.waitFor(row, 3000, `Theme ${name}`);
  await sleep(250);
  await t.click(row()!);
  await t.waitFor(() => document.documentElement.dataset.theme === name || null, 3000, `the ${name} theme`);
  await sleep(300);
}

/** The message is whole, inside the window and not under anything. */
function onTop(t: T, box: HTMLElement, what: string): void {
  const r = box.getBoundingClientRect();
  t.expect(r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight, `${what} inside the window`);
  const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  t.expect(top && box.contains(top), `${what} on top (${(top as HTMLElement | null)?.className})`);
}

for (const name of ["light", "dark"] as const) {
  scenario(`Planner by hand: a date after 2100-12-31 is refused beside its field (${name})`, async (t) => {
    const path = await openPlan(t, `PH refuse ${name}`, toHtml(projectDoc(smallPlan(`PH refuse ${name}`))));
    await theme(t, name);
    await t.waitFor("#pl-grid", 3000);
    await details(t, "t1");
    for (const id of ["pl-d-start", "pl-d-finish", "pl-d-deadline"]) {
      const was = el(id)!.value;
      await retype(t, id, "2101-01-01");
      await t.key("Return");
      const box = await t.waitFor("#pl-problem", 2000);
      t.expect(/2101-01-01 is outside .*1900-01-01 to 2100-12-31/.test(box.textContent ?? ""), `why (${box.textContent})`);
      t.equal(el(id)!.value, "2101-01-01", "the text stays to correct");
      onTop(t, box, "the message");
      const gap = box.getBoundingClientRect();
      const at = el(id)!.getBoundingClientRect();
      t.expect(Math.min(Math.abs(at.top - gap.bottom), Math.abs(gap.top - at.bottom)) < 12, `beside ${id}`);
      if (id !== "pl-d-finish") await t.shot(`planner-refused-${name}-${id}`, { window: true });
      await t.key("ctrl+a");
      await t.type(was || "2100-12-31");
      t.expect(!el("pl-problem"), "typing takes the message away");
      await t.key("Return");
      await sleep(150);
      if (el("pl-d-start") === null) await details(t, "t1");
    }
    await t.escape(1);
    await t.waitFor("#pl-grid", 3000);
    await t.doubleClick(cell("t1", "start")!);
    await t.waitFor(editBox, 3000, "the cell open");
    await t.key("ctrl+a");
    await t.type("2101-01-01\n");
    onTop(t, await t.waitFor("#pl-problem", 2000), "the cell's message");
    await t.shot(`planner-refused-${name}-cell`, { window: true });
    t.equal(editBox()?.value, "2101-01-01", "the cell stays open");
    await t.key("Escape");
    await t.waitFor(() => !editBox() || null, 2000, "the cell closed");
    t.expect(!el("pl-problem"), "no message left");
    const task = taskOf(await saved(t, path), "t1");
    t.equal([task.start, task.deadline], ["2026-03-02", "2100-12-31"], "the file");
  });

  scenario(`Planner by hand: a note with dates in 2150 opens with a notice, its file untouched; a plan past 2100 says so (${name})`, async (t) => {
    await theme(t, name);
    const project = smallPlan(`PH 2150 ${name}`);
    project.scheduler = "time";
    const first = project.tasks[0]!;
    Object.assign(first, { mode: "manual", start: "2150-01-05", finish: "2150-01-08", deadline: "2150-02-01" });
    const html = toHtml(projectDoc(project)).replaceAll("2100-12-31", "2150-01-05");
    t.expect(html.includes("2150-01-05"), "the file holds 2150");
    const path = `Plans/PH 2150 ${name}.noter.html`;
    await t.escape(2);
    await t.writeFile(path, html);
    await t.writeFile("Noter/open.queue", `${await t.home()}/${path}\n`);
    const notice = await t.waitFor(
      () => [...document.querySelectorAll<HTMLElement>("#toasts .toast")].find((toast) => visible(toast) && /Dates were changed in opening/.test(toast.textContent ?? "")),
      15000,
      "the notice",
    );
    t.log(notice.textContent ?? "");
    await sleep(300);
    onTop(t, notice, "the notice");
    await t.shot(`planner-notice-${name}`, { window: true });
    await sleep(3000);
    t.expect((await t.file(path)).text === html, "the file is as it was, to the byte");

    const long = smallPlan(`PH long ${name}`);
    for (const task of long.tasks) task.duration = 10000;
    await openPlan(t, `PH long ${name}`, toHtml(projectDoc(long)));
    const warning = await t.waitFor(".pl-stopped", 4000);
    t.log(warning.textContent ?? "");
    onTop(t, warning, "the warning");
    await t.shot(`planner-past-2100-${name}`, { window: true });
    await t.click("#pl-stopped-go");
    await t.waitFor(() => document.querySelector(".pl-row--on") || null, 3000, "the first such task picked");
  });
}

scenario("Planner by hand: back to light", async (t) => {
  await t.escape(2);
  await theme(t, "light");
});
