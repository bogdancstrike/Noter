/** bun/clipboard.ts: the menus' Paste reads the clipboard natively (Electrobun's Utils, faked here). */
import { expect, test } from "bun:test";
import { Utils } from "../../test/fakes/electrobun-bun";
import { clipboardHandlers } from "./clipboard";

test("the clipboard's text, \"\" when it holds none, null when it cannot be read", () => {
  Utils.clipboardWriteText("hello\nworld");
  expect(clipboardHandlers.clipboardText()).toEqual({ text: "hello\nworld" });
  Utils.clipboardWriteText("");
  expect(clipboardHandlers.clipboardText()).toEqual({ text: "" });
  const read = Utils.clipboardReadText;
  Utils.clipboardReadText = () => {
    throw new Error("no display");
  };
  try {
    expect(clipboardHandlers.clipboardText()).toEqual({ text: null });
  } finally {
    Utils.clipboardReadText = read;
  }
});
