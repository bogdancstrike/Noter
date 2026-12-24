/**
 * The keys under what covers the page (docs/AUDIT-FIXES.md, section f):
 * whatever hides the note, no key changes or closes it unseen.
 */
import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { $, backend, boot, key, settle } from "../../../test/app";
import { closeDialogs, isDisabled, resetShell, topDialog } from "../../../test/helpers/shell";
import { paragraph } from "../../shared/document";
import { modal, h } from "../dom";
import { closeDocs, openDocs } from "../docsview";
import { closeGraph, openGraph } from "../graphview";
import { closeViewPanel, openViewPanel, registerViewType } from "../plugins/views";
import { closeSettings, openSettings } from "../settingsview";
import { activeNote, blockRange, currentPage, edit, paint, state, tabs } from "../state";

beforeAll(boot);

beforeEach(async () => {
  await resetShell();
  backend.on("windowControl", () => ({ maximized: false }));
  edit((d) => void (d.pages[0]!.blocks = [paragraph("one"), paragraph("two"), paragraph("three")]));
  edit((d) => void d.pages[0]!.blocks.push(paragraph("four")));
  paint();
  await settle();
});

registerViewType({
  id: "test.cover",
  title: "Cover",
  initialState: () => null,
  render: (ctx: { root: HTMLElement }) => void ctx.root.append(h("button", { text: "In the view" })),
  failed: () => {},
} as never);

const COVERS: [string, () => unknown, () => unknown][] = [
  ["a dialog", () => modal("Asked", (close) => [h("button.btn", { text: "OK", onClick: close })]), closeDialogs],
  ["Settings", () => openSettings(), closeSettings],
  ["the docs", () => openDocs(), closeDocs],
  ["a view (Tasks)", () => openViewPanel("test.cover"), closeViewPanel],
  ["the graph", () => openGraph({ local: false }), closeGraph],
];

const KEYS: [string, Parameters<typeof key>[1]][] = [
  ["z", { ctrl: true }],
  ["y", { ctrl: true }],
  ["z", { ctrl: true, shift: true }],
  ["Delete", {}],
  ["Backspace", {}],
  ["ArrowUp", { alt: true, shift: true }],
  ["K", { ctrl: true, shift: true, code: "KeyK" }],
  ["w", { ctrl: true }],
  ["s", { ctrl: true }],
  ["v", { ctrl: true }],
  ["x", { ctrl: true }],
  ["d", { ctrl: true }],
  ["F2", {}],
];

describe("nothing happens to the note", () => {
  for (const [name, open, close] of COVERS) {
    test(`under ${name}`, async () => {
      const note = activeNote();
      const [first, second] = currentPage().blocks;
      state.blockId = second!.id;
      blockRange.set(first!.id, second!.id);
      await open();
      await settle();
      (document.activeElement as HTMLElement | null)?.blur?.();
      const { revision } = note;
      const open_ = tabs.list().length;
      const dialogs = document.querySelectorAll("#modal-root .modal").length;
      try {
        for (const [press, init] of KEYS) {
          key(press, init, document.body);
          await settle(1);
          expect([press, note.revision]).toEqual([press, revision]);
          expect(tabs.list()).toHaveLength(open_);
          expect(document.querySelectorAll("#modal-root .modal")).toHaveLength(dialogs);
        }
        expect(backend.callsTo("saveFile")).toHaveLength(0);
        if (name !== "a dialog") expect(isDisabled("Edit", "Undo")).toBe(true);
      } finally {
        await close();
      }
      // Back on the page, they work again.
      blockRange.clear();
      expect(isDisabled("Edit", "Undo")).toBe(false);
      key("z", { ctrl: true }, document.body);
      expect(note.revision).toBeGreaterThan(revision);
    });
  }
});

test("under a dialog the app's other commands wait too; under Settings they work", async () => {
  modal("Asked", (close) => [h("button.btn", { text: "OK", onClick: close })]);
  key("P", { ctrl: true, shift: true, code: "KeyP" }, document.body);
  key(",", { ctrl: true, code: "Comma" }, document.body);
  const before = tabs.list().length;
  key("n", { ctrl: true }, document.body);
  await settle();
  expect(document.querySelector(".cmdp__input")).toBeNull();
  expect(document.body.classList.contains("settings-open")).toBe(false);
  expect(tabs.list()).toHaveLength(before);
  closeDialogs();
  openSettings();
  key(",", { ctrl: true, code: "Comma" }, document.body);
  expect(document.body.classList.contains("settings-open")).toBe(false);
  expect(topDialog()).toBeNull();
  expect($("#doc")).toBeTruthy();
});
