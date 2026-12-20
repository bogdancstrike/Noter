/**
 * "Export the card…" / "Export the task…" (itemactions.ts): offered for
 * one card or task, it opens the Export dialog with the item as a page
 * and the page its @mention or [[link]] names under it.
 */
import { afterEach, beforeAll, expect, test } from "bun:test";
import { projectBlock } from "../plugins/planner/planblock";
import { $, backend, boot, settle, until } from "../../test/app";
import { doc, page } from "../../test/helpers/state-group";
import { addCard, boardBlock } from "../shared/kanban";
import { starterProject } from "../plugins/planner/project";
import { applicableActions } from "./actions";
import { activeNoteKey, currentContext } from "./platform";
import { activeNote, file } from "./state";
import type { ItemRef } from "../shared/itemref";

beforeAll(boot);

afterEach(() => {
  for (const el of document.querySelectorAll(".modal-backdrop, .modal")) el.remove();
  backend.reset();
});

test("one card: Export the card…, with its linked page under it", async () => {
  const board = boardBlock("Sprint");
  const card = addCard(board, board.columns[0]!.id, "Review @Design today");
  const plan = projectBlock(starterProject("2026-01-05"), "");
  const design = page("Design");
  const host = page("Host", [board, plan]);
  file.openDoc(doc([host, design], "Work"));
  const note = activeNoteKey();
  const cardRef: ItemRef = { kind: "block", note, pageId: host.id, blockId: board.id, item: card.id };
  const taskRef: ItemRef = { kind: "block", note, pageId: host.id, blockId: plan.id, item: plan.project.tasks[0]!.id };

  const exportOf = (refs: ItemRef[]) => applicableActions(currentContext("test", refs)).find((action) => action.id === "item.export");
  expect(exportOf([taskRef])).toBeDefined();
  expect(exportOf([cardRef, taskRef])).toBeUndefined();
  expect(exportOf([{ kind: "page", note, pageId: design.id }])).toBeUndefined();
  const action = exportOf([cardRef])!;
  const ctx = currentContext("test", [cardRef]);
  expect(typeof action.title === "function" ? action.title(ctx) : action.title).toBe("Export the card…");

  await action.run(ctx);
  await settle();
  const dialog = await until(() => document.querySelector<HTMLElement>(".modal"), 2000, "the Export dialog");
  expect(dialog.textContent).toContain("Export “Review @Design today”");
  expect(dialog.textContent).toContain("with 1 linked page under it");
  expect(activeNote().doc.pages.length).toBe(2); // nothing added to the note
  expect($(".modal")).toBe(dialog);
});
