/**
 * docs/TASKS.md row 168: the explorer holds still under the pointer. A
 * click or a drag is never lost to a repaint that comes while the button
 * is down (a file written by another program, a field left, a save), the
 * list stays scrolled where it was, a quick double-click on a folder's
 * arrow only folds it, and a drop does not make the rows jump.
 */
import { scenario, sleep, type T } from "../harness";
import { freshNote, newPage, pageOrder, pageRow, pointIn, pointsIn, until, vaultFolder, vaultRoot, vaultRow, watchDrag } from "./rows-explorer";

const sidebar = () => document.querySelector<HTMLElement>("#sidebar .explorer")!;
/** What scrolls: the explorer or the first box round it that does. */
function scroller(): HTMLElement {
  let el: HTMLElement | null = document.querySelector<HTMLElement>("#sidebar .vault__tree");
  while (el && !(el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(el).overflowY))) el = el.parentElement;
  return el ?? sidebar();
}
const inFront = () => document.querySelector("#sidebar .tree__row[aria-current=page] .tree__title")?.textContent?.trim() ?? "";
/**
 * While `run` lasts, every press in the explorer is followed at once by a
 * redraw (as a save, a field left or another program's file brings). Says
 * how many presses had one.
 */
async function redrawnUnderPresses(run: () => Promise<void>): Promise<number> {
  let presses = 0;
  const redraw = () =>
    setTimeout(() => {
      presses += 1;
      // Another filter that filters nothing: the explorer is drawn again at once.
      const box = document.querySelector<HTMLInputElement>("#sidebar .explorer__filter")!;
      box.value = box.value ? "" : " ";
      box.dispatchEvent(new Event("change"));
    }, 0);
  const tree = document.querySelector<HTMLElement>("#sidebar")!;
  tree.addEventListener("mousedown", redraw, true);
  try {
    await run();
  } finally {
    tree.removeEventListener("mousedown", redraw, true);
  }
  return presses;
}
let written = 0;
/** Another program writes into the vault: the explorer is drawn again. */
const outside = async (t: T) => {
  await t.writeFile(`~/Noter/R168 outside ${++written}.md`, "# Written meanwhile\n");
};

scenario("Row 168: a click is not lost when the explorer is drawn again while the button is down", async (t) => {
  await freshNote(t);
  await newPage(t, "R168 A");
  await newPage(t, "R168 B");
  await vaultFolder(t, "R168 Folder");
  let lost = 0;
  const presses = await redrawnUnderPresses(async () => {
    for (let i = 0; i < 4; i++) {
      const want = i % 2 ? "R168 A" : "R168 B";
      await t.click(pointIn(pageRow(want)()!, 0.5));
      await sleep(250);
      if (inFront() !== want) lost += 1;
    }
    const folder = vaultRow("R168 Folder")()!;
    const was = folder.getAttribute("aria-expanded");
    await t.click(pointIn(folder, 0.5));
    await sleep(250);
    if (vaultRow("R168 Folder")()!.getAttribute("aria-expanded") === was) lost += 1;
  });
  t.log(`${lost} of ${presses} clicks lost`);
  // Straight from typing: leaving the text writes it, which draws the explorer.
  let lostTyping = 0;
  for (let i = 0; i < 6; i++) {
    const want = i % 2 ? "R168 A" : "R168 B";
    const text = [...document.querySelectorAll<HTMLElement>(".sheet .blk [contenteditable=true]")].at(-1)!;
    await t.click(text);
    await t.type(`words ${i}`);
    await t.click(pointIn(pageRow(want)()!, 0.5));
    await sleep(200);
    if (inFront() !== want) lostTyping += 1;
  }
  t.log(`${lostTyping} of 6 clicks after typing lost`);
  t.equal([lost, lostTyping], [0, 0], "clicks lost (redrawn under the press, after typing)");
  await outside(t);
  await until(t, async () => vaultRow(`R168 outside ${written}`)(), 5000, "the file written meanwhile listed");
});

scenario("Row 168: a drag begins although the explorer is drawn again just after the press", async (t) => {
  await freshNote(t);
  await newPage(t, "R168 One");
  await newPage(t, "R168 Two");
  await newPage(t, "R168 Three");
  let begun = 0;
  await redrawnUnderPresses(async () => {
    for (let i = 0; i < 4; i++) {
      const [to, y] = i % 2 ? ["R168 Two", 0.95] as const : ["R168 One", 0.1] as const;
      const seen = await watchDrag(t, ...pointsIn(pageRow("R168 Three")()!, 0.5, pageRow(to)()!, y), 500, () => document.querySelector("#sidebar .tree__row.is-dragged .tree__title")?.textContent?.trim() ?? "");
      if (seen.includes("R168 Three")) begun += 1;
    }
  });
  t.log(`${begun} of 4 drags begun; order ${pageOrder().join(", ")}`);
  t.equal(begun, 4, "drags begun");
});

