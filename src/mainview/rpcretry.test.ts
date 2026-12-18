import { expect, test } from "bun:test";
import { STARTUP_WINDOW_MS, startupRequest, starting } from "./rpcretry";

const never = <T>() => new Promise<T>(() => {});

test("an answered request is asked once", async () => {
  let asked = 0;
  const value = await startupRequest(async () => ++asked, { wait: 20 });
  expect(value).toBe(1);
  expect(asked).toBe(1);
});

test("a request lost while starting is asked again, and the first answer wins", async () => {
  let asked = 0;
  // The first two are lost; the third answers.
  const value = await startupRequest(() => (++asked < 3 ? never<string>() : Promise.resolve(`answer ${asked}`)), { wait: 10 });
  expect(value).toBe("answer 3");
  expect(asked).toBe(3);
});

test("a slow first answer still counts when it comes before a retry's", async () => {
  let asked = 0;
  const value = await startupRequest(
    () => {
      asked += 1;
      return asked === 1 ? new Promise<string>((done) => setTimeout(() => done("first, late"), 15)) : never<string>();
    },
    { wait: 10 },
  );
  expect(value).toBe("first, late");
  expect(asked).toBe(2);
});

test("the last try is waited for without a limit; a failure is passed on", async () => {
  let asked = 0;
  const value = await startupRequest(() => (++asked < 2 ? never<number>() : new Promise<number>((done) => setTimeout(() => done(7), 30))), { wait: 5, tries: 2 });
  expect(value).toBe(7);
  expect(asked).toBe(2);
  await expect(startupRequest(() => Promise.reject(new Error("no")), { wait: 5 })).rejects.toThrow("no");
});

test("after the startup window it asks once and waits", async () => {
  expect(starting(performance.now())).toBe(true);
  const late = performance.now() + STARTUP_WINDOW_MS + 1;
  expect(starting(late)).toBe(false);
  let asked = 0;
  const value = await startupRequest(() => new Promise<number>((done) => setTimeout(() => done(++asked), 20)), { wait: 5, now: late });
  expect(value).toBe(1);
  expect(asked).toBe(1);
});
