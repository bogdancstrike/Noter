/**
 * The explorer over a vault of 3,000 files (docs/adr/0002-low-resource-use.md):
 * the filter answers within a frame or two of the pause in typing, only the
 * rows in sight are in the page, and scrolling never shows an empty tree.
 * Last in index.ts: the vault it writes stays.
 */
import { scenario, sleep, type T } from "../harness";

const FOLDERS = 30;
const EACH = 100;
const rows = () => [...document.querySelectorAll<HTMLElement>('#sidebar [role="treeitem"]')];
const filter = () => document.querySelector<HTMLInputElement>("#sidebar .explorer__filter")!;
const explorer = () => document.querySelector<HTMLElement>("#sidebar .explorer")!;
const pad = (n: number) => String(n).padStart(4, "0");

async function bigVault(t: T): Promise<void> {
  const files = Array.from({ length: FOLDERS * EACH }, (_, i) => i);
  for (let at = 0; at < files.length; at += 60) {
    await Promise.all(files.slice(at, at + 60).map((i) => t.writeFile(`~/Noter/Big ${String(Math.floor(i / EACH)).padStart(2, "0")}/Big note ${pad(i)}.md`, `# Big ${i}\n`)));
  }
}

/** Watches frames while `run` lasts and `after` ms more: the longest gap between two. */
async function longestGap(run: () => Promise<void>, after = 500): Promise<number> {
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
  await run();
  await sleep(after);
  going = false;
  return Math.round(worst);
}

/** Presses `key`; the milliseconds from it reaching the page to the frame that shows its letter, and to the one after which `shown`. */
async function keyToFrame(t: T, key: string, shown: () => boolean): Promise<{ letter: number; result: number }> {
  let down = 0;
  let letter = 0;
  window.addEventListener("keydown", () => (down = performance.now()), { capture: true, once: true });
  document.addEventListener("input", () => requestAnimationFrame(() => setTimeout(() => (letter = performance.now()))), { capture: true, once: true });
  await t.key(key);
  await t.waitFor(() => (letter && shown()) || null, 8000, `the answer to “${key}”`);
  const result = await new Promise<number>((resolve) => requestAnimationFrame(() => setTimeout(() => resolve(performance.now()))));
  return { letter: Math.round(letter - down), result: Math.round(result - down) };
}

