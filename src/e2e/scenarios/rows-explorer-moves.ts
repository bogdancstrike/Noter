/**
 * docs/TASKS.md row 161: making and moving things in the explorer is
 * simple and reliable — top-level directories, pages and folders in one
 * click, named in place; drag and drop into, out to the top level and
 * between rows, refused with a reason where it can't go, called off with
 * Esc; Move to… with a searchable list; Ctrl X / Ctrl V; Undo. Proven in
 * the real app with real input (helpers from rows-explorer.ts).
 */
import { scenario, sleep, visible, type T } from "../harness";
import {
  choose,
  command,
  freshNote,
  levelOf,
  markerState,
  newDirectory,
  newPage,
  openPage,
  pageOrder,
  pageRow,
  pageTitle,
  pointIn, pointsIn,
  toastWith,
  until,
  vaultFolder,
  vaultNote,
  vaultRoot,
  vaultRow,
  watchDrag, lastDrag,
} from "./rows-explorer";

/** The rename field a quick "New" leaves in its row: it has the keys and the default name selected; types `name` and Enter. */
async function nameInPlace(t: T, name: string): Promise<void> {
  const input = await t.waitFor(() => [...document.querySelectorAll<HTMLInputElement>("#sidebar input.inline-rename")].find(visible), 4000, "the new row's name field");
  await sleep(150);
  t.expect(document.activeElement === input, "the name field has the keys");
  t.expect(input.selectionStart === 0 && input.selectionEnd === input.value.length, `its default name ("${input.value}") is selected`);
  await t.type(name);
  await t.key("Return");
  await sleep(300);
}

/** The explorer head's button by its accessible name ("New page", "New directory"). */
const headButton = (label: string) => document.querySelector<HTMLElement>(`#sidebar .vault__tools [aria-label="${label}"]`)!;

/** The row of the note in front (in Open notes or the vault). */
const noteRow = () => [...document.querySelectorAll<HTMLElement>("#sidebar .vault__row--on")].find(visible);

/** A visible toast's action button ("Undo", "Keep both"). */
const toastAction = (label: string) => () => [...document.querySelectorAll<HTMLElement>(".toast .toast__action")].find((el) => visible(el) && el.textContent === label);

/** Picks an entry of the open quick pick ("Move to…") by typing and clicking its row. */
async function pickQuick(t: T, typed: string, label: string): Promise<void> {
  await t.waitFor(".cmdp__input", 3000);
  await sleep(150);
  await t.type(typed);
  const row = () => [...document.querySelectorAll<HTMLElement>(".cmdp__row")].find((el) => visible(el) && (el.textContent ?? "").includes(label));
  await t.click(await t.waitFor(row, 3000, `the pick "${label}"`));
  await sleep(300);
}

/** The row `get` finds, scrolled to the middle of the explorer first (a long vault puts it out of sight). */
async function inSight(t: T, get: () => HTMLElement | null | undefined, what: string): Promise<HTMLElement> {
  // A listing that arrives meanwhile redraws the tree and may put the scroll back: until it stays near the middle.
  const middle = (el: HTMLElement) => {
    const box = el.getBoundingClientRect();
    return box.top > window.innerHeight * 0.25 && box.bottom < window.innerHeight * 0.75;
  };
  for (let tries = 0; tries < 8; tries++) {
    const row = await t.waitFor(get, 6000, what);
    if (middle(row)) {
      await sleep(250);
      const still = get();
      if (still && middle(still)) return still;
    }
    row.scrollIntoView({ block: "center" });
    await sleep(300);
  }
  return t.waitFor(get, 2000, what);
}

/** Focuses a row from script (as the keys would) and presses `combo` on it. */
async function keyOn(t: T, row: HTMLElement | undefined, combo: string): Promise<void> {
  t.expect(row, `a row to press ${combo} on`);
  row!.scrollIntoView({ block: "nearest" });
  row!.focus();
  await sleep(80);
  await t.key(combo);
  await sleep(300);
}

