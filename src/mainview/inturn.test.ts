/** Turns (inturn.ts): order, failures, several keys at once, and work that never ends. */
import { afterEach, expect, jest, test } from "bun:test";
import { inTurn, inTurnAll, Late, within } from "./inturn";

afterEach(() => void jest.useRealTimers());

/** Work that ends when told, and says when it began. */
function step(log: string[], name: string) {
  let end = (_failed?: Error) => {};
  const done = new Promise<string>((resolve, reject) => (end = (failed) => (failed ? reject(failed) : resolve(name))));
  return { work: () => (log.push(name), done), end };
}
const turn = () => new Promise((resolve) => setTimeout(resolve, 0));

test("one after the other under a key, whatever became of the one before; another key does not wait", async () => {
  const log: string[] = [];
  const [a, b, c, other] = ["a", "b", "c", "other"].map((name) => step(log, name));
  const first = inTurn("k", a!.work);
  const second = inTurn("k", b!.work);
  const third = inTurn("k", c!.work);
  void inTurn("j", other!.work);
  // The first starts at once: a save sends the note as it was when asked.
  expect(log).toEqual(["a", "other"]);
  a!.end(new Error("no"));
  await expect(first).rejects.toThrow("no");
  await turn();
  expect(log).toEqual(["a", "other", "b"]);
  b!.end();
  expect(await second).toBe("b");
  c!.end();
  expect(await third).toBe("c");
});

test("work that throws before it waits is a failure like any other", async () => {
  await expect(
    inTurn("t", () => {
      throw new Error("at once");
    }),
  ).rejects.toThrow("at once");
  expect(await inTurn("t", async () => "next")).toBe("next");
});

test("several keys are held at once; two that share them in the other order both end", async () => {
  const log: string[] = [];
  const x = {};
  const y = {};
  const one = step(log, "xy");
  const two = step(log, "yx");
  const alone = step(log, "y");
  const first = inTurnAll([x, y], one.work);
  const second = inTurnAll([y, x], two.work);
  const third = inTurn(y, alone.work);
  await turn();
  expect(log).toEqual(["xy"]);
  one.end();
  await first;
  await turn();
  expect(log).toEqual(["xy", "yx"]);
  two.end();
  await second;
  alone.end();
  expect(await third).toBe("y");
});

test("no keys: nothing to wait for", async () => {
  expect(await inTurnAll([], async () => 1)).toBe(1);
});

test("patience: work that is safe beside what hangs goes ahead after it", async () => {
  jest.useFakeTimers();
  const log: string[] = [];
  void inTurn("h", step(log, "hangs").work);
  void inTurn("h", step(log, "beside").work, 5000);
  jest.advanceTimersByTime(4999);
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
  expect(log).toEqual(["hangs"]);
  jest.advanceTimersByTime(1);
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
  expect(log).toEqual(["hangs", "beside"]);
});

test("in tests, a turn inside its own fails with its key instead of hanging", async () => {
  jest.useFakeTimers();
  const run = inTurn("itself", () => inTurn("itself", async () => 1));
  run.catch(() => {});
  await Promise.resolve();
  jest.advanceTimersByTime(4000);
  await expect(run).rejects.toThrow("itself");
});

test("within: the answer, its failure, or Late", async () => {
  expect(await within(50, Promise.resolve(3))).toBe(3);
  await expect(within(50, Promise.reject(new Error("bad")))).rejects.toThrow("bad");
  await expect(within(5, new Promise(() => {}))).rejects.toBeInstanceOf(Late);
});