scenario("Row 168: the explorer stays scrolled where it is when it is drawn again", async (t) => {
  for (let i = 0; i < 40; i++) await t.writeFile(`~/Noter/R168 many/R168 file ${String(i).padStart(2, "0")}.md`, "x\n");
  const folder = await t.waitFor(vaultRow("R168 many"), 8000, "the folder listed");
  folder.scrollIntoView({ block: "center" });
  if (folder.getAttribute("aria-expanded") !== "true") await t.click(folder);
  await t.waitFor(vaultRow("R168 file 20"), 4000, "the folder open");
  vaultRow("R168 file 20")()!.scrollIntoView({ block: "center" });
  await sleep(300);
  const top = () => Math.round(vaultRow("R168 file 20")()!.getBoundingClientRect().top);
  const at = [scroller().scrollTop, top()];
  // A file at the end of the list: nothing above the pointer changes.
  await t.writeFile("~/Noter/zz R168 last.md", "x\n");
  await until(t, async () => vaultRow("zz R168 last")(), 6000, "the new file listed");
  await sleep(300);
  t.log(`scrolled ${at[0]} -> ${scroller().scrollTop}; row at ${at[1]} -> ${top()}`);
  t.expect(Math.abs(top() - at[1]!) <= 1, `the row stays where it was: ${at[1]} -> ${top()}`);
  // Clicking a row that is in sight does not scroll either.
  const row = vaultRow("R168 file 22")()!;
  const y = Math.round(row.getBoundingClientRect().top);
  await t.click(pointIn(row, 0.5));
  await sleep(900);
  t.expect(Math.abs(vaultRow("R168 file 22")()!.getBoundingClientRect().top - y) <= 60, `the clicked row stays about where it was: ${y} -> ${vaultRow("R168 file 22")()!.getBoundingClientRect().top}`);
  // Shut again: open, it keeps later scenarios' rows a screen apart.
  await t.click(vaultRow("R168 many")()!);
  await t.waitFor(() => !vaultRow("R168 file 20")() || null, 3000, "the folder shut");
});

scenario("Row 168: a quick double-click on a folder's arrow folds and unfolds it, and renames nothing", async (t) => {
  await vaultFolder(t, "R168 Twist");
  const row = () => vaultRow("R168 Twist")()!;
  row().scrollIntoView({ block: "center" });
  await sleep(600);
  const was = row().getAttribute("aria-expanded");
  const twisty = row().querySelector<HTMLElement>(".vault__twisty")!;
  await t.doubleClick(twisty);
  await sleep(400);
  t.expect(!document.querySelector("#sidebar input.inline-rename"), "no rename begun");
  t.equal(row().getAttribute("aria-expanded"), was, "opened and closed again");
});

scenario("Row 168: a file dropped in a folder goes straight there: the rows do not jump back first", async (t) => {
  await vaultFolder(t, "R168 Into");
  await t.writeFile("~/Noter/R168 moved.md", "x\n");
  await t.waitFor(vaultRow("R168 moved"), 6000, "the file listed");
  vaultRow("R168 moved")()!.scrollIntoView({ block: "center" });
  await sleep(600);
  const frames: string[] = [];
  const state = () => {
    const row = vaultRow("R168 moved")();
    return row ? `${row.dataset.path === `${vaultRoot()}/R168 moved.md` ? (row.classList.contains("vault__row--dragging") ? "old, faded" : "old") : "new"}` : "none";
  };
  let on = true;
  const look = () => {
    const now = state();
    if (frames.at(-1) !== now) frames.push(now);
    if (on) requestAnimationFrame(look);
  };
  look();
  await t.drag(...pointsIn(vaultRow("R168 moved")()!, 0.5, vaultRow("R168 Into")()!, 0.5), { hold: 300 });
  await until(t, async () => (await t.file("~/Noter/R168 Into/R168 moved.md")).exists, 6000, "moved on disk");
  await sleep(800);
  on = false;
  t.log(`the row was: ${frames.join(" > ")}`);
  t.expect(!/faded > old( |$)/.test(frames.join(" > ")), `the row does not come back where it was: ${frames.join(" > ")}`);
});
