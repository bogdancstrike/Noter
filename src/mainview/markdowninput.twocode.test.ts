/**
 * Two code blocks made with ``` on one page: the sheet is rebuilt off
 * the page, and mounting the second editor used to destroy the first
 * (not attached yet), leaving its block empty on screen.
 */
import { beforeAll, expect, test } from "bun:test";
import { EditorView } from "@codemirror/view";
import { boot, key, settle } from "../../test/app";
import { fieldOf } from "../../test/helpers/blockinput";
import { newPage, paragraph } from "../shared/document";
import type { CodeBlock } from "../shared/types";
import { currentPage, pages } from "./state";

beforeAll(async () => {
  await boot();
});

const shownText = (id: string) => document.querySelector(`[data-block="${id}"] .cm-content`)?.textContent ?? null;

test("a second ``` code block keeps the first one's code, in the model and on screen", async () => {
  const p1 = paragraph();
  const p2 = paragraph();
  pages.insert([newPage("Two code blocks", [p1, p2])]);
  await settle(1);

  fieldOf(p1.id).textContent = "```js";
  key("Enter", {}, fieldOf(p1.id));
  await settle(2);
  const view = EditorView.findFromDOM(document.querySelector(`[data-block="${p1.id}"] .cm-editor`) as HTMLElement)!;
  try {
    view.dispatch({ changes: { from: 0, insert: "const a = 1;" } });
  } catch {
    // happy-dom's selection events re-enter CodeMirror; the change is applied.
  }
  await settle(2);

  fieldOf(p2.id).textContent = "```py";
  key("Enter", {}, fieldOf(p2.id));
  await settle(2);

  expect((currentPage().blocks.find((b) => b.id === p1.id) as CodeBlock).text).toBe("const a = 1;");
  expect(shownText(p1.id)).toBe("const a = 1;");
  expect(shownText(p2.id)).toBe("");
});
