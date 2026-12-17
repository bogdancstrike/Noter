/**
 * "Apply template…" (templategallery.ts): a shared action on pages of the
 * note in front, one or many; the template's blocks go at the end or the
 * start, its properties merge in, and one Ctrl Z takes it all back.
 */
import { afterEach, beforeAll, expect, test } from "bun:test";
import { backend, boot, settle } from "../../test/app";
import { doc, page } from "../../test/helpers/state-group";
import { pickQuick, quickPickLabels, quickPickInput } from "../../test/helpers/explorer";
import { paragraph } from "../shared/document";
import type { ItemRef } from "../shared/itemref";
import { applicableActions } from "./actions";
import { activeNoteKey, currentContext } from "./platform";
import { activeNote, file, undo } from "./state";

beforeAll(boot);

afterEach(() => {
  backend.reset();
});

const applyOf = (refs: ItemRef[]) => applicableActions(currentContext("test", refs)).find((action) => action.id === "page.apply-template");

test("two pages: the ADR template at the end of each, its properties merged, one undo", async () => {
  const one = page("One", [paragraph("First words")]);
  one.properties = [{ key: "status", type: "text", value: "accepted" }];
  const two = page("Two", [paragraph("Second words")]);
  file.openDoc(doc([one, two], "Apply"));
  const note = activeNoteKey();
  const refs: ItemRef[] = [one, two].map((entry) => ({ kind: "page", note, pageId: entry.id }));
  // Offered for pages of the note in front only.
  expect(applyOf([{ kind: "page", note: { path: "/elsewhere.noter.html", noteId: "x" }, pageId: one.id }])).toBeUndefined();
  const action = applyOf(refs)!;
  expect(action.title).toBe("Apply template…");

  const running = action.run(currentContext("test", refs));
  await settle();
  expect(quickPickLabels().some((label) => /Architecture decision record/.test(label))).toBe(true);
  expect(quickPickLabels().some((label) => /^Blank/.test(label))).toBe(false);
  await pickQuick("Architecture decision record");
  await pickQuick("At the end");
  await running;
  expect(quickPickInput()).toBeNull();

  const pages = () => activeNote().doc.pages;
  for (const id of [one.id, two.id]) {
    const now = pages().find((entry) => entry.id === id)!;
    expect(now.blocks.length).toBeGreaterThan(5);
    expect(now.blocks[0]!.kind).toBe("paragraph");
    expect(now.blocks.some((block) => block.kind === "heading" && /Context and problem statement/.test(block.html))).toBe(true);
  }
  const first = pages().find((entry) => entry.id === one.id)!;
  // Its own status is kept; the template's other properties come in.
  expect(first.properties.find((entry) => entry.key === "status")!.value).toBe("accepted");
  expect(first.properties.map((entry) => entry.key)).toContain("deciders");
  expect(pages().find((entry) => entry.id === two.id)!.properties.find((entry) => entry.key === "status")!.value).toBe("proposed");

  // One step back: both pages as they were.
  undo();
  await settle();
  expect(pages().find((entry) => entry.id === one.id)!.blocks).toHaveLength(1);
  expect(pages().find((entry) => entry.id === two.id)!.blocks).toHaveLength(1);
  expect(pages().find((entry) => entry.id === two.id)!.properties).toEqual([]);
});

test("at the start, on one page", async () => {
  const only = page("Only", [paragraph("Kept last")]);
  file.openDoc(doc([only], "Start"));
  const refs: ItemRef[] = [{ kind: "page", note: activeNoteKey(), pageId: only.id }];
  const running = applyOf(refs)!.run(currentContext("test", refs));
  await pickQuick("Meeting notes");
  await pickQuick("At the start");
  await running;
  const now = activeNote().doc.pages[0]!;
  const last = now.blocks.at(-1)!;
  expect(last.kind === "paragraph" && last.html).toBe("Kept last");
  expect(now.blocks[0]!.kind).toBe("table");
});
