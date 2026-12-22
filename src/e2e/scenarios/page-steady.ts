/**
 * docs/TASKS.md row 168: the page holds still. It stays scrolled where it
 * was when it is drawn again, another page starts at its top (and a page
 * gone back to is where it was left), a click straight from typing does
 * what it was for, and a dragged block lands where the line said.
 */
import { scenario, sleep, visible, type T } from "../harness";
import { freshParagraph } from "./helpers";
import { choose, freshNote, newPage, openPage, pointIn, pointsIn, watchDrag } from "./rows-explorer";

const doc = () => document.getElementById("doc")!;
const blocks = () => [...document.querySelectorAll<HTMLElement>(".sheet .sheet__blocks > .blk")].filter(visible);
const wordsOf = (el: Element | null | undefined) => (el?.querySelector(".rt")?.textContent ?? "").replace(/\u00a0/g, " ").trim();
const texts = () => blocks().map(wordsOf);
const block = (text: string) => blocks().find((el) => wordsOf(el) === text)!;
const handleOf = (el: HTMLElement) => el.querySelector<HTMLElement>(".blk__handle")!;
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
    await t.hover(block(third).querySelector(".rt")!);
    await t.click(handleOf(block(third)));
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

scenario("Row 168: straight from typing, one click on a tick, a handle, + or the title's button does what it is for", async (t) => {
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
    await typeIn(from());
    await t.hover(plain().querySelector(".rt")!);
    await t.click(handleOf(plain()));
    await sleep(250);
    if (!t.menu()) lost.push(`the handle, from ${name}`);
    await t.escape(1);
    await typeIn(from());
    await t.hover(plain().querySelector(".rt")!);
    await t.click(plain().querySelector<HTMLElement>(".blk__add")!);
    await sleep(250);
    if (!t.menu() && !document.querySelector(".pop, .picker")) lost.push(`+, from ${name}`);
    await t.escape(1);
  }
  t.log(lost.join("; ") || "none lost");
  t.equal(lost, [], "clicks lost");
});

scenario("Row 168: a dragged block lands where the line said, the page scrolled as it was; dropped on itself it stays", async (t) => {
  await longPage(t);
  await scrollTo(400);
  const wrong: string[] = [];
  const seen = blocks().filter((el) => topOf(el) > 250 && topOf(el) < 700).map(wordsOf);
  const drag = async (what: string, onto: string, at: number) => {
    const from = block(what);
    await t.hover(from.querySelector(".rt")!);
    const was = doc().scrollTop;
    const lines = await watchDrag(t, ...pointsIn(handleOf(from), 0.5, block(onto).querySelector<HTMLElement>(".rt")!, at), 500, () => {
      const line = document.querySelector<HTMLElement>(".dnd-line");
      return line && visible(line) ? `line ${topOf(line)}` : "none";
    });
    await sleep(400);
    const order = texts();
    const landed = order.indexOf(what) - order.indexOf(onto);
    const want = what === onto ? 0 : at < 0.5 ? -1 : 1;
    t.log(`${what} on ${onto}@${at}: ${lines}; landed ${landed}; scroll ${was} -> ${doc().scrollTop}`);
    if (landed !== want) wrong.push(`${what} on ${onto}@${at} landed at ${landed}, not ${want}`);
    if (Math.abs(doc().scrollTop - was) > 3) wrong.push(`${what} on ${onto}: scrolled ${was} -> ${doc().scrollTop}`);
  };
  await drag(seen[0]!, seen[3]!, 0.9);
  await drag(seen[4]!, seen[1]!, 0.1);
  await drag(seen[2]!, seen[2]!, 0.5);
  t.equal(wrong, [], "drops gone wrong");
});
