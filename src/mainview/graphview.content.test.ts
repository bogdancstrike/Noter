/**
 * The graph's "what pages say" options (shared/kbcontent.ts): Unlinked
 * mentions and Related by content in the Display panel, the strength
 * slider, their lines and count, in the "This note" scope (found in
 * the view over the note) and the Vault scope (asked of the workspace
 * index, through the real handler); the List names them too.
 */
import { afterEach, beforeAll, expect, test } from "bun:test";
import { $, $$, backend, boot, byText, click, settle, type, until } from "../../test/app";
import { ctx, idle, installCanvas } from "../../test/helpers/graph";
import { emptyDoc, newPage, paragraph } from "../shared/document";
import { closeGraph, openGraph } from "./graphview";
import { activeNote, paint, state } from "./state";

beforeAll(async () => {
  installCanvas();
  await boot();
  const doc = emptyDoc("Garden");
  doc.pages = [
    { ...newPage("Tomatoes", [paragraph("Growing tomatoes needs compost, mulch and steady watering in the greenhouse.")]), id: "pgT" },
    { ...newPage("Peppers", [paragraph("Peppers like compost and mulch; the greenhouse keeps them warm with steady watering.")]), id: "pgP" },
    { ...newPage("Diary", [paragraph("Today I planted the peppers beside the shed.")]), id: "pgD" },
    { ...newPage("Taxes", [paragraph("File the quarterly taxes before the deadline; keep the receipts.")]), id: "pgX" },
  ];
  state.doc = doc;
  state.pageId = "pgT";
  activeNote().revision += 1;
  activeNote().dirty = true;
  paint();
  await settle();
  localStorage.removeItem("noter.graph.prefs");
});

afterEach(async () => {
  backend.reset();
  closeGraph();
  await settle();
});

const graph = () => $(".graph");
const count = () => $$(".graph__count", graph())[1]!.textContent ?? "";
const field = (label: string) => byText(label, "label.graph__field", graph()).querySelector("input") as HTMLInputElement;
const stored = () => JSON.parse(localStorage.getItem("noter.graph.prefs") ?? "{}");
const dashes = () => ctx().calls.filter((call) => call.name === "setLineDash").map((call) => JSON.stringify(call.args[0]));

test("This note: Unlinked mentions and Related by content are off until ticked, then drawn and counted", async () => {
  openGraph({ local: false, scope: "note", mode: "links" });
  await idle();
  expect(count()).not.toContain("related");
  expect(count()).not.toContain("unlinked");
  click($('button[aria-controls="graph-display"]'));
  const strength = () => $('input[aria-label="Related strength"]') as HTMLInputElement;
  // The strength shows only with Related on.
  expect(strength().closest("label")!.hidden).toBe(true);

  click(field("Unlinked mentions"));
  await idle();
  expect(stored().unlinked).toBe(true);
  // "Diary" names "Peppers" without a link.
  expect(count()).toContain("1 unlinked mention");

  click(field("Related by content"));
  await idle();
  expect(stored().related).toBe(true);
  expect(strength().closest("label")!.hidden).toBe(false);
  // Tomatoes and Peppers share compost, mulch, greenhouse, steady watering: one line, either way round.
  expect(count()).toContain("1 related");
  ctx().calls.length = 0;
  await idle();

  // Stronger than they are alike: the line goes.
  type(strength(), "0.9");
  await idle();
  expect(stored().relatedMin).toBe(0.9);
  expect(count()).not.toContain("related");
  type(strength(), "0.2");
  await idle();
  expect(count()).toContain("1 related");

  // The List names them.
  click(byText("List", "button", graph()));
  await idle();
  const tomatoes = [...graph().querySelectorAll(".graph__item")].find((item) => item.querySelector(".graph__itemhead")?.textContent?.includes("Tomatoes"))!;
  expect(tomatoes.textContent).toContain("Related by content: Peppers");
  const diary = [...graph().querySelectorAll(".graph__item")].find((item) => item.querySelector(".graph__itemhead")?.textContent?.includes("Diary"))!;
  expect(diary.textContent).toContain("Names without a link: Peppers");
  click(byText("List", "button", graph()));
  await idle();
  expect(dashes().length).toBeGreaterThan(0);

  click(field("Related by content"));
  click(field("Unlinked mentions"));
  await idle();
  expect(count()).not.toContain("related");
});

test("Vault: the workspace index is asked for them, and draws them", async () => {
  localStorage.setItem("noter.graph.prefs", JSON.stringify({ related: true, unlinked: true, relatedMin: 0.1 }));
  // Read again on open: the prefs are kept in the module, so set them through the panel instead.
  openGraph({ scope: "vault", local: false, mode: "links" });
  await until(() => !count().includes("Loading"), 5000, "the workspace graph");
  await idle();
  click($('button[aria-controls="graph-display"]'));
  if (!field("Related by content").checked) click(field("Related by content"));
  if (!field("Unlinked mentions").checked) click(field("Unlinked mentions"));
  await until(() => count().includes("related"), 5000, "related lines");
  const asked = backend.callsTo("workspaceGraph").at(-1);
  expect(asked.related).toBe(true);
  expect(asked.unlinked).toBe(true);
  expect(count()).toContain("1 related");
  expect(count()).toContain("1 unlinked mention");
  click(field("Related by content"));
  click(field("Unlinked mentions"));
  await idle();
});
