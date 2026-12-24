/**
 * docs/TASKS.md row 168: the page holds still. It stays scrolled where it
 * was when it is drawn again, another page starts at its top (and a page
 * gone back to is where it was left), and a click straight from typing does
 * what it was for. Row 176: nothing stands beside a line, whatever is
 * pointed at or clicked, and the words stay where they are.
 */
import { scenario, sleep, visible, type T } from "../harness";
import { freshParagraph, rightClickBeside } from "./helpers";
import { choose, freshNote, newPage, openPage } from "./rows-explorer";

const doc = () => document.getElementById("doc")!;
const blocks = () => [...document.querySelectorAll<HTMLElement>(".sheet .sheet__blocks > .blk")].filter(visible);
const wordsOf = (el: Element | null | undefined) => (el?.querySelector(".rt")?.textContent ?? "").replace(/\u00a0/g, " ").trim();
const texts = () => blocks().map(wordsOf);
const block = (text: string) => blocks().find((el) => wordsOf(el) === text)!;
const topOf = (el: Element) => Math.round(el.getBoundingClientRect().top);

async function longPage(t: T, count = 45): Promise<void> {
  await freshParagraph(t);
  await t.type(Array.from({ length: count }, (_, i) => `line ${i + 1}`).join("\n"));
  await t.waitFor(() => blocks().length === count || null, 8000, `${count} lines`);
}
async function scrollTo(top: number): Promise<void> {
  doc().scrollTop = top;
  await sleep(200);
}

scenario("Row 168: the page stays scrolled where it is when a block changes, is moved, deleted or undone", async (t) => {
  await longPage(t);
  await scrollTo(400);
  const jumps: string[] = [];
  const steady = async (what: string, watch: string, run: () => Promise<void>) => {
    const was = [doc().scrollTop, topOf(block(watch))];
    await run();
    await sleep(350);
    const now = [doc().scrollTop, topOf(block(watch))];
    if (Math.abs(now[1]! - was[1]!) > 45) jumps.push(`${what}: scrolled ${was[0]} -> ${now[0]}, "${watch}" at ${was[1]} -> ${now[1]}`);
  };
  const some = blocks().filter((el) => topOf(el) > 300 && topOf(el) < 600).map(wordsOf);
  const [first, second, third] = some as [string, string, string];
  await steady("a click", first, () => t.click(block(second)));
  await steady("Alt Shift Down", first, () => t.key("alt+shift+Down"));
  await steady("Ctrl Z", first, () => t.key("ctrl+z"));
  await steady("Esc, picked", first, () => t.key("Escape"));
  await steady("Delete", first, () => t.key("Delete"));
  await steady("Ctrl Z of the delete", first, () => t.key("ctrl+z"));
  await steady("Turn into", first, async () => {
    await rightClickBeside(t, block(third));
    await t.waitFor(() => t.menu(), 2000, "the block's menu");
    await choose(t, "Duplicate");
  });
  t.log(jumps.join("; ") || "no jumps");
  t.equal(jumps, [], "jumps");
});

scenario("Row 168: another page opens at its top; back on the first, it is where it was left", async (t) => {
  await freshNote(t);
  await newPage(t, "R168 Long");
  await openPage(t, "R168 Long");
  await t.click(document.querySelector<HTMLElement>(".sheet .rt[contenteditable]:not(.sheet__title)")!);
  await t.type(Array.from({ length: 45 }, (_, i) => `long ${i + 1}`).join("\n"));
  // A click can overtake keys still on their way.
  await t.waitFor(() => texts().at(-1) === "long 45" || null, 8000, "the long page typed");
  await newPage(t, "R168 Other");
  await t.click(document.querySelector<HTMLElement>(".sheet .rt[contenteditable]:not(.sheet__title)")!);
  await t.type(Array.from({ length: 45 }, (_, i) => `other ${i + 1}`).join("\n"));
  await t.waitFor(() => texts().at(-1) === "other 45" || null, 8000, "the other page typed");
  await openPage(t, "R168 Long");
  await sleep(300);
  const opened = doc().scrollTop;
  await scrollTo(300);
  await openPage(t, "R168 Other");
  await sleep(300);
  const other = doc().scrollTop;
  await openPage(t, "R168 Long");
  await sleep(300);
  t.log(`opened at ${opened}, the other at ${other}, back at ${doc().scrollTop}`);
  t.equal(other === 300, false, "the other page takes the first one's scroll");
  t.expect(Math.abs(doc().scrollTop - 300) < 3, `back where it was left (at ${doc().scrollTop})`);
});

