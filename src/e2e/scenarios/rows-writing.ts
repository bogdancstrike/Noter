/**
 * Writing on the page in the real app (TASKS rows 95, 96, 98): the hint
 * only on a blank page, code blocks that keep their code, a click on
 * blank space that writes there, the arrows across blocks, Esc picking
 * a block and Alt ⇧ ↑ ↓ moving it. Real layout, real keys: what the unit
 * tests (happy-dom, no layout) cannot see.
 */
import { scenario, sleep, visible } from "../harness";
import { freshParagraph } from "./helpers";

const shells = () => [...document.querySelectorAll<HTMLElement>(".sheet .sheet__blocks > .blk")].filter(visible);
const kindOf = (el: HTMLElement) => [...el.classList].find((c) => c.startsWith("blk--") && c !== "blk--on" && c !== "blk--picked")?.slice(5) ?? "";
const words = (el: HTMLElement) => (el.querySelector(".cm-content") ?? el.querySelector(".rt"))?.textContent ?? "";
const hintOf = (field: Element) => getComputedStyle(field, "::before").content;
const caretShell = () => {
  const node = getSelection()?.anchorNode ?? null;
  const el = node instanceof Element ? node : node?.parentElement ?? null;
  return (el ?? document.activeElement)?.closest<HTMLElement>(".sheet__blocks > .blk") ?? null;
};

scenario("Row 96: the 'Write, or press /' hint shows on a blank page only, not on an empty line among others", async (t) => {
  const field = await freshParagraph(t);
  t.expect(/Write, or press/.test(hintOf(field)), `a blank page shows the hint (got ${hintOf(field)})`);
  await t.type("First line\n\nThird line");
  await t.waitFor(() => (shells().length === 3 && words(shells()[2]!).includes("Third")) || null, 3000, "three lines");
  const empty = shells()[1]!.querySelector(".rt")!;
  t.expect(empty.textContent === "", "the middle line is empty");
  t.expect(hintOf(empty) === "none" || hintOf(empty) === "normal", `no hint on an empty line among others (got ${hintOf(empty)})`);
  await t.shot("writing-empty-line-no-hint", { window: true });
});

scenario("Row 95: a second ``` code block keeps the first one's code", async (t) => {
  await freshParagraph(t);
  await t.type("```js\n");
  await t.waitFor(() => (document.activeElement?.closest(".cm-content") ? true : null), 3000, "the caret in the code block");
  await t.type("const first = 1;");
  // ↓ on the last line of a code block that ends the page: a line after it.
  await t.key("Down");
  await t.waitFor(() => (shells().length === 2 && kindOf(shells()[1]!) === "paragraph") || null, 3000, "a line after the code block");
  await t.type("```py\n");
  await t.waitFor(() => (shells().filter((s) => kindOf(s) === "code").length === 2) || null, 3000, "a second code block");
  await t.type("second = 2");
  await sleep(300);
  const codes = shells().filter((s) => kindOf(s) === "code");
  t.expect(words(codes[0]!) === "const first = 1;", `the first code block keeps its code (got "${words(codes[0]!)}")`);
  t.expect(words(codes[1]!) === "second = 2", `the second has its own (got "${words(codes[1]!)}")`);
  await t.shot("writing-two-code-blocks", { window: true });
});

scenario("Row 96: a click above a code block that comes first writes before it", async (t) => {
  await freshParagraph(t);
  await t.type("```js\n");
  await t.waitFor(() => (document.activeElement?.closest(".cm-content") ? true : null), 3000, "the code block");
  await t.type("x();");
  const first = shells()[0]!;
  const box = first.getBoundingClientRect();
  const head = document.querySelector(".sheet .sheet__head")!.getBoundingClientRect();
  await t.click([Math.round(box.left + 120), Math.round((head.bottom + box.top) / 2 + 4)]);
  await t.waitFor(() => (shells().length === 2 && kindOf(shells()[0]!) === "paragraph") || null, 3000, "a new line above the code block");
  await t.type("Before the code");
  await t.waitFor(() => words(shells()[0]!) === "Before the code" || null, 2000, "the words before the code");
  t.expect(words(shells()[1]!) === "x();", "the code block is untouched");
});

