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

test("two code blocks from the page's Code button, then the / picker: both keep their code", async () => {
  pages.insert([newPage("Code buttons", [paragraph()])]);
  await settle(1);
  const codeButton = () => [...document.querySelectorAll<HTMLButtonElement>(".sheet__quick")].find((b) => b.textContent?.trim() === "Code")!;
  const typeIn = (id: string, text: string) => {
    const view = EditorView.findFromDOM(document.querySelector(`[data-block="${id}"] .cm-editor`) as HTMLElement)!;
    try {
      view.dispatch({ changes: { from: view.state.doc.length, insert: text } });
    } catch {
      // happy-dom's selection events re-enter CodeMirror; the change is applied.
    }
  };
  const codes = () => currentPage().blocks.filter((b): b is CodeBlock => b.kind === "code");

  codeButton().click();
  await settle(2);
  typeIn(codes()[0]!.id, "first();");
  await settle(1);
  codeButton().click();
  await settle(2);
  typeIn(codes()[1]!.id, "second();");
  await settle(1);
  // A third by the / picker on a fresh line.
  const blank = paragraph();
  currentPage().blocks.push(blank);
  const { paint } = await import("./state");
  paint("doc");
  await settle(1);
  const field = fieldOf(blank.id);
  field.focus();
  key("/", {}, field);
  await settle(1);
  const entry = [...document.querySelectorAll<HTMLElement>(".pop button")].find((b) => /^Code/.test(b.textContent?.trim() ?? ""));
  entry?.click();
  await settle(2);

  expect(codes().map((b) => b.text).slice(0, 2)).toEqual(["first();", "second();"]);
  expect(codes().slice(0, 2).map((b) => shownText(b.id))).toEqual(["first();", "second();"]);
  if (entry) expect(codes().length).toBe(3);
});
