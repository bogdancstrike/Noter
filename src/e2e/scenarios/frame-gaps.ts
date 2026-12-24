/**
 * Work that once froze the window, timed in it: Markdown full of marks
 * that never close, pasted and read across the vault, and a plan of
 * 1,000 tasks walked by keys. What is measured is what a person feels:
 * the longest the window went without a frame.
 */
import { baseBlock, defaultPrint, newPage } from "../../shared/document";
import { toHtml } from "../../shared/serialize";
import { DOC_VERSION } from "../../shared/types";
import { emptyProject, makeTask } from "../../plugins/planner/project";
import { projectDoc } from "../../plugins/planner/planblock";
import { scenario, sleep, visible, type T } from "../harness";
import { freshParagraph } from "./helpers";
import { openPlan } from "./planner-hands";

const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)].filter(visible);
const count = (items: number) => Array.from({ length: items }, (_, i) => i);

/** Un-fenced C, as pasted from an editor: a bullet makes it Markdown, `__` names open marks that never close. */
export const unfencedC = (lines: number) =>
  `- from simd.c\n\n${count(lines).map((i) => `    __m128i __a${i} = _mm_load_si128((__m128i *)(__p + ${i})); /* __tmp * ${i} */`.trimStart()).join("\n")}\n`;
export const unclosedStars = (kb: number) => `- stars\n\n${"*a ".repeat(Math.ceil((kb * 1024) / 3))}\n`;