scenario("Row 96: ↓ and ↑ run on across lines; Esc picks a line and Alt ⇧ ↑ moves it", async (t) => {
  await freshParagraph(t);
  await t.type("alpha line\nbeta line\ngamma line");
  await t.waitFor(() => shells().length === 3 || null, 3000, "three lines");
  await t.key("Up");
  await t.waitFor(() => (caretShell() === shells()[1] ? true : null), 2000, "↑ to the second line");
  await t.key("Up");
  await t.waitFor(() => (caretShell() === shells()[0] ? true : null), 2000, "↑ to the first line");
  await t.key("Down");
  await t.waitFor(() => (caretShell() === shells()[1] ? true : null), 2000, "↓ back to the second line");
  await t.key("Escape");
  await t.waitFor(() => (document.querySelector(".blk--picked") ? true : null), 2000, "Esc picks the line");
  await t.key("alt+shift+Up");
  await t.waitFor(() => (words(shells()[0]!) === "beta line" ? true : null), 2000, "the picked line moved up");
  await t.key("Return");
  await t.type(" (moved)");
  await t.waitFor(() => (words(shells()[0]!) === "beta line (moved)" ? true : null), 2000, "Enter goes back to writing in it");
  await t.shot("writing-arrows-pick-move", { window: true });
});

scenario("Row 96: Ctrl ⇧ Backspace deletes the block, the caret going to the line before", async (t) => {
  await freshParagraph(t);
  await t.type("keep me\ndrop me");
  await t.waitFor(() => shells().length === 2 || null, 3000, "two lines");
  await t.key("ctrl+shift+BackSpace");
  await t.waitFor(() => (shells().length === 1 && words(shells()[0]!) === "keep me") || null, 2000, "the line deleted");
  t.expect(caretShell() === shells()[0], "the caret in the line before");
});

scenario("Row 101: the handle and + show only for the block under the mouse, not where the caret is, and not while typing", async (t) => {
  await freshParagraph(t);
  await t.type("titlu\nbam bam bam\n\nmore words");
  await t.waitFor(() => shells().length === 4 || null, 3000, "four lines");
  await sleep(200);
  const shown = () => shells().filter((s) => getComputedStyle(s.querySelector(".blk__gutter")!).opacity !== "0");
  t.expect(shown().length === 0, `no handles while typing (shown on ${shown().map(words).join(", ")})`);
  // The caret on the empty line, the mouse over the first: only the first's.
  await t.click(shells()[2]!.querySelector(".rt")!);
  await t.hover(shells()[0]!.querySelector(".rt")!);
  await t.waitFor(() => (shown().length === 1 && shown()[0] === shells()[0] ? true : null), 2000, "only the hovered block's handle");
  await t.type("x");
  await t.waitFor(() => (shown().length === 0 ? true : null), 2000, "typing hides it again");
  await t.shot("writing-gutter-hover-only", { window: true });
});

const popItem = (label: string) => () => {
  const pops = [...document.querySelectorAll<HTMLElement>(".pop")].filter(visible).reverse();
  for (const pop of pops) {
    const found = [...pop.querySelectorAll<HTMLElement>("[role=menuitem]")]
      .filter(visible)
      .find((el) => (el.querySelector(".pop__label")?.textContent ?? el.textContent ?? "").trim() === label);
    if (found) return found;
  }
  return null;
};

scenario("Row 102: Sublime's Edit menu and keys in a code block: F9 sorts, Ctrl K Ctrl U upper-cases, Edit › Convert Case, Edit › Permute Lines", async (t) => {
  await freshParagraph(t);
  await t.type("```\n");
  await t.waitFor(() => (document.activeElement?.closest(".cm-content") ? true : null), 3000, "the caret in the code block");
  await t.type("pear\nApple\nbanana");
  const code = () => shells().find((s) => kindOf(s) === "code")!;
  const lines = () => [...code().querySelectorAll(".cm-line")].map((line) => line.textContent);
  await t.key("F9");
  await t.waitFor(() => lines().join("|") === "Apple|banana|pear" || null, 3000, `F9 sorts the lines (got ${lines().join("|")})`);
  // The caret on "banana": Ctrl K, Ctrl U upper-cases the word at the caret.
  await t.key("ctrl+Home");
  await t.key("Down");
  await t.key("ctrl+k");
  await t.key("ctrl+u");
  await t.waitFor(() => lines()[1] === "BANANA" || null, 3000, `Ctrl K Ctrl U upper-cases the word (got ${lines().join("|")})`);
  // The menu: Edit › Convert Case › snake_case, on the same word.
  await t.click(await t.waitFor(() => [...document.querySelectorAll<HTMLElement>(".tb__item")].find((el) => el.textContent?.trim() === "Edit") ?? null, 2000, "the Edit menu"));
  await t.click(await t.waitFor(popItem("Convert Case"), 2000, "Edit › Convert Case"));
  await t.waitFor(popItem("kebab-case"), 2000, "the case submenu");
  await t.shot("edit-menu-convert-case", { window: true });
  await t.click(popItem("Title Case")()!);
  await t.waitFor(() => lines()[1] === "Banana" || null, 3000, `Edit › Convert Case › Title Case (got ${lines().join("|")})`);
  // Edit › Permute Lines › Reverse, on the whole block.
  await t.click(await t.waitFor(() => [...document.querySelectorAll<HTMLElement>(".tb__item")].find((el) => el.textContent?.trim() === "Edit") ?? null, 2000, "the Edit menu"));
  await t.click(await t.waitFor(popItem("Permute Lines"), 2000, "Edit › Permute Lines"));
  await t.click(await t.waitFor(popItem("Reverse"), 2000, "Reverse"));
  await t.waitFor(() => lines().join("|") === "pear|Banana|Apple" || null, 3000, `Permute Lines › Reverse (got ${lines().join("|")})`);
  await t.shot("edit-menu-after", { window: true });
});

