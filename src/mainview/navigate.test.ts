/**
 * navigate.ts: going to a page or a block of the note in front, and
 * following our own links in read-only markup. Goes through the real
 * reveal.ts, so the result is the page in front.
 */
import { expect, test } from "bun:test";
import { heading, newPage, paragraph } from "../shared/document";
import { doc, ensureHosts, page } from "../../test/helpers/state-group";
import { followHref, goTo } from "./navigate";
import { file, state } from "./state";

ensureHosts();

async function settle(rounds = 6): Promise<void> {
  for (let i = 0; i < rounds; i++) await new Promise((r) => setTimeout(r, 0));
}

const target = heading("Target");
const a = page("A", [paragraph("start")]);
const b = page("B", [paragraph("b"), target]);
file.openDoc(doc([a, b]));

test("goTo a page, a block (its page found from the block), or nothing", async () => {
  state.pageId = a.id;
  goTo(b.id);
  await settle();
  expect(state.pageId).toBe(b.id);

  state.pageId = a.id;
  goTo(null, target.id);
  await settle();
  expect(state.pageId).toBe(b.id);
  expect(state.blockId as string | null).toBe(target.id);

  state.pageId = a.id;
  goTo(null, null);
  await settle();
  expect(state.pageId).toBe(a.id);
});

test("a paragraph never gets a page's id, whatever the time; an older one that has it is still followed as a paragraph", async () => {
  const now = Date.now;
  try {
    // The clock's last five base 36 digits start with g for half an hour in every 17.
    Date.now = () => parseInt("mttg0000", 36);
    expect(newPage("P").id).toStartWith("pgg");
    expect(paragraph("x").id).toStartWith("p0");
  } finally {
    Date.now = now;
  }
  const old = { ...paragraph("old"), id: "pg4uep1702" };
  state.doc.pages[1]!.blocks.push(old);
  expect(followHref("#pg4uep1702")).toBe(true);
  await settle();
  expect(state.blockId as string | null).toBe("pg4uep1702");
});

test("followHref opens #pg… pages and #block ids, and leaves other links alone", async () => {
  state.pageId = a.id;
  expect(followHref(`#${b.id}`)).toBe(true);
  await settle();
  expect(state.pageId).toBe(b.id);

  state.pageId = a.id;
  state.blockId = null;
  expect(followHref(`#${target.id}`)).toBe(true);
  await settle();
  expect(state.blockId as string | null).toBe(target.id);

  expect(followHref("#no-such-block")).toBe(false);
  expect(followHref("https://example.com")).toBe(false);
  expect(followHref(null)).toBe(false);
});
