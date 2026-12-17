/**
 * Markdown first: every typing shortcut, typed with real keys in the real
 * app (the rules themselves are unit-tested in shared/mdinput.test.ts).
 */
import { scenario, type T } from "../harness";
import { freshParagraph } from "./helpers";

type Check = (t: T, block: HTMLElement) => void;

function heading(level: number): Check {
  return (t, block) => {
    t.expect(block.matches(".blk--heading"), `a heading block, got ${block.className}`);
    t.expect(block.querySelector(`h${level}`), `a level ${level} heading`);
  };
}

function list(kind: "bullet" | "ordered" | "todo", done = false): Check {
  return (t, block) => {
    t.expect(block.matches(".blk--list"), `a list block, got ${block.className}`);
    const item = block.querySelector(".list__item");
    t.expect(item, "a list item");
    if (kind === "ordered") t.expect(block.querySelector("ol"), "a numbered list");
    if (kind === "bullet") t.expect(block.querySelector("ul") && !block.querySelector("[aria-pressed]"), "a bulleted list");
    if (kind === "todo") {
      const tick = block.querySelector("[aria-pressed]");
      t.expect(tick, "a checkbox");
      t.equal(tick!.getAttribute("aria-pressed"), String(done), "checkbox state");
    }
  };
}

const quote: Check = (t, block) => t.expect(block.matches(".blk--quote"), `a quote block, got ${block.className}`);

/** Each marker, typed at the start of an empty paragraph, then a word. */
const MARKERS: Array<[string, Check]> = [
  ["# ", heading(1)],
  ["## ", heading(2)],
  ["### ", heading(3)],
  ["- ", list("bullet")],
  ["* ", list("bullet")],
  ["+ ", list("bullet")],
  ["1. ", list("ordered")],
  ["1) ", list("ordered")],
  ["[ ] ", list("todo", false)],
  ["[] ", list("todo", false)],
  ["- [ ] ", list("todo", false)],
  ["[x] ", list("todo", true)],
  ["[X] ", list("todo", true)],
  ["- [x] ", list("todo", true)],
  ["> ", quote],
];

for (const [marker, check] of MARKERS) {
  scenario(`Markdown: "${marker.trim()}" + space`, async (t) => {
    await freshParagraph(t);
    await t.type(`${marker}word`);
    await settle(t, (block) => {
      check(t, block);
      t.expect(block.textContent?.includes("word"), "the word typed after the marker is kept");
      t.expect(!block.textContent?.includes(marker.trim()), `the marker "${marker.trim()}" is gone`);
    });
  });
}

/**
 * Runs a check on the block with the caret until it passes (the page
 * redraws a moment after a shortcut), failing with its last reason.
 */
async function settle(t: T, check: (block: HTMLElement) => void, ms = 2500): Promise<void> {
  const started = performance.now();
  for (;;) {
    const block = t.caretBlock();
    try {
      t.expect(block, "the caret in a block");
      check(block!);
      return;
    } catch (error) {
      if (performance.now() - started > ms) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 60));
  }
}

/** The same markers on a later line: after Enter at the end of a paragraph with text. */
for (const [marker, check] of MARKERS) {
  scenario(`Markdown on a second line: "${marker.trim()}" + space`, async (t) => {
    await freshParagraph(t);
    await t.type(`first line\n${marker}word`);
    await settle(t, (block) => {
      check(t, block);
      t.expect(block.textContent?.includes("word"), "the word typed after the marker is kept");
    });
    const blocks = [...document.querySelectorAll(".sheet .blk")].map((el) => el.textContent ?? "");
    t.expect(blocks.some((text) => text.includes("first line")), "the first line is still there");
  });
}

scenario("Markdown: [ ] inside a bulleted item makes it a to-do", async (t) => {
  await freshParagraph(t);
  await t.type("- one\n[ ] two");
  await settle(t, (block) => t.expect(block.querySelector(".list__item [aria-pressed]"), "a checkbox in the list"));
});

scenario("Markdown: Enter after a to-do makes another to-do", async (t) => {
  await freshParagraph(t);
  await t.type("[ ] one\ntwo");
  await settle(t, (block) => t.equal(block.querySelectorAll("[aria-pressed]").length, 2, "two checkboxes"));
});

/** Whole lines that change on Enter. */
const LINES: Array<[string, string, (block: HTMLElement) => boolean]> = [
  ["```", "a code block", (b) => b.matches(".blk--code")],
  ["```python", "a code block", (b) => b.matches(".blk--code")],
  ["---", "a divider", (b) => b.matches(".blk--divider")],
  ["| a | b |", "a table", (b) => b.matches(".blk--table")],
];

for (const [line, what, is] of LINES) {
  scenario(`Markdown: "${line}" + Enter makes ${what}`, async (t) => {
    await freshParagraph(t);
    await t.type(`${line}\n`);
    await t.waitFor(() => [...document.querySelectorAll<HTMLElement>(".sheet .blk")].some(is), 2000, what);
  });
}

/** Inline marks, closed as you type. */
const INLINE: Array<[string, string]> = [
  ["**bold** ", "strong, b"],
  ["*italic* ", "em, i"],
  ["`code` ", "code"],
  ["~~gone~~ ", "s, del, strike"],
  ["==mark== ", "mark"],
];

for (const [typed, selector] of INLINE) {
  scenario(`Markdown: inline ${typed.trim()}`, async (t) => {
    await freshParagraph(t);
    await t.type(`say ${typed}`);
    await settle(t, (block) => t.expect(block.querySelector(selector), `a ${selector} element in ${block.innerHTML}`));
  });
}

scenario("Markdown: clicking a to-do checkbox ticks it", async (t) => {
  await freshParagraph(t);
  await t.type("[ ] task");
  const block = await t.waitFor(() => t.caretBlock(), 2000);
  const tick = block.querySelector<HTMLElement>("[aria-pressed]");
  t.expect(tick, "a checkbox");
  await t.click(tick!);
  await t.waitFor(() => document.querySelector(".list__item--done"), 2000, "the item marked done");
});

scenario("Markdown: a new heading's words show in the sidebar outline", async (t) => {
  await freshParagraph(t);
  await t.type("## Overview of things");
  await t.waitFor(() => [...document.querySelectorAll(".outline__row")].some((row) => row.textContent === "Overview of things") || null, 3000, "the outline row to read the heading");
});