scenario("Row 102: in ordinary text, Edit › Convert Case › Upper Case changes the selected words", async (t) => {
  const field = await freshParagraph(t);
  await t.type("make me loud");
  await t.key("ctrl+a");
  await t.click(await t.waitFor(() => [...document.querySelectorAll<HTMLElement>(".tb__item")].find((el) => el.textContent?.trim() === "Edit") ?? null, 2000, "the Edit menu"));
  const html = popItem("Copy as HTML")();
  t.expect(html?.getAttribute("aria-disabled") === "true", "Copy as HTML is greyed outside code");
  await t.click(await t.waitFor(popItem("Convert Case"), 2000, "Edit › Convert Case"));
  await t.click(await t.waitFor(popItem("Upper Case"), 2000, "Upper Case"));
  await t.waitFor(() => field.textContent === "MAKE ME LOUD" || null, 3000, `the words upper-cased (got "${field.textContent}")`);
});

scenario("Row 103: a drag from the first list item to the last picks every item; Ctrl C copies them, Delete removes them", async (t) => {
  await freshParagraph(t);
  await t.type("- one\ntwo\nthree\n\nafter");
  const list = await t.waitFor(() => shells().find((s) => kindOf(s) === "list" && s.querySelectorAll("[data-item]").length === 3) ?? null, 3000, "a list of three");
  const items = [...list.querySelectorAll<HTMLElement>("[data-item]")];
  const a = items[0]!.getBoundingClientRect();
  const c = items[2]!.getBoundingClientRect();
  await t.drag([Math.round(a.left + 4), Math.round(a.top + a.height / 2)], [Math.round(c.left + 30), Math.round(c.top + c.height / 2)]);
  await t.waitFor(() => list.querySelectorAll(".list__item--picked").length === 3 || null, 3000, `all three items picked (got ${list.querySelectorAll(".list__item--picked").length})`);
  await t.shot("list-items-picked", { window: true });
  t.log(`focus before Delete: ${document.activeElement?.tagName}.${document.activeElement?.className}`);
  await t.key("Delete");
  await t.waitFor(() => !shells().some((s) => kindOf(s) === "list") || null, 3000, "the list gone with its items");
  t.expect(shells().some((s) => words(s) === "after"), "the line after the list stays");
});

scenario("Row 103: a drag on the page's blank margin draws a box that picks the blocks it crosses", async (t) => {
  await freshParagraph(t);
  await t.type("first\nsecond\nthird");
  await t.waitFor(() => shells().length === 3 || null, 3000, "three lines");
  const one = shells()[0]!.getBoundingClientRect();
  const three = shells()[2]!.getBoundingClientRect();
  // The blank space to the left of the text column.
  // The page's own blank margin, beside the text column.
  const sheet = document.querySelector<HTMLElement>(".sheet")!.getBoundingClientRect();
  const x = one.left - sheet.left > 40 ? Math.round((sheet.left + one.left) / 2) : Math.round((one.right + sheet.right) / 2);
  const under = document.elementFromPoint(x, Math.round(one.top + 4));
  t.log(`under the press: ${under?.tagName}.${under?.className} sheet=${!!under?.closest(".sheet")} one.left=${one.left}`);
  await t.drag([x, Math.round(one.top + 4)], [x + 20, Math.round(three.bottom - 4)]);
  await t.waitFor(() => shells().filter((s) => s.classList.contains("blk--picked")).length === 3 || null, 3000, `the three lines picked (got ${shells().filter((s) => s.classList.contains("blk--picked")).length})`);
  t.expect(!document.querySelector(".lasso"), "the box is gone after the drag");
  await t.shot("lasso-picked", { window: true });
});