/** Watches frames until stopped: the longest gap between two, in ms. */
function watchFrames(): () => number {
  let last = performance.now();
  let worst = 0;
  let going = true;
  const step = () => {
    const now = performance.now();
    worst = Math.max(worst, now - last);
    last = now;
    if (going) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
  return () => {
    going = false;
    return Math.round(Math.max(worst, performance.now() - last));
  };
}

async function during(t: T, what: string, limit: number, run: () => Promise<void>): Promise<void> {
  const stop = watchFrames();
  const started = performance.now();
  await run();
  await sleep(700);
  const gap = stop();
  t.log(`${what}: longest gap between frames ${gap} ms (watched ${Math.round(performance.now() - started)} ms)`);
  if (gap > limit) slow.push(`${what} ${gap} ms`);
}
let slow: string[] = [];

async function copy(t: T, text: string): Promise<void> {
  await t.escape(1);
  const box = document.createElement("textarea");
  box.style.cssText = "position:fixed;left:300px;top:200px;width:300px;height:100px;z-index:99999";
  box.value = text;
  document.body.append(box);
  await t.click(box);
  await t.key("ctrl+a");
  await t.key("ctrl+c");
  await sleep(300);
  box.remove();
}

for (const [name, text, last] of [
  ["200 lines of un-fenced C", unfencedC(200), "__a199"],
  ["100 KB of unclosed *", unclosedStars(100), "*a *a"],
] as const) {
  scenario(`Frames: ${name} pasted into a page never stops the window for 200 ms`, async (t) => {
    slow = [];
    await copy(t, text);
    await freshParagraph(t);
    await during(t, `paste of ${name}`, 200, async () => {
      await t.key("ctrl+v");
      await t.waitFor(() => document.querySelector(".sheet")?.textContent?.includes(last) || null, 20000, "the text on the page");
    });
    await t.shot(`frames-paste-${name.slice(0, 3)}`, { window: true });
    t.equal(slow, [], "longer than 200 ms");
  });
}

scenario("Frames: View › Tasks and a vault-wide base over notes of code-heavy Markdown never stop the window for 200 ms", async (t) => {
  slow = [];
  await t.escape(2);
  for (const i of count(12)) await t.writeFile(`~/Noter/FG/FG code ${i}.md`, `- [ ] FG task ${i}\n\n${unfencedC(200)}`);
  for (const i of count(3)) await t.writeFile(`~/Noter/FG/FG stars ${i}.md`, `- [ ] FG star ${i}\n\n${unclosedStars(100)}`);
  const base = baseBlock();
  base.source = { scope: "vault", pageId: null };
  const doc = { version: DOC_VERSION, title: "FG base", print: defaultPrint(), pages: [newPage("FG base page", [base])] };
  await sleep(2500);
  await during(t, "View › Tasks", 200, async () => {
    await t.click(await t.waitFor("#tb-menu-view", 5000));
    await t.click(await t.waitFor(() => all(".pop [role^=menuitem]").find((el) => el.textContent?.trim().startsWith("Tasks")), 3000, "View › Tasks"));
    await t.waitFor(".view-panel .tasks", 8000);
    await t.waitFor(() => /FG task 11/.test(document.querySelector(".view-panel")?.textContent ?? "") && /FG star 2/.test(document.querySelector(".view-panel")?.textContent ?? ""), 20000, "the tasks of every file");
  });
  await t.shot("frames-tasks", { window: true });
  await t.escape(2);
  await t.writeFile("~/Noter/FG base.noter.html", toHtml(doc));
  await during(t, "a vault-wide base", 200, async () => {
    await t.writeFile("Noter/open.queue", `${await t.home()}/Noter/FG base.noter.html\n`);
    await t.waitFor(() => all(".sheet .base__open").some((el) => /FG code/.test(el.textContent ?? "")), 20000, "the rows of the vault");
  });
  await t.shot("frames-base", { window: true });
  t.equal(slow, [], "longer than 200 ms");
});

/** Milliseconds from an input reaching the page to the frame that shows it. */
async function toFrame(type: "keydown" | "pointerdown", act: () => Promise<void>, shown: () => boolean): Promise<number> {
  let started = 0;
  window.addEventListener(type, () => (started ||= performance.now()), { capture: true, once: true });
  const done = new Promise<number>((resolve, reject) => {
    const until = performance.now() + 8000;
    const look = () => {
      // Drawn in the frame after the one it is first seen in.
      if (started && shown()) requestAnimationFrame(() => resolve(performance.now() - started));
      else if (performance.now() > until) reject(new Error(`nothing shown after ${type}`));
      else requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  await act();
  return done;
}

scenario("Frames: in a plan of 1,000 tasks, arrows and clicks in the sheet are on screen within 200 ms, and it rests when left alone", async (t) => {
  const project = emptyProject("FG thousand", "2026-01-05");
  project.tasks = count(1000).map((i) => {
    const phase = i % 20 === 0;
    return makeTask({ id: `k${i}`, uid: i + 1, name: phase ? `Phase ${i / 20 + 1}` : `Task ${i}`, level: phase ? 1 : 2, duration: phase ? 5 : 1 + (i % 5), start: "2026-01-05", links: phase || i === 1 ? [] : [{ taskId: `k${i % 20 === 1 ? i - 2 : i - 1}`, type: "FS", lag: 0 }] });
  });
  await openPlan(t, "FG thousand", toHtml(projectDoc(project)));
  await sleep(1000);
  const on = () => document.querySelector(".pl-row--on")?.id ?? "";
  const report = (what: string, times: number[]) => {
    const sorted = times.map(Math.round).sort((a, b) => a - b);
    t.log(`${what}: median ${sorted[sorted.length >> 1]} ms, worst ${sorted.at(-1)} ms (${sorted.length} times)`);
    return sorted[sorted.length >> 1]!;
  };
  await t.click('#pl-row-k2 [data-field="name"]');
  await sleep(500);
  const keys: number[] = [];
  for (const i of count(20)) {
    const want = `pl-row-k${3 + i}`;
    keys.push(await toFrame("keydown", () => t.key("Down"), () => on() === want));
    await sleep(60);
  }
  const clicks: number[] = [];
  for (const i of count(10)) {
    const want = `pl-row-k${4 + ((i * 7) % 12)}`;
    if (on() === want) continue;
    const field = document.querySelector(`#${want} [data-field="name"]`)!;
    clicks.push(await toFrame("pointerdown", () => t.click(field), () => on() === want));
    await sleep(60);
  }
  const key = report("1,000 tasks, key to frame", keys);
  const click = report("1,000 tasks, press to frame", clicks);
  await t.shot("frames-thousand", { window: true });
  // At rest: nothing in the planner changes. (Its CPU is read from outside, between these two lines.)
  let changes = 0;
  const watch = new MutationObserver((list) => (changes += list.length));
  watch.observe(document.getElementById("planner")!, { subtree: true, childList: true, attributes: true, characterData: true });
  t.log(`REST begin ${Date.now()}`);
  await sleep(8000);
  t.log(`REST end ${Date.now()}`);
  watch.disconnect();
  t.equal(changes, 0, "redraws while nobody touches it");
  t.expect(key <= 200 && click <= 200, `within 200 ms (keys ${key}, clicks ${click})`);
});
