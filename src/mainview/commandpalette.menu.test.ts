/**
 * The palette opened over an open menu (Ctrl Shift P with a title-bar menu
 * open): the menu goes, so the palette's first Escape closes the palette.
 * Found by the real-app test of task 43.
 */
import { afterEach, expect, test } from "bun:test";
import { closeCommandPalette, commandPaletteOpen, openCommandPalette } from "./commandpalette";
import { menu } from "./dom";

afterEach(() => closeCommandPalette());

test("opening the palette closes an open menu; Escape then closes the palette", () => {
  document.body.innerHTML = '<div id="toasts"></div><button id="anchor">View</button>';
  menu(document.getElementById("anchor")!, [{ label: "Theme", run: () => {} }]);
  expect(document.querySelector(".pop")).not.toBeNull();
  openCommandPalette();
  expect(document.querySelector(".pop")).toBeNull();
  expect(commandPaletteOpen()).toBe(true);
  document.querySelector<HTMLInputElement>(".cmdp__input")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  expect(commandPaletteOpen()).toBe(false);
});
