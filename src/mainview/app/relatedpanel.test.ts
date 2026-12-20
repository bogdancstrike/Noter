/**
 * The links panel's content part (pageheader.ts, from the workspace
 * index's `workspaceRelated`): "Related pages" with the words each shares,
 * the places in other notes that name the page's title without a link
 * (in the "Unlinked mentions" group, with Link it, which opens that note
 * there and makes the link), first with the index's answer set by the
 * test, then through the real handler over two open notes.
 */
import { afterEach, beforeAll, expect, test } from "bun:test";
import { $, $$, backend, boot, click, settle, until } from "../../../test/app";
import { escapeMenus, onlyNote } from "../../../test/helpers/explorer";
import { emptyDoc, newPage, paragraph } from "../../../src/shared/document";
import type { WorkspaceRelated } from "../../../src/shared/types";
import { paint, reopenNote, state, tabs } from "../state";

beforeAll(boot);

afterEach(async () => {
  escapeMenus();
  backend.reset();
  await settle();
});

const doc = () => $("#doc");

/** Two open notes: "Garden" (in front) and "Journal", whose Monday page names "Tomatoes" without a link. */
async function twoNotes(): Promise<{ garden: string; journal: string; tomatoes: string; monday: string; peppers: string; block: string }> {
  const garden = emptyDoc("Garden");
  const tomatoes = newPage("Tomatoes", [paragraph("Growing tomatoes needs compost, mulch and steady watering in the greenhouse.")]);
  const peppers = newPage("Peppers", [paragraph("Peppers like compost and mulch; the greenhouse keeps them warm with steady watering.")]);
  garden.pages = [tomatoes, peppers];
  await onlyNote(garden);
  const gardenId = tabs.activeId();
  const journal = emptyDoc("Journal");
  const monday = newPage("Monday", [paragraph("Picked the first tomatoes today, and weeded.")]);
  journal.pages = [monday];
  const other = reopenNote(journal, null, "noter");
  tabs.select(gardenId);
  state.pageId = tomatoes.id;
  paint();
  await settle();
  return { garden: gardenId, journal: other.id, tomatoes: tomatoes.id, monday: monday.id, peppers: peppers.id, block: monday.blocks[0]!.id };
}

test("related pages with their shared words, and a mention in another note linked with Link it", async () => {
  const ids = await twoNotes();
  const journalKey = { path: null, noteId: ids.journal };
  const gardenKey = { path: null, noteId: ids.garden };
  backend.on("workspaceRelated", (): WorkspaceRelated => ({
    truncated: false,
    related: [
      { note: gardenKey, pageId: ids.peppers, title: "Peppers", noteTitle: "Garden", score: 0.62, terms: ["compost", "mulch", "greenhouse"] },
      { note: journalKey, pageId: ids.monday, title: "Monday", noteTitle: "Journal", score: 0.21, terms: ["tomatoes", "picked"] },
    ],
    mentions: [
      { note: journalKey, noteTitle: "Journal", pageId: ids.monday, pageTitle: "Monday", blockId: ids.block, text: "tomatoes", kind: "text", snippet: { before: "Picked the first ", match: "tomatoes", after: " today" } },
      // This note's own: the panel finds those itself.
      { note: gardenKey, noteTitle: "Garden", pageId: ids.peppers, pageTitle: "Peppers", blockId: "x", text: "tomatoes", kind: "text" },
    ],
  }));
  // The page was drawn when the note opened, and its answer cached: drawn again once that is stale, it asks again.
  const realNow = Date.now;
  try {
    Date.now = () => realNow() + 30_000;
    paint();
    await until(() => doc().querySelectorAll(".links__related .links__row").length === 2, 3000, "related rows");
  } finally {
    Date.now = realNow;
  }
  const section = $("section.links", doc());
  expect(section.hidden).toBe(false);
  expect($(".links__related .links__head", section).textContent).toBe("Related pages (2)");
  const rows = $$(".links__related .links__row", section);
  // A page of this note by its title; another note's with the note's.
  expect($(".links__page", rows[0]!).textContent).toBe("Peppers");
  expect($(".links__text", rows[0]!).textContent).toBe("Shares: compost, mulch, greenhouse");
  expect(rows[0]!.title).toContain("62% alike");
  expect($(".links__page", rows[1]!).textContent).toBe("Journal › Monday");

  // The other note's mention joins the Unlinked mentions group.
  const group = $("details.links__more", section);
  expect($("summary", group).textContent).toBe("Unlinked mentions (1)");
  const remote = $(".links__row--remote", group);
  expect(remote.textContent).toContain("Journal › Monday");
  expect(remote.textContent).toContain("Picked the first tomatoes today");

  // A related page shows on click.
  click(rows[0]!);
  await until(() => state.pageId === ids.peppers, 2000, "Peppers shown");
  state.pageId = ids.tomatoes;
  paint();
  await until(() => doc().querySelector(".links__row--remote"), 2000, "the mention again");

  // Link it: Journal comes to the front at the mention, which becomes a [[Garden#Tomatoes]] link.
  click($("button.btn", $(".links__row--remote", doc())));
  await until(() => tabs.activeId() === ids.journal, 2000, "Journal in front");
  await settle();
  const html = (state.doc.pages[0]!.blocks[0] as { html: string }).html;
  expect(html).toBe(`Picked the first <a href="#wiki:${encodeURIComponent("Garden#Tomatoes")}">tomatoes</a> today, and weeded.`);
});

test("through the real index: the other note's mention and the related page are found", async () => {
  const ids = await twoNotes();
  // Asked again once the answer from before Journal opened is stale.
  const realNow = Date.now;
  try {
    Date.now = () => realNow() + 30_000;
    paint();
    await until(() => doc().querySelector(".links__related .links__row") && doc().querySelector(".links__row--remote")?.textContent?.includes("Journal"), 4000, "the index's answer");
  } finally {
    Date.now = realNow;
  }
  const section = $("section.links", doc());
  const related = $$(".links__related .links__row", section).map((row) => $(".links__page", row).textContent);
  expect(related).toContain("Peppers");
  expect($(".links__related .links__text", section).textContent).toContain("compost");
  const remote = $$(".links__row--remote", section).find((row) => row.textContent?.includes("Journal"))!;
  expect(remote.textContent).toContain("Journal › Monday");
  expect(remote.textContent).toContain("Picked the first tomatoes today");
  expect(ids.monday).toBeTruthy();
});
