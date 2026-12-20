/**
 * Links in the page's text (editor.ts): Ctrl K on picked words asks for a
 * web address; a web address pasted over picked words links them.
 */
import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { $, boot, key, settle } from "../../test/app";
import { field, page, pasteEvent, recordCommands, selectText } from "../../test/helpers/editor";
import { paragraph } from "../shared/document";

beforeAll(async () => {
  await boot();
});

let commands: ReturnType<typeof recordCommands> | null = null;
afterEach(() => {
  commands?.restore();
  commands = null;
  for (const modal of document.querySelectorAll(".backdrop")) modal.remove();
});

describe("links on picked words", () => {
  test("a web address pasted over picked words links them", async () => {
    const [p] = await page(paragraph("see the docs please"));
    const el = field(p!.id);
    el.focus();
    selectText(el, 8, 12);
    commands = recordCommands(true);
    el.dispatchEvent(pasteEvent({ "text/plain": "https://example.org/page" }));
    expect(commands.calls).toContainEqual(["createLink", "https://example.org/page"]);
  });

  test("with nothing picked the address goes in as text; other text is never a link", async () => {
    const [p] = await page(paragraph("see the docs"));
    const el = field(p!.id);
    el.focus();
    selectText(el, 3, 3);
    commands = recordCommands(true);
    el.dispatchEvent(pasteEvent({ "text/plain": "https://example.org/page" }));
    expect(commands.calls.map(([name]) => name)).not.toContain("createLink");
    selectText(el, 4, 7);
    el.dispatchEvent(pasteEvent({ "text/plain": "not an address" }));
    expect(commands.calls.map(([name]) => name)).not.toContain("createLink");
  });

  test("Ctrl K on picked words asks for the address; with nothing picked it is left alone", async () => {
    const [p] = await page(paragraph("visit example now"));
    const el = field(p!.id);
    el.focus();
    selectText(el, 0, 0);
    expect(key("k", { ctrl: true }, el)).toBe(true);
    expect(document.querySelector(".modal")).toBe(null);
    selectText(el, 6, 13);
    expect(key("k", { ctrl: true }, el)).toBe(false);
    await settle();
    expect($(".modal").textContent).toContain("Add a link");
  });
});

test("Enter in the link dialog is the dialog's: it does not reach the line", async () => {
  const [p] = await page(paragraph("visit example now"));
  const el = field(p!.id);
  el.focus();
  selectText(el, 6, 13);
  key("k", { ctrl: true }, el);
  await settle();
  const input = document.querySelector<HTMLInputElement>(".modal input")!;
  input.value = "https://example.com";
  commands = recordCommands(true);
  expect(key("Enter", {}, input)).toBe(false);
  expect(commands.calls).toContainEqual(["createLink", "https://example.com"]);
});
