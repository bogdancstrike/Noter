/**
 * Nothing runs while nothing happens (docs/adr/0002-low-resource-use.md,
 * rules 1 and 2), counted in the real app: the frames asked for by a page
 * left alone, by a page with comments at each width around where its margin
 * folds, by a shown canvas page; and the diagrams drawn when a line changes.
 */
import { scenario, sleep, visible, type T } from "../harness";
import { freshParagraph } from "./helpers";
import { choose, menuItem } from "./rows-explorer";

const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)].filter(visible);
const doc = () => document.getElementById("doc")!;

/** The animation frames `window` was asked for in `ms`. */
async function framesIn(ms: number, on: Window = window): Promise<number> {
  const real = on.requestAnimationFrame;
  let asked = 0;
  on.requestAnimationFrame = (run) => {
    asked += 1;
    return real.call(on, run);
  };
  await sleep(ms);
  on.requestAnimationFrame = real;
  return asked;
}

scenario("At rest: a page left alone asks for no frame", async (t) => {
  await freshParagraph(t);
  await t.type("A page nobody touches");
  await sleep(1500);
  t.equal(await framesIn(3000), 0, "frames in 3 s");
});

scenario("At rest: a page with comments asks for no frame at any width from 900 to 940 px", async (t) => {
  const field = await freshParagraph(t);
  // Long enough to be taller beside the margin than without it.
  const words = "Ship the release on Friday, once the notes are written and everyone has read them twice. ".repeat(5).trim();
  await t.type(words);
  await t.waitFor(() => field.textContent === words || null, 8000, "all of it typed");
  await t.doubleClick(field);
  await t.key("ctrl+alt+m");
  await t.waitFor(".cmt-input", 3000);
  await t.type("Which Friday?");
  await t.key("ctrl+Return");
  await t.waitFor("article.cmt-card", 3000);
  await sleep(500);
  const el = doc();
  const loud: string[] = [];
  try {
    const heightAt = async (width: number) => {
      el.style.width = `${width}px`;
      await sleep(200);
      return el.querySelector(".sheet")!.getBoundingClientRect().height;
    };
    const narrow = await heightAt(890);
    const spare = el.scrollHeight - narrow;
    const wide = await heightAt(960);
    // Tall enough for the page without the margin, not for the page beside it: where the scrollbar decides.
    for (const share of [0.25, 0.5, 0.75]) {
      el.style.height = `${Math.round(Math.min(narrow, wide) + Math.abs(wide - narrow) * share + Math.max(0, spare > 150 ? 0 : spare))}px`;
      for (let width = 900; width <= 940; width += 1) {
        el.style.width = `${width}px`;
        await sleep(60);
        const frames = await framesIn(250);
        if (frames) loud.push(`${width}@${share}: ${frames}`);
      }
    }
    t.log(`sheet ${Math.round(narrow)} px narrow, ${Math.round(wide)} px wide; loud: ${loud.join(", ") || "none"}`);
  } finally {
    el.style.width = "";
    el.style.height = "";
  }
  t.equal(loud, [], "widths that never rest");
});

scenario("At rest: a shown canvas page asks for no frame, and its frame still follows the document area", async (t) => {
  await freshParagraph(t);
  await t.click("[aria-label='Add']");
  await t.waitFor(() => t.menu(), 2000, "the + menu");
  await t.click(await t.waitFor(menuItem("Drawing"), 2000, "Drawing"));
  await sleep(500);
  await t.key("Return");
  const frame = (await t.waitFor("iframe.canvas-frame", 10000)) as HTMLIFrameElement;
  await sleep(4000);
  const here = await framesIn(3000);
  const inside = await framesIn(3000, frame.contentWindow!);
  t.log(`frames in 3 s: ${here} in the window, ${inside} in the canvas`);
  const over = () => {
    const a = frame.getBoundingClientRect();
    const b = document.querySelector(".canvas-page")!.getBoundingClientRect();
    return Math.abs(a.left - b.left) + Math.abs(a.top - b.top) + Math.abs(a.width - b.width) + Math.abs(a.height - b.height) < 1;
  };
  t.expect(over(), "the canvas lies over its page");
  const before = doc().getBoundingClientRect().width;
  // The keyboard is the canvas's own until something else is clicked.
  await t.click([Math.round(innerWidth / 2), innerHeight - 6]);
  await t.key("ctrl+backslash");
  await t.waitFor(() => doc().getBoundingClientRect().width !== before || null, 3000, "the sidebar gone");
  await sleep(500);
  t.expect(over(), "and still does with the sidebar hidden");
  await t.shot("rest-canvas-page", { window: true });
  await t.key("ctrl+backslash");
  await sleep(500);
  t.expect(over(), "and with it back");
  t.equal([here, inside], [0, 0], "frames asked for by the window and by the canvas");
});

scenario("At rest: Enter, Ctrl Z and a pick on a page with three diagrams draw none of them again", async (t) => {
  await freshParagraph(t);
  const drawn = () => all("#doc .mmd__out svg").length;
  for (let count = 1; count <= 3; count += 1) {
    await t.type("/Mermaid diagram");
    await sleep(350);
    await t.key("Return");
    await t.waitFor(() => drawn() === count || null, 12000, `diagram ${count}`);
    // A line below it, for the next one.
    await t.click(".sheet__add");
    await t.waitFor(() => t.menu(), 2000, "the picker");
    await choose(t, "Text");
    await sleep(300);
  }
  await sleep(1000);
  const mermaid = (window as unknown as { mermaid: { render: (...args: unknown[]) => unknown } }).mermaid;
  const real = mermaid.render;
  let renders = 0;
  mermaid.render = (...args) => {
    renders += 1;
    return real.apply(mermaid, args);
  };
  try {
    await t.type("a line");
    await t.key("Return");
    await t.type("and another");
    await t.key("Return");
    await sleep(700);
    await t.key("ctrl+z");
    await sleep(700);
    t.log(`${drawn()} diagrams on the page, ${renders} drawn again`);
  } finally {
    mermaid.render = real;
  }
  t.equal(drawn(), 3, "diagrams still shown");
  t.equal(renders, 0, "diagrams drawn again");
});