scenario("Row 168: straight from typing, one click on a tick does what it is for", async (t) => {
  await freshParagraph(t);
  await t.type("[] tick me\n");
  await t.key("Enter");
  await t.type("plain words");
  await sleep(300);
  const lost: string[] = [];
  const typeIn = async (el: HTMLElement) => {
    await t.click(el);
    await t.key("End");
    await t.type(" more");
  };
  const plain = () => blocks().find((el) => wordsOf(el).startsWith("plain"))!;
  const title = () => document.querySelector<HTMLElement>(".sheet__title")!;
  for (const from of [() => plain().querySelector<HTMLElement>(".rt")!, title]) {
    const name = from === title ? "the title" : "a line";
    await typeIn(from());
    const box = document.querySelector<HTMLElement>(".sheet .list__item button, .sheet .list__item input")!;
    const before = document.querySelector(".sheet .list__item")!.outerHTML.replace(/>[^<]*</g, "><");
    await t.click(box);
    await sleep(250);
    if (document.querySelector(".sheet .list__item")!.outerHTML.replace(/>[^<]*</g, "><") === before) lost.push(`the tick, from ${name}`);
  }
  t.log(lost.join("; ") || "none lost");
  t.equal(lost, [], "clicks lost");
});

/** What of a block can be seen past its words' left and right edge, and where its first words start. */
function beside(blk: HTMLElement): { controls: string[]; words: number } {
  const body = blk.querySelector<HTMLElement>(".blk__body")!.getBoundingClientRect();
  const controls: string[] = [];
  for (const el of document.querySelectorAll<HTMLElement>("#doc .sheet button, #doc .sheet [draggable=true]")) {
    const box = el.getBoundingClientRect();
    if (!box.width || !box.height || box.bottom < body.top || box.top > body.bottom) continue;
    if (box.left >= body.left - 1 && box.right <= body.right + 1) continue;
    let opacity = 1;
    for (let at: HTMLElement | null = el; at; at = at.parentElement) opacity *= Number(getComputedStyle(at).opacity);
    if (opacity > 0) controls.push(el.className || el.tagName);
  }
  const words = blk.querySelector<HTMLElement>(".rt, .cm-content, img, svg") ?? blk;
  return { controls, words: Math.round(words.getBoundingClientRect().left * 10) / 10 };
}