scenario("Row 161: a directory or page at the note's top level is one click on its row, named in place; the head's New goes into the open directory", async (t) => {
  await freshNote(t);
  await newDirectory(t, "R161 Dir", "Project");
  await newPage(t, "R161 Inner", "R161 Dir");
  await openPage(t, "R161 Inner");
  const top = levelOf(pageRow("Page 1")());
  t.expect(levelOf(pageRow("R161 Inner")()) === top + 1, "the open page sits inside R161 Dir");

  // The note's row: New directory at the top level, whatever page is open.
  const act = await t.waitFor(() => noteRow()?.querySelector<HTMLElement>('.vault__act[aria-label="New directory at the top level"]'), 3000, "the note row's New directory button");
  await t.click(act);
  await nameInPlace(t, "R161 Top");
  await t.waitFor(pageRow("R161 Top"), 3000, "the directory R161 Top");
  t.equal(levelOf(pageRow("R161 Top")()), top, "R161 Top is at the top level");
  t.expect(pageRow("R161 Top")()!.classList.contains("tree__row--dir"), "it is a directory");
  t.equal(document.querySelector(".tree__row[aria-current=page] .tree__title")?.textContent?.trim(), "R161 Top", "and open");

  // The head's New directory: into the open directory, as its tooltip says.
  t.expect(/in “R161 Top”/.test(headButton("New directory").title), `the head's New directory says where: "${headButton("New directory").title}"`);
  await t.click(headButton("New directory"));
  await nameInPlace(t, "R161 Kid");
  await t.waitFor(pageRow("R161 Kid"), 3000, "the directory R161 Kid");
  t.equal(levelOf(pageRow("R161 Kid")()), top + 1, "R161 Kid is inside the open directory");
  // The head's + › Page goes there too, its menu saying where.
  await t.click(await t.waitFor(pageTitle("R161 Top")));
  await t.click(await t.waitFor('#sidebar .vault__tools [aria-label="Add"]'));
  await t.waitFor(() => [...document.querySelectorAll<HTMLElement>(".pop *")].some((el) => visible(el) && el.textContent === "New in “R161 Top”") || null, 2000, "the + menu saying New in “R161 Top”");
  await t.escape(1);

  // The palette: New page at the top level.
  await command(t, "New page at the top level");
  await nameInPlace(t, "R161 Root page");
  await t.waitFor(pageRow("R161 Root page"), 3000, "the page R161 Root page");
  t.equal(levelOf(pageRow("R161 Root page")()), top, "R161 Root page is at the top level");
  await t.shot("row161-top-level");
});

scenario("Row 161: a folder at the vault's top (its heading) or inside a folder (its row's +) is one click, named in place", async (t) => {
  await t.escape(2);
  const heading = await t.waitFor("#sidebar .explorer__group--vault", 6000);
  const root = vaultRoot();
  t.expect(root, "the vault is listed");
  await t.hover(heading);
  await t.click(heading.querySelector<HTMLElement>('[aria-label^="New folder in"]')!);
  await nameInPlace(t, "R161 Top folder");
  await t.waitFor(vaultRow("R161 Top folder"), 6000, "the folder R161 Top folder");
  t.equal(vaultRow("R161 Top folder")()!.dataset.path, `${root}/R161 Top folder`, "made at the vault's top");
  t.expect((await t.file(`${root}/R161 Top folder`)).isDirectory, "a folder on disk");

  // The folder's own "+": a folder inside it.
  const row = vaultRow("R161 Top folder")()!;
  await t.hover(row);
  await t.click(await t.waitFor(() => vaultRow("R161 Top folder")()?.querySelector<HTMLElement>(".vault__act"), 2000, "the folder's + button"));
  await t.waitFor(() => t.menu(), 2000, "the + menu");
  await choose(t, "New folder");
  await nameInPlace(t, "R161 Sub");
  await t.waitFor(vaultRow("R161 Sub"), 6000, "the folder R161 Sub");
  t.equal(vaultRow("R161 Sub")()!.dataset.path, `${root}/R161 Top folder/R161 Sub`, "made inside R161 Top folder");
  t.expect((await t.file(`${root}/R161 Top folder/R161 Sub`)).isDirectory, "on disk inside it");
  await t.shot("row161-vault-new");
});

