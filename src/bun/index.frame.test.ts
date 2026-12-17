/**
 * The first window's frame when the screen cannot be read (bun/index.ts
 * `startFrame`). Its own file: the frame is worked out once, at import.
 */
import { expect, test } from "bun:test";
import { realBun } from "../../test/fakes/backend";
import { screenState, windowCalls } from "../../test/fakes/electrobun-bun";

test("with no screen information the window falls back to 1600×1000", async () => {
  screenState.throws = true;
  try {
    await realBun();
  } finally {
    screenState.throws = false;
  }
  const made = windowCalls.find((entry) => entry.method === "constructor")!.args[0] as { frame: unknown };
  expect(made.frame).toEqual({ width: 1600, height: 1000, x: 60, y: 40 });
});