scenario("Explorer: a vault of 3,000 files is filtered as one types, keeps the box, and draws only the rows in sight", async (t) => {
  await t.escape(2);
  await bigVault(t);
  await t.waitFor(() => rows().some((row) => row.textContent?.includes("Big 29")) || null, 15000, "the big vault listed");
  await sleep(1500);
  const box = filter();
  await t.click(box);
  const letters: number[] = [];
  const results: number[] = [];
  const typed = "big note";
  const gap = await longestGap(async () => {
    for (let i = 0; i < typed.length; i++) {
      const text = typed.slice(0, i + 1);
      const { letter, result } = await keyToFrame(t, text.at(-1) === " " ? "space" : text.at(-1)!, () => filter().value === text && rows().some((row) => row.textContent?.includes("Big note 0000")));
      letters.push(letter);
      results.push(result);
      await sleep(250);
    }
  });
  t.log(`3,000 files: key to its letter on screen, worst ${Math.max(...letters)} ms (${letters.join(" ")}); to the rows ${results.join(" ")} ms; longest gap between frames ${gap} ms; ${rows().length} rows in the page`);
  t.expect(filter() === box, "the filter is the box that was typed in");
  t.expect(Math.max(...letters) <= 50, `every letter is on screen within 50 ms: ${letters.join(" ")}`);
  t.expect(gap <= 100, `no long pause while typing: ${gap} ms`);
  t.expect(rows().length < 200, `only the rows in sight are in the page: ${rows().length}`);
  await t.shot("big-vault-filter", { window: true });
  const scrolled = await longestGap(async () => {
    const at = box.getBoundingClientRect();
    for (let i = 0; i < 30; i++) await t.click([at.left + 40, at.bottom + 300], { button: "wheelDown" });
  });
  t.log(`scrolled to ${explorer().scrollTop} of ${explorer().scrollHeight}: longest gap ${scrolled} ms`);
  await t.shot("big-vault-scrolled", { window: true });
  t.expect(scrolled <= 100, `scrolling never waits: ${scrolled} ms`);
  const middle = explorer().getBoundingClientRect();
  t.expect(document.elementFromPoint(middle.left + 60, (middle.top + middle.bottom) / 2)?.closest('[role="treeitem"]'), "a row in the middle of the scrolled list");

  // The keyboard walks past what is drawn, to the last row of all.
  await t.click(rows().find((row) => row.getBoundingClientRect().top > middle.top + 100)!.querySelector<HTMLElement>(".vault__label")!);
  await t.key("End");
  const last = await t.waitFor(() => (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('[role="treeitem"]') ?? null, 3000, "the focus on a row");
  const seen = last.getBoundingClientRect();
  t.expect(seen.bottom <= middle.bottom + 1 && seen.top >= middle.top, "End brings the last row in sight");

  // And back up, a row a key: the space drawn above the rows moves below them, the focused row does not.
  const focused = () => (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('#sidebar [role="treeitem"]') ?? null;
  const walked = new Set([focused()!.dataset.key]);
  for (let i = 0; i < 90; i++) {
    await t.key("Up");
    if (!focused()) break;
    walked.add(focused()!.dataset.key);
  }
  t.expect(walked.size > 85, `Up walks row by row and keeps the focus: ${walked.size} rows, then on ${document.activeElement?.tagName}`);
  await t.click(filter());
  await t.key("Escape");
  await t.waitFor(() => !filter().value || null, 2000, "Escape clears the filter");

  // A page's title being typed redraws its own row, not the vault's.
  await t.key("ctrl+n");
  const title = await t.waitFor(() => document.querySelector<HTMLElement>(".sheet__title"), 4000, "the title");
  await t.click(title);
  const vaultRows = [...document.querySelectorAll("#sidebar .vault__row[data-path]")];
  const typing = await longestGap(() => t.type("A title typed over a big vault"));
  t.log(`a title typed: longest gap ${typing} ms`);
  t.expect(typing <= 100, `a title typed never waits: ${typing} ms`);
  t.expect(vaultRows.every((row) => row.isConnected), "the vault's rows stayed");

  // The whole vault's graph as a list: its first rows at once.
  await t.key("ctrl+g");
  const bar = (label: string) => () => [...document.querySelectorAll<HTMLElement>(".graph__bar button")].find((el) => el.textContent?.trim() === label);
  await t.click(await t.waitFor(bar("Vault"), 5000, "the graph's Vault"));
  await t.waitFor(() => Number(/(\d+) pages/.exec(document.querySelector(".graph__count--all")?.textContent ?? "")?.[1]) > 2900 || null, 20000, "the vault's graph");
  await sleep(1500);
  let pressed = 0;
  let listed = 0;
  bar("List")()!.addEventListener("click", () => {
    pressed = performance.now();
    requestAnimationFrame(() => setTimeout(() => (listed = performance.now())));
  }, { capture: true, once: true });
  await t.click(bar("List")()!);
  await t.waitFor(() => listed || null, 10000, "the list drawn");
  const shown = document.querySelectorAll(".graph__item").length;
  t.log(`the graph's list of the vault: ${Math.round(listed - pressed)} ms to its first ${shown} rows`);
  t.expect(listed - pressed < 300, `the list within 300 ms: ${Math.round(listed - pressed)}`);
  t.equal(shown, 200, "rows drawn at once");
  await t.shot("big-vault-graph-list", { window: true });
  await t.click(bar("List")()!);
  await t.escape(1);
});