scenario("Row 161: a page dragged onto its note's row goes to the top level; into itself is refused with why; Esc calls a drag off; Ctrl Z undoes", async (t) => {
  await freshNote(t);
  await newDirectory(t, "R161D Dir", "Project");
  await newDirectory(t, "R161D Sub", "Module", "R161D Dir");
  await newPage(t, "R161D Leaf", "R161D Sub");
  const top = levelOf(pageRow("Page 1")());
  t.equal(levelOf(pageRow("R161D Leaf")()), top + 2, "R161D Leaf starts two levels in");

  // Onto the note's own row: the top level, and the row says so while held.
  const seen = await watchDrag(t, ...pointsIn(pageRow("R161D Leaf")()!, 0.5, noteRow()!, 0.5), 500, () => noteRow()?.dataset.drop ?? "");
  t.expect(seen.includes("To the top level"), `the note's row says "To the top level": ${seen.join(" ; ")}`);
  // (At the end of the top level; WebKit may scroll the Open notes box under a held drag, so the drop can land as "before" the first page: still the top level.)
  await t.waitFor(() => levelOf(pageRow("R161D Leaf")()) === top || null, 3000, `R161D Leaf at the top level (${pageOrder().join(", ")}; ${lastDrag})`);

  // Ctrl Z with the keys in the tree takes the drag back.
  await keyOn(t, pageRow("R161D Leaf")(), "ctrl+z");
  await t.waitFor(() => levelOf(pageRow("R161D Leaf")()) === top + 2 || null, 3000, "Ctrl Z puts it back inside R161D Sub");

  // A directory into one of its own pages: red, saying why, and nothing moves.
  const before = pageOrder();
  const seenNo = await watchDrag(t, ...pointsIn(pageRow("R161D Dir")()!, 0.5, pageRow("R161D Leaf")()!, 0.5), 400, markerState);
  t.expect(seenNo.some((entry) => /tree-drop--no\|Can't go here — “R161D Dir” can't go inside one of its own pages/.test(entry)), `red, with why: ${seenNo.join(" ; ")}`);
  t.equal(pageOrder(), before, "nothing moved");

  // Esc while dragging calls it off: nothing moves.
  await t.drag(...pointsIn(pageRow("Page 1")()!, 0.5, pageRow("R161D Dir")()!, 0.5), { hold: 500, cancel: true });
  await sleep(500);
  t.equal(pageOrder(), before, "Esc: the drag dropped nothing");
  t.expect(!document.querySelector("#sidebar .tree-drop"), "no marker left behind");
  await t.shot("row161-drag-pages");
});

