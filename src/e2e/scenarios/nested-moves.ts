/**
 * docs/TASKS.md row 169: 2 › 1 › 0 and 2 › 1 › Page. The page goes into
 * its sibling directory, and a directory goes straight into its
 * grandparent, wherever on the row it is dropped; for pages and for files.
 */
import { scenario, sleep, type T } from "../harness";
import { freshNote, lastDrag, levelOf, markerState, newDirectory, newPage, pageOrder, pageRow, pointsIn, until, vaultNote, vaultRoot, vaultRow, watchDrag } from "./rows-explorer";

async function tree(t: T): Promise<void> {
  await freshNote(t);
  await newDirectory(t, "2", "Folder");
  await newDirectory(t, "1", "Folder", "2");
  await newDirectory(t, "0", "Folder", "1");
  await newPage(t, "Page", "1");
  await sleep(300);
}
const undo = async (t: T) => {
  await t.key("ctrl+z");
  await sleep(300);
};

scenario("Row 169: pages: Page goes into its sibling directory 0, and 0 straight into 2, wherever on the row", async (t) => {
  await tree(t);
  const start = pageOrder().join(" ");
  const wrong: string[] = [];
  for (const [what, onto] of [["Page", "0"], ["0", "2"]] as const) {
    for (const at of [0.35, 0.5, 0.65, 0.85]) {
      const seen = await watchDrag(t, ...pointsIn(pageRow(what)()!, 0.5, pageRow(onto)()!, at), 450, markerState);
      await sleep(300);
      const now = pageOrder().join(" ");
      t.log(`${what} on ${onto}@${at}: ${start} => ${now} | ${seen.join(" ; ")} | ${lastDrag}`);
      const order = pageOrder().map((entry) => entry.split("@")[0]);
      const inside = levelOf(pageRow(what)()) === levelOf(pageRow(onto)()) + 1 && order.indexOf(what) > order.indexOf(onto);
      if (!inside) wrong.push(`${what} on ${onto}@${at}: ${now}`);
      if (now !== start) await undo(t);
    }
  }
  t.equal(wrong, [], "not inside");
});

scenario("Row 169: files: the note goes into its sibling folder 0, and 0 straight into 2", async (t) => {
  await freshNote(t);
  await t.writeFile("~/Noter/R169 2/R169 1/R169 0/keep.md", "x\n");
  await t.writeFile("~/Noter/R169 2/R169 1/R169 Page.md", "x\n");
  for (const name of ["R169 2", "R169 1"]) {
    const row = await t.waitFor(vaultRow(name), 6000, name);
    if (row.getAttribute("aria-expanded") !== "true") await t.click(row);
    await sleep(300);
  }
  const root = vaultRoot();
  const drop = () => document.querySelector<HTMLElement>("#sidebar .explorer [data-drop]")?.dataset.drop ?? "";
  t.log((await watchDrag(t, ...pointsIn(vaultRow("R169 Page")()!, 0.5, vaultRow("R169 0")()!, 0.5), 450, drop)).join(" ; ") + lastDrag);
  await until(t, async () => (await t.file(`${root}/R169 2/R169 1/R169 0/R169 Page.md`)).exists, 4000, "Page in 0 on disk");
  await sleep(600);
  t.log((await watchDrag(t, ...pointsIn(vaultRow("R169 0")()!, 0.5, vaultRow("R169 2")()!, 0.5), 450, drop)).join(" ; ") + lastDrag);
  await until(t, async () => (await t.file(`${root}/R169 2/R169 0/R169 Page.md`)).exists, 4000, "0 in 2 on disk");
});

