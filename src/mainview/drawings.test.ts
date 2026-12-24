/** The drawings kept between repaints (drawings.ts). */
import { expect, test } from "bun:test";
import { DRAWINGS_KEPT, drawingOf, keptDrawing } from "./drawings";

const yes = () => true;
const picture = (html: string) => async () => ({ html, light: html });

test("made once for everybody who asks, then kept", async () => {
  let made = 0;
  const make = async () => {
    made += 1;
    return { html: "a", light: "a" };
  };
  const [one, two] = await Promise.all([drawingOf("a", yes, make), drawingOf("a", yes, make)]);
  expect(one).toBe(two);
  expect(await drawingOf("a", yes, make)).toBe(one);
  expect(keptDrawing("a")).toBe(one);
  expect(made).toBe(1);
});

test("a failure is not kept: the next one asking tries again", async () => {
  await expect(drawingOf("f", yes, () => Promise.reject(new Error("no")))).rejects.toThrow("no");
  expect(keptDrawing("f")).toBeNull();
  expect((await drawingOf("f", yes, picture("f"))).html).toBe("f");
});

test("wanted as long as anybody who asked still wants it", async () => {
  let go!: () => void;
  const turn = new Promise<void>((resolve) => (go = resolve));
  const seen: boolean[] = [];
  const make = async (wanted: () => boolean) => {
    await turn;
    seen.push(wanted());
    return { html: "w", light: "w" };
  };
  const first = drawingOf("w", () => false, make);
  void drawingOf("w", yes, make);
  go();
  await first;
  expect(seen).toEqual([true]);
});

test(`${DRAWINGS_KEPT} at most: the longest unused goes first`, async () => {
  await drawingOf("old", yes, picture("old"));
  await drawingOf("used", yes, picture("used"));
  for (let i = 0; i < DRAWINGS_KEPT - 1; i += 1) {
    await drawingOf(`n${i}`, yes, picture("n"));
    keptDrawing("used");
  }
  expect(keptDrawing("old")).toBeNull();
  expect(keptDrawing("used")).not.toBeNull();
});