scenario("Row 161: several picked pages drag together; Move to… takes any directory or the top level; Ctrl X then Ctrl V moves pages; Esc forgets the cut", async (t) => {
  await freshNote(t);
  await newPage(t, "R161M A");
  await newPage(t, "R161M B");
  await newPage(t, "R161M C");
  await newDirectory(t, "R161M Dir", "Project");
  const top = levelOf(pageRow("Page 1")());
  for (const name of ["R161M A", "R161M B", "R161M C", "R161M Dir"]) t.equal(levelOf(pageRow(name)()), top, `${name} at the top level`);

  // Pick A and B; drag A onto the directory: both go in, in order.
  await openPage(t, "R161M A");
  await t.click(await t.waitFor(pageTitle("R161M B")), { mods: ["ctrl"] });
  await t.waitFor(() => pageRow("R161M B")()?.classList.contains("is-selected") || null, 2000, "B picked");
  await t.drag(...pointsIn(pageRow("R161M A")()!, 0.5, pageRow("R161M Dir")()!, 0.5), { hold: 400 });
  await t.waitFor(() => (levelOf(pageRow("R161M A")()) === top + 1 && levelOf(pageRow("R161M B")()) === top + 1) || null, 3000, `A and B inside R161M Dir (${pageOrder().join(", ")})`);
  const order = pageOrder().map((entry) => entry.split("@")[0]);
  t.expect(order.indexOf("R161M A") + 1 === order.indexOf("R161M B"), `in their order: ${order.join(", ")}`);
  await t.escape(2);

  // Move to… from the row's menu: the top level.
  await t.rightClick(await t.waitFor(pageTitle("R161M A")));
  await t.waitFor(() => t.menu(), 2000, "A's menu");
  await choose(t, "Move to…");
  await pickQuick(t, "top level", "The top level");
  await t.waitFor(() => levelOf(pageRow("R161M A")()) === top || null, 3000, `Move to… the top level (${pageOrder().join(", ")})`);
  // …and back into the directory, found by typing.
  await t.rightClick(await t.waitFor(pageTitle("R161M A")));
  await t.waitFor(() => t.menu(), 2000, "A's menu");
  await choose(t, "Move to…");
  await pickQuick(t, "R161M Dir", "R161M Dir");
  await t.waitFor(() => levelOf(pageRow("R161M A")()) === top + 1 || null, 3000, "Move to… R161M Dir");

  // Ctrl X on C, Ctrl V on the directory: inside it.
  await keyOn(t, pageRow("R161M C")(), "ctrl+x");
  t.expect(pageRow("R161M C")()?.classList.contains("is-cut"), "C is marked cut");
  await keyOn(t, pageRow("R161M Dir")(), "ctrl+v");
  await t.waitFor(() => levelOf(pageRow("R161M C")()) === top + 1 || null, 3000, `Ctrl V on the directory puts C inside (${pageOrder().join(", ")})`);
  t.expect(!pageRow("R161M C")()?.classList.contains("is-cut"), "no longer marked cut");
  // Ctrl X on B, Ctrl V on the note's row: the top level.
  await keyOn(t, pageRow("R161M B")(), "ctrl+x");
  await keyOn(t, noteRow(), "ctrl+v");
  await t.waitFor(() => levelOf(pageRow("R161M B")()) === top || null, 3000, `Ctrl V on the note's row puts B at the top level (${pageOrder().join(", ")})`);
  // Esc forgets a cut.
  await keyOn(t, pageRow("R161M C")(), "ctrl+x");
  t.expect(pageRow("R161M C")()?.classList.contains("is-cut"), "C cut again");
  await keyOn(t, pageRow("R161M C")(), "Escape");
  t.expect(!pageRow("R161M C")()?.classList.contains("is-cut"), "Esc forgot the cut");
  await t.shot("row161-move-pages");
});