const name = (row: HTMLElement | undefined) => row?.dataset.path?.replace(/^.*\/Noter\//, "") ?? "";
/** The vault's rows of 2, as they show: "2 | 2/1 | 2/1/0 | …". */
const shown = () => [...document.querySelectorAll<HTMLElement>("#sidebar .vault__row[data-path]")].map(name).filter((path) => /^2(\/|$)/.test(path) || path === "0" || path === "1").join(" | ");
const says = () => [...document.querySelectorAll<HTMLElement>("#sidebar [data-drop]")].map((el) => el.dataset.drop).join("+") || (markerState() ?? "");
const toasts = () => [...document.querySelectorAll<HTMLElement>(".toast")].map((el) => el.textContent?.trim()).join(" / ");

/** 2 › 1 › 0, and an open note in 1, as reported. */
async function reported(t: T): Promise<void> {
  await freshNote(t);
  await t.writeFile("~/Noter/2/1/0/.keep", "");
  await t.writeFile("~/Noter/2/1/first.md", "x\n");
  for (const path of ["2", "2/1"]) {
    const row = await t.waitFor(vaultRow(path.split("/").pop()!), 6000, path);
    if (row.getAttribute("aria-expanded") !== "true") await t.click(row);
    await sleep(400);
  }
  await vaultNote(t, "1", "Note");
  await sleep(600);
}

scenario("Row 169: as reported: an open note in 2 › 1 goes into 0, and 0 straight into 2, slowly and quickly", async (t) => {
  await reported(t);
  const wrong: string[] = [];
  const has = async (path: string) => (await t.file(`~/Noter/${path}`)).exists;
  const row = (path: string) => [...document.querySelectorAll<HTMLElement>("#sidebar .vault__row[data-path]")].filter((el) => name(el) === path);
  t.log(`start: ${shown()}; pages: ${pageOrder().join(",")}; rows of the note: ${row("2/1/Note.noter.html").map((el) => (el.closest(".explorer__open") ? "open notes" : "vault")).join(",")}`);
  const from: [string, () => HTMLElement | undefined][] = [
    ["the note's row", () => row("2/1/Note.noter.html").find((el) => !el.closest(".explorer__open"))],
    ["its Open notes row", () => document.querySelector<HTMLElement>("#sidebar .explorer__open .vault__row--on") ?? undefined],
    ["its page", () => document.querySelector<HTMLElement>("#sidebar .tree__row") ?? undefined],
  ];
  for (const [what, get] of from) {
    for (const at of [0.5]) {
      if (!get()) { t.log(`${what}: no such row`); break; }
      const target = () => row("2/1/0")[0]!;
      const seen = await watchDrag(t, ...pointsIn(get()!, 0.5, target(), at), 700, says);
      await sleep(900);
      const moved = await has("2/1/0/Note.noter.html");
      t.log(`${what} on 0@${at}: ${moved ? "moved" : "NOT moved"}; said ${seen.join(" ; ")}; toast ${toasts()}; ${shown()} | ${lastDrag}`);
      if (!moved) wrong.push(`${what} on 0@${at}`);
      else {
        // Back by its row, to try again.
        await watchDrag(t, ...pointsIn(row("2/1/0/Note.noter.html").find((el) => !el.closest(".explorer__open"))!, 0.5, row("2/1")[0]!, 0.5), 400, says);
        await sleep(700);
        if (!(await has("2/1/Note.noter.html"))) wrong.push(`back out of 0 (${shown()})`);
      }
    }
  }
  for (const at of [0.15, 0.5, 0.85]) {
    const seen = await watchDrag(t, ...pointsIn(row("2/1/0")[0]!, 0.5, row("2")[0]!, at), 700, says);
    await sleep(900);
    const moved = await has("2/0");
    t.log(`0 on 2@${at}: ${moved ? "moved" : "NOT moved"}; said ${seen.join(" ; ")}; toast ${toasts()}; ${shown()} | ${lastDrag}`);
    if (!moved) wrong.push(`0 on 2@${at}`);
    else {
      await watchDrag(t, ...pointsIn(row("2/0")[0]!, 0.5, row("2/1")[0]!, 0.5), 400, says);
      await sleep(700);
      if (!(await has("2/1/0"))) wrong.push(`0 back into 1 (${shown()})`);
    }
  }
  // With a second page, a page is not the note: it stays, and the folder says so while it is held there.
  await t.click(row("2/1/Note.noter.html").find((el) => !el.closest(".explorer__open"))!);
  await newPage(t, "R169 Second");
  const refused = await watchDrag(t, ...pointsIn(pageRow("R169 Second")()!, 0.5, row("2/1/0")[0]!, 0.5), 500, says);
  t.expect(refused.includes("Pages stay in their note"), `says why: ${refused.join(" ; ")}`);
  t.expect(await has("2/1/Note.noter.html"), "the note stays");
  await t.shot("row169");
  t.equal(wrong, [], "not moved");
});
