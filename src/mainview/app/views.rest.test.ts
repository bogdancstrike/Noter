/**
 * The explorer, a base, a card's details and the graph's list at rest
 * (docs/adr/0002-low-resource-use.md, rule 1): drawn, they ask for no
 * more frames.
 */
import { beforeAll, expect, test } from "bun:test";
import { $, $$, boot, byText, click, key, settle } from "../../../test/app";
import { openPages } from "../../../test/helpers/blockviews";
import { idle, installCanvas } from "../../../test/helpers/graph";
import { framesAfter } from "../../../test/helpers/work";
import { baseBlock, newPage, paragraph } from "../../shared/document";
import { addCard, boardBlock } from "../../shared/kanban";
import { closeGraph, openGraph } from "../graphview";
import { paint } from "../state";

beforeAll(boot);
beforeAll(() => void installCanvas());

/** Frames a view may take to draw itself and put the focus right. */
const FEW = 6;

test("the explorer, a base and a board rest once drawn", async () => {
  const board = boardBlock("Board");
  addCard(board, board.columns[0]!.id, "Task");
  await openPages([newPage("Host", [baseBlock({ title: "Index" }), board]), newPage("Child", [paragraph("x")], "content", 1)]);
  await settle();
  expect(await framesAfter(() => paint("sidebar", "doc"))).toBeLessThanOrEqual(FEW);
  const filter = $(".explorer__filter") as HTMLInputElement;
  const typed = async () => {
    filter.value = "chi";
    filter.dispatchEvent(new InputEvent("input", { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 200));
  };
  expect(await framesAfter(typed)).toBeLessThanOrEqual(FEW);
  expect(await framesAfter(() => click($(".kb-card")))).toBeLessThanOrEqual(FEW);
  key("Escape", {}, document.body);
  filter.value = "";
  filter.dispatchEvent(new Event("change"));
});

test("the graph's list rests", async () => {
  openGraph({ scope: "note", mode: "links" });
  // The dots come to rest first: that is the physics, not the list.
  await idle();
  const frames = await framesAfter(() => click(byText("List", "button", $(".graph"))));
  expect(frames).toBeLessThanOrEqual(FEW);
  expect($$(".graph__item").length).toBeGreaterThan(0);
  closeGraph();
});