scenario("Row 161: files and folders: drag into a folder and back to the vault's top on its heading, Undo; never into itself; Move to…; Ctrl X / Ctrl V; Ctrl Z; Keep both", async (t) => {
  await t.escape(2);
  await vaultFolder(t, "R161F A");
  await vaultFolder(t, "R161F B");
  await vaultNote(t, "R161F A", "R161F Note");
  const root = vaultRoot();
  const A = `${root}/R161F A`;
  const exists = async (path: string) => (await t.file(path)).exists;

  // B into A: on disk, and the row under A.
  await inSight(t, vaultRow("R161F A"), "R161F A");
  await t.drag(await t.waitFor(vaultRow("R161F B")), await t.waitFor(vaultRow("R161F A")), { hold: 300 });
  await until(t, () => exists(`${A}/R161F B`), 6000, "R161F B inside R161F A on disk");
  t.expect(!(await exists(`${root}/R161F B`)), "not at the top any more");

  // Back to the top: onto the vault's heading, which says so while held.
  await t.waitFor(() => vaultRow("R161F B")()?.dataset.path === `${A}/R161F B` || null, 6000, "the row under A");
  const moved = await inSight(t, vaultRow("R161F B"), "R161F B under A");
  const heading = await t.waitFor("#sidebar .explorer__group--vault");
  t.expect(visible(heading) && heading.getBoundingClientRect().bottom <= moved.getBoundingClientRect().top, "the vault's heading stays in sight above the scrolled rows");
  const seen = await watchDrag(t, ...pointsIn(moved, 0.5, heading, 0.5), 400, () => document.querySelector<HTMLElement>("#sidebar .explorer__group--vault")?.dataset.drop ?? "");
  t.expect(seen.includes("Move to the top of the vault"), `the heading says where it goes: ${seen.join(" ; ")}; ${lastDrag}`);
  await until(t, () => exists(`${root}/R161F B`), 6000, "R161F B back at the top on disk");

  // Undo on the toast puts it back in A.
  await t.click(await t.waitFor(toastAction("Undo"), 4000, "the move's Undo"));
  await until(t, () => exists(`${A}/R161F B`), 6000, "Undo: R161F B in R161F A again");

  // A folder never goes inside itself: A over B (which is in A) is red with why, and the drop does nothing.
  await t.waitFor(() => vaultRow("R161F B")()?.dataset.path === `${A}/R161F B` || null, 6000, "the row under A");
  await inSight(t, vaultRow("R161F B"), "R161F B");
  const seenNo = await watchDrag(t, ...pointsIn(vaultRow("R161F A")()!, 0.5, vaultRow("R161F B")()!, 0.5), 400, () => vaultRow("R161F B")()?.dataset.drop ?? "");
  t.expect(seenNo.some((entry) => /can't go inside itself/.test(entry)), `red, saying why: ${seenNo.join(" ; ")}`);
  await sleep(500);
  t.expect(await exists(A), "R161F A stays where it was");

  // Move to…: the note into B, picked from a searchable list.
  await t.escape(2);
  await t.rightClick(await inSight(t, vaultRow("R161F Note"), "the note's row"));
  await t.waitFor(() => t.menu(), 2000, "the note's menu");
  await choose(t, "Move to…");
  await pickQuick(t, "R161F B", "R161F B");
  await until(t, () => exists(`${A}/R161F B/R161F Note.noter.html`), 6000, "the note moved into R161F B");
  // The open note follows its file: its tab names the new place.
  await t.waitFor(() => [...document.querySelectorAll<HTMLElement>("#sidebar .vault__row[data-session]")].some((row) => row.title.includes(`${A}/R161F B/R161F Note.noter.html`)) || null, 4000, "the open note's row names its new path");

  // Ctrl X on the note, Ctrl V on R161F A: into A.
  await t.waitFor(vaultRow("R161F Note"), 4000, "the note's row in B");
  await keyOn(t, vaultRow("R161F Note")(), "ctrl+x");
  t.expect(vaultRow("R161F Note")()?.classList.contains("is-cut"), "the note's row is marked cut");
  await keyOn(t, vaultRow("R161F A")(), "ctrl+v");
  await until(t, () => exists(`${A}/R161F Note.noter.html`), 6000, "Ctrl V moved it into R161F A");
  // Ctrl Z on a file row undoes the last move.
  await t.waitFor(vaultRow("R161F A"), 4000);
  await keyOn(t, vaultRow("R161F A")(), "ctrl+z");
  await until(t, () => exists(`${A}/R161F B/R161F Note.noter.html`), 6000, "Ctrl Z put it back in R161F B");
  t.expect(!(await exists(`${A}/R161F Note.noter.html`)), "and not left in A");

  // A name taken: refused, nothing written over, then Keep both.
  await vaultNote(t, "R161F A", "R161F Note");
  const same = () => [...document.querySelectorAll<HTMLElement>(".vault__row[data-path]")].find((el) => visible(el) && el.dataset.path === `${A}/R161F Note.noter.html`);
  const before = (await t.file(`${A}/R161F B/R161F Note.noter.html`)).text;
  await inSight(t, same, "the second R161F Note");
  await t.drag(await t.waitFor(same, 4000, "the second R161F Note"), await t.waitFor(vaultRow("R161F B")), { hold: 300 });
  await t.waitFor(toastWith(/already has something called/), 4000, "a toast refusing to write over it");
  t.equal((await t.file(`${A}/R161F B/R161F Note.noter.html`)).text, before, "the file there is untouched");
  await t.click(await t.waitFor(toastAction("Keep both"), 3000, "Keep both"));
  await until(t, () => exists(`${A}/R161F B/R161F Note 2.noter.html`), 6000, "kept both: R161F Note 2");
  t.equal((await t.file(`${A}/R161F B/R161F Note.noter.html`)).text, before, "the first is still untouched");
  await t.shot("row161-move-files");
});

scenario("Row 161.6: a page goes first into an open directory, out of its parent with Alt Shift ↑, to another open note on its row; Insert adds a page named in place", async (t) => {
  await freshNote(t);
  await newDirectory(t, "R1616 Dir", "Project");
  await newPage(t, "R1616 Kid", "R1616 Dir");
  await newPage(t, "R1616 A");
  const top = levelOf(pageRow("Page 1")());
  const after = (title: string) => {
    const order = pageOrder();
    return order[order.findIndex((entry) => entry.startsWith(`${title}@`)) + 1] ?? "";
  };

  // The bottom of a directory whose pages show: first inside it, the line right under its row.
  const seenFirst = await watchDrag(t, ...pointsIn(await inSight(t, pageRow("R1616 A"), "R1616 A"), 0.5, pageRow("R1616 Dir")()!, 0.9), 400, markerState);
  t.expect(seenFirst.some((entry) => /tree-drop--line\|First in “R1616 Dir”/.test(entry)), `a line saying First in “R1616 Dir”: ${seenFirst.join(" ; ")}`);
  await t.waitFor(() => after("R1616 Dir").startsWith("R1616 A@") || null, 3000, `A first in the directory (${pageOrder().join(", ")})`);
  t.equal(levelOf(pageRow("R1616 A")()), top + 1, "one level in");

  // Alt Shift ↑ on that first sub-page: out of the directory, just before it.
  await keyOn(t, pageRow("R1616 A")(), "alt+shift+Up");
  await t.waitFor(() => (levelOf(pageRow("R1616 A")()) === top && after("R1616 A").startsWith("R1616 Dir@")) || null, 3000, `A out, before the directory (${pageOrder().join(", ")})`);

  // Insert on a row: a page right after it, its name typed in place.
  await keyOn(t, pageRow("R1616 Kid")(), "Insert");
  await nameInPlace(t, "R1616 Inserted");
  await t.waitFor(() => after("R1616 Kid").startsWith("R1616 Inserted@") || null, 3000, `the new page right after Kid (${pageOrder().join(", ")})`);

  // Another open note: a page dropped on its row moves to the end of it.
  const here = document.querySelector<HTMLElement>("#sidebar .explorer__open .vault__row--on")?.dataset.session;
  await t.key("ctrl+n");
  await t.waitFor(() => document.querySelector<HTMLElement>("#sidebar .explorer__open .vault__row--on")?.dataset.session !== here || null, 4000, "a second note");
  const other = document.querySelector<HTMLElement>("#sidebar .explorer__open .vault__row--on")!.dataset.session!;
  await t.click(await t.waitFor(() => document.querySelector<HTMLElement>(`#sidebar .explorer__open .vault__row[data-session="${here}"]`), 3000, "the first note's row"));
  await t.waitFor(pageRow("R1616 A"), 3000, "back on the first note");
  const otherRow = () => document.querySelector<HTMLElement>(`#sidebar .explorer__open .vault__row[data-session="${other}"]`) ?? undefined;
  // The rows may still shift as the pointer goes down after the note switch: what counts is the page really dragged (the faded row).
  const from = await inSight(t, pageRow("R1616 A"), "R1616 A");
  const seenNote = await watchDrag(t, ...pointsIn(from, 0.5, otherRow()!, 0.5), 500, () => `${otherRow()?.dataset.drop ?? ""}|${document.querySelector("#sidebar .tree__row.is-dragged .tree__title")?.textContent?.trim() ?? ""}`);
  t.expect(seenNote.some((entry) => entry.startsWith("Move to ")), `the other note's row says Move to …: ${seenNote.join(" ; ")}; ${lastDrag}`);
  const grabbed = seenNote.map((entry) => entry.split("|")[1]).filter(Boolean).pop() ?? "";
  t.expect(grabbed.startsWith("R1616"), `a page of this note was dragged ("${grabbed}")`);
  await t.waitFor(() => !pageRow(grabbed)() || null, 3000, `${grabbed} gone from this note (${pageOrder().join(", ")})`);
  await t.waitFor(toastWith(new RegExp(`Moved “${grabbed}” to`)), 3000, "the toast saying where it went");
  await t.click(otherRow()!);
  await t.waitFor(pageRow(grabbed), 3000, `${grabbed} in the other note`);
  await t.shot("row161-6-moves");
});

/** The preview while a drag is held: each ghost's words, and whether a row overlaps it once things are still. */
const ghostState = () =>
  [...document.querySelectorAll<HTMLElement>("#sidebar .drop-ghost")].map((el) => `${el.className}|${el.querySelector(".drop-ghost__title")?.textContent}|${el.style.top}`).join(" + ");

/** Holds a drag from one point to another; once it has settled, runs `look`, and a picture is taken. */
async function heldDrag<R>(t: T, from: [number, number], to: [number, number], shot: string, look: () => R): Promise<{ seen: R; changes: string[] }> {
  const drag = t.drag(from, to, { hold: 1800 });
  await t.waitFor(() => ghostState() || null, 6000, "the preview");
  await sleep(700);
  const seen = look();
  // Held still, the preview stays still.
  const changes: string[] = [];
  for (let i = 0; i < 30; i++) {
    const now = ghostState();
    if (changes.at(-1) !== now) changes.push(now);
    await sleep(10);
  }
  await t.shot(shot);
  await drag;
  await sleep(500);
  return { seen, changes };
}

scenario("Row 162: while dragging, rows move apart and the page or file shows where it will land; it lands there", async (t) => {
  await freshNote(t);
  await newDirectory(t, "R162 Dir", "Project");
  await newPage(t, "R162 A", "R162 Dir");
  await newPage(t, "R162 B", "R162 Dir");
  await openPage(t, "Page 1");
  const box = (el: Element) => el.getBoundingClientRect();

  // Page 1 before B: a gap between A and B, the ghost in it.
  const page = await heldDrag(t, pointIn(pageRow("Page 1")()!, 0.5), pointIn(pageRow("R162 B")()!, 0.1), "row162-page", () => {
    const ghost = document.querySelector<HTMLElement>("#sidebar .drop-ghost")!;
    return { text: ghost.textContent!.trim(), top: box(ghost).top, bottom: box(ghost).bottom, a: box(pageRow("R162 A")()!).bottom, b: box(pageRow("R162 B")()!).top, lit: pageRow("R162 Dir")()!.classList.contains("drop-parent") };
  });
  t.equal(page.seen.text, "Page 1", "the ghost is named after the page");
  t.expect(page.seen.top >= page.seen.a - 1 && page.seen.bottom <= page.seen.b + 1, `between A and B, over neither: ${JSON.stringify(page.seen)}`);
  t.expect(page.seen.lit, "the directory it goes in is lit");
  t.equal(page.changes.length, 1, `no flicker while held: ${page.changes.join(" ; ")}`);
  const order = pageOrder().map((entry) => entry.split("@")[0]);
  t.equal(order.indexOf("Page 1"), order.indexOf("R162 A") + 1, `landed after A: ${order.join(", ")}`);
  t.equal(order.indexOf("R162 B"), order.indexOf("Page 1") + 1, "and before B");
  t.expect(!document.querySelector("#sidebar .drop-ghost"), "the preview goes with the drop");
  t.expect([...document.querySelectorAll<HTMLElement>("#sidebar .tree__row")].every((el) => !el.style.transform), "no row left moved");

  // A folder into another.
  await vaultFolder(t, "R162 F");
  const root = vaultRoot();
  await vaultFolder(t, "R162 G");
  await inSight(t, vaultRow("R162 F"), "R162 F");
  const file = await heldDrag(t, pointIn(vaultRow("R162 G")()!, 0.5), pointIn(vaultRow("R162 F")()!, 0.5), "row162-folder", () => {
    const ghost = document.querySelector<HTMLElement>("#sidebar .drop-ghost")!;
    return { text: ghost.textContent!.trim(), top: box(ghost).top, f: box(vaultRow("R162 F")()!).bottom, g: box(vaultRow("R162 G")()!).top, bottom: box(ghost).bottom };
  });
  t.equal(file.seen.text, "R162 G", "the ghost is named after the folder");
  t.expect(file.seen.top >= file.seen.f - 1 && file.seen.bottom <= file.seen.g + 1, `under F, over no row: ${JSON.stringify(file.seen)}`);
  t.equal(file.changes.length, 1, `no flicker while held: ${file.changes.join(" ; ")}`);
  await until(t, async () => (await t.file(`${root}/R162 F/R162 G`)).exists, 6000, "R162 G inside R162 F on disk");
});
