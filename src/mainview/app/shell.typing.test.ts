/**
 * What a key costs in the window around the page (docs/adr/0002, rules 1
 * and 3): counted, not timed.
 */
import { beforeAll, beforeEach, expect, test } from "bun:test";
import { $, $$, backend, boot, click, settle, until } from "../../../test/app";
import { closeMenus, resetShell } from "../../../test/helpers/shell";
import { framesAfter } from "../../../test/helpers/work";
import { emptyDoc, newPage, paragraph } from "../../shared/document";
import { toast } from "../dom";
import { activeNote, file, tabs, typed } from "../state";

beforeAll(boot);
beforeEach(resetShell);

/** How often `root` is filled again while `run` runs. */
async function redraws(root: HTMLElement, run: () => Promise<void>): Promise<number> {
  const real = root.replaceChildren;
  let count = 0;
  root.replaceChildren = function (...nodes) {
    count += 1;
    real.apply(this, nodes);
  };
  try {
    await run();
    return count;
  } finally {
    root.replaceChildren = real;
  }
}
const counts = () => $('#statusbar [data-status="core.counts"]').textContent!;

test("ten keys in a note of 200 pages: no words counted before the pause, once after; the bars drawn at most once each", async () => {
  const doc = emptyDoc("Long");
  doc.pages = Array.from({ length: 200 }, (_, at) => newPage(`Page ${at}`, [paragraph("one two three")]));
  await file.new();
  file.openDoc(doc);
  await settle();
  expect(counts()).toContain("600 words");
  const first = activeNote().doc.pages[0]!.blocks[0] as { html: string };
  let shown: string[] = [];
  const keys = async () => {
    for (let at = 0; at < 10; at += 1) {
      first.html += ` w${at}`;
      typed();
      shown.push(counts());
    }
  };
  const titles = await redraws($("#titlebar"), async () => void (await redraws($("#tabs"), keys).then((tabbar) => expect(tabbar).toBeLessThanOrEqual(1))));
  expect(titles).toBe(1); // unsaved now
  expect($$(".tb__dirty")).toHaveLength(1);
  expect(new Set(shown).size).toBe(1);
  expect(shown[0]).toContain("600 words");
  const after = await redraws($("#titlebar"), async () => void (await until(() => counts().includes("610 words"))));
  expect(after).toBe(1);
  shown = [];
  expect(await redraws($("#titlebar"), keys)).toBe(0);
});

test("another note in front during the pause shows its own count", async () => {
  file.openDoc(Object.assign(emptyDoc("A"), { pages: [newPage("A", [paragraph("one two")])] }));
  const a = activeNote();
  file.openDoc(Object.assign(emptyDoc("B"), { pages: [newPage("B", [paragraph("one two three four")])] }));
  typed();
  tabs.select(a.id);
  expect(counts()).toContain("2 words");
});

test("a menu of the bar asks for no frames while it is open, and its button is marked until it closes", async () => {
  const button = $("#tb-menu-file");
  const frames = await framesAfter(() => click(button));
  expect(frames).toBeLessThanOrEqual(2);
  expect(button.classList.contains("is-open")).toBe(true);
  expect(button.getAttribute("aria-expanded")).toBe("true");
  closeMenus();
  await settle();
  expect(button.classList.contains("is-open")).toBe(false);
  // Another menu opened from an open one: only it is marked.
  click($("#tb-menu-file"));
  click($("#tb-menu-edit"));
  expect($$(".tb__item.is-open").map((el) => el.id)).toEqual(["tb-menu-edit"]);
  closeMenus();
  expect(backend).toBeTruthy();
});

test("messages are read out: a live region that was there before them, and errors at once", () => {
  const region = $("#toasts");
  expect(region.getAttribute("aria-live")).toBe("polite");
  expect(region.getAttribute("aria-atomic")).toBe("false");
  toast("Saved", "ok");
  toast("Not saved", "error");
  expect($$(".toast", region).map((el) => el.getAttribute("role"))).toEqual([null, "alert"]);
});