scenario("Row 176: nothing appears beside a line of any kind on hover or click, and its words do not move", async (t) => {
  await freshParagraph(t);
  await t.type("A plain line of words");
  for (const name of ["Heading 1", "Bulleted list", "To-do list", "Quote", "Table", "Code", "Mermaid diagram", "Image", "Divider"]) {
    await t.click(".sheet__add");
    await t.waitFor(() => t.menu(), 2000, "the picker");
    await t.type(name);
    await sleep(150);
    await t.key("Return");
    await sleep(500);
    if (!/Mermaid|Image|Divider/.test(name)) await t.type(`${name} words`);
    await sleep(100);
  }
  await sleep(1500);
  await t.escape(2);
  const kinds = blocks().map((el) => /blk--(\w+)/.exec(el.className)![1]!);
  t.log(kinds.join(", "));
  t.expect(blocks().length >= 10, `every kind is on the page (${blocks().length})`);
  const wrong: string[] = [];
  for (const [index, kind] of kinds.entries()) {
    const at = () => blocks()[index]!;
    at().scrollIntoView({ block: "center" });
    await sleep(150);
    const before = beside(at()).words;
    const spot = () => at().querySelector<HTMLElement>(".rt, .cm-content") ?? at();
    for (const [what, run] of [["hovered", () => t.hover(spot())], ["clicked", () => t.click(spot())]] as const) {
      await run();
      await sleep(250);
      const now = beside(at());
      if (now.controls.length) wrong.push(`${kind} ${what}: ${now.controls.join(", ")}`);
      if (now.words !== before) wrong.push(`${kind} ${what}: words from ${before} to ${now.words}`);
    }
    await t.escape(1);
  }
  const theme = document.documentElement.dataset.theme;
  const el = doc();
  try {
    document.body.classList.add("page-paper");
    await sleep(200);
    const line = blocks()[0]!.querySelector(".rt")!.getBoundingClientRect().left - el.querySelector(".sheet")!.getBoundingClientRect().left;
    t.equal(Math.round(line), 48, "the words' distance from the paper's edge");
    await t.click(blocks()[0]!.querySelector<HTMLElement>(".rt")!);
    for (const shown of ["light", "dark"]) {
      document.documentElement.dataset.theme = shown;
      for (const paper of [true, false]) {
        document.body.classList.toggle("page-paper", paper);
        for (const [where, top] of [["top", 0], ["foot", 1e6]] as const) {
          el.scrollTop = top;
          await sleep(250);
          await t.shot(`row176-${shown}-${paper ? "paper" : "wide"}-${where}`, { window: true });
        }
      }
      el.style.width = "440px";
      el.scrollTop = 0;
      await sleep(300);
      await t.shot(`row176-${shown}-narrow`, { window: true });
      el.style.width = "";
    }
  } finally {
    document.documentElement.dataset.theme = theme;
    document.body.classList.remove("page-paper");
    el.style.width = "";
  }
  t.equal(wrong, [], "beside a line");
});

scenario("Row 176: blocks by keyboard alone: three picked, moved, their menu, deleted, undone; the focus stays on them", async (t) => {
  await freshParagraph(t);
  await t.type("one\ntwo\nthree\nfour");
  await t.waitFor(() => blocks().length === 4 || null, 3000, "four lines");
  const focused = () => wordsOf(document.activeElement?.closest(".blk"));
  await t.key("Escape");
  await t.waitFor(() => focused() === "four" || null, 2000, "the picked block has the focus");
  await t.key("shift+Up");
  await t.key("shift+Up");
  await t.waitFor(() => focused() === "two" || null, 2000, "the last block reached has it");
  t.log(document.activeElement?.getAttribute("aria-label") ?? "");
  await t.shot("row176-picked", { window: true });
  await t.key("alt+shift+Up");
  await t.waitFor(() => texts().join() === "two,three,four,one" || null, 2000, `moved (${texts().join()})`);
  await t.key("shift+F10");
  await t.waitFor(() => t.menu(), 2000, "the picked blocks' menu");
  await t.shot("row176-menu", { window: true });
  await choose(t, "Delete 3 blocks");
  await t.waitFor(() => texts().join() === "one" || null, 2000, `deleted (${texts().join()})`);
  await t.key("ctrl+z");
  await t.key("ctrl+z");
  await t.waitFor(() => texts().join() === "one,two,three,four" || null, 2000, `undone (${texts().join()})`);
  // In a line, the text's menu, by the caret.
  const line = blocks()[1]!.querySelector<HTMLElement>(".rt")!;
  await t.click(line);
  await t.key("Menu");
  const pop = await t.waitFor(() => t.menu(), 2000, "the text menu");
  t.expect(Math.abs(pop.getBoundingClientRect().top - line.getBoundingClientRect().bottom) < 40, "under the line");
  await t.escape(1);
});
