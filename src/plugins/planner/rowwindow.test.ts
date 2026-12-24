import { expect, test } from "bun:test";
import { rowsInView, rowsToDraw, SPARE } from "./rowwindow";

test("the rows in view follow the scroll and stay inside the plan", () => {
  expect(rowsInView(0, 260, 26, 1000)).toEqual([0, 10]);
  expect(rowsInView(13, 260, 26, 1000)).toEqual([0, 11]);
  expect(rowsInView(2600, 260, 26, 1000)).toEqual([100, 110]);
  // Scrolled past the end (rows were folded away), or over the top.
  expect(rowsInView(9000, 260, 26, 20)).toEqual([20, 20]);
  expect(rowsInView(-40, 260, 26, 5)).toEqual([0, 5]);
  // No size yet: a screenful is taken to be in view.
  expect(rowsInView(0, 0, 26, 1000)[1]).toBeGreaterThan(20);
});

test("a few rows more are drawn, and nothing again until the view leaves them", () => {
  const drawn = rowsToDraw([100, 130], null, 1000);
  expect(drawn).toEqual([100 - SPARE, 130 + SPARE]);
  expect(rowsToDraw([110, 140], drawn, 1000) === drawn).toBe(true);
  expect(rowsToDraw([113, 143], drawn, 1000)).toEqual([113 - SPARE, 143 + SPARE]);
  expect(rowsToDraw([0, 3], null, 3)).toEqual([0, 3]);
});
