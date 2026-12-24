/**
 * Work that must not overlap, one after the other: a note's save and the
 * rename of its file, the writes of one draft. Each asks for its turn
 * under what it is about (the note, the draft's name).
 *
 * `work` never asks the person anything and never waits for another turn
 * under the same key: it would wait for itself. Questions come before, the
 * write inside. A turn is taken under all its keys at once, so two that
 * share several can never wait for each other.
 *
 * A request may also never be answered (a disk that hangs). Turns keep
 * their order all the same; who must not wait for ever says for how long
 * (`within`, or `patience`).
 */

/** The last turn asked for under each key, settled once it has ended, well or badly; none when nothing is under way. */
const last = new Map<object | string, Promise<void>>();

/** Runs `work` once everything asked before under this key has ended, well or badly; at once when nothing is. */
export function inTurn<T>(key: object | string, work: () => Promise<T>, patience?: number): Promise<T> {
  return inTurnAll([key], work, patience);
}

/**
 * The same, holding the turn of several. `patience`: how many ms to wait
 * for what came before, for work that is safe beside it (a save under
 * another name while the one before hangs).
 */
export function inTurnAll<T>(keys: readonly (object | string)[], work: () => Promise<T>, patience?: number): Promise<T> {
  const before = [...new Set(keys.flatMap((key) => last.get(key) ?? []))];
  let end = () => {};
  const ended = new Promise<void>((resolve) => (end = resolve));
  // Taken before the work begins: what it does may ask for a turn at once.
  for (const key of keys) last.set(key, ended);
  const run = before.length ? waited(before, keys, patience).then(work) : (async () => work())();
  run.then(end, end);
  void ended.then(() => {
    for (const key of keys) if (last.get(key) === ended) last.delete(key);
  });
  return run;
}

async function waited(before: Promise<void>[], keys: readonly (object | string)[], patience?: number): Promise<void> {
  const all = Promise.all(before);
  if (patience !== undefined) return void (await within(patience, all).catch(() => {}));
  // The tests' alarm (test/preload.ts): a turn inside a turn of its own key waits for ever.
  const alarm = (globalThis as { __noterTurnLimit?: number }).__noterTurnLimit;
  if (!alarm) return void (await all);
  await within(alarm, all).catch(() => {
    throw new Error(`waited ${alarm} ms for a turn: ${keys.map((key) => (typeof key === "string" ? key : (key as { id?: string }).id ?? "an object")).join(", ")}`);
  });
}

/** What did not end in the time it was given. It goes on all the same. */
export class Late extends Error {}

/** The answer of `work` if it comes within `ms`; else it fails with `Late`. */
export function within<T>(ms: number, work: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Late(`no answer in ${ms} ms`)), ms);
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}
