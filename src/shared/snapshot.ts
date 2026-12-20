/**
 * Undo snapshots that share what did not change (row 130.7).
 *
 * The history used to keep `JSON.parse(JSON.stringify(doc))` of the whole
 * note for every step: a 20 MB note cost 20 MB and ~50 ms a step, and up
 * to 120 steps are kept. A snapshot here is the same value — what that
 * round trip gives, to the key order — built so that:
 *
 * - every part equal to the same part of the snapshot before it (a page,
 *   a block, a diagram, a table row …) is that part, by reference, so a
 *   step costs the objects along the path to what changed;
 * - text is never copied: strings cannot change, so a snapshot holds the
 *   very strings the note holds (no 20 MB of characters a step);
 * - finding what changed is one walk with no serialising: equal strings
 *   are usually the same string, which compares at once.
 *
 * Snapshots are shared between steps, so they are never handed out to be
 * changed: `thaw` makes the live copy an undo or redo puts back.
 * Items of an array that carry an `id` are matched by it, so a block put
 * in or taken out above others does not count those others as changed.
 */

type Bag = Record<string, unknown>;

/** What JSON.stringify leaves out of an object (and writes as null in an array). */
function omitted(value: unknown): boolean {
  return value === undefined || typeof value === "function" || typeof value === "symbol";
}

function isRecord(value: unknown): value is Bag {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function put(target: Bag, key: string, value: unknown): void {
  // `__proto__` is an own key after JSON.parse, not the prototype.
  if (key === "__proto__") Object.defineProperty(target, key, { value, writable: true, enumerable: true, configurable: true });
  else target[key] = value;
}

function byId(items: readonly unknown[]): Map<string, unknown> {
  const map = new Map<string, unknown>();
  for (const item of items) if (isRecord(item) && typeof item.id === "string" && !map.has(item.id)) map.set(item.id, item);
  return map;
}

function share(live: unknown, before: unknown): unknown {
  if (live === null) return null;
  switch (typeof live) {
    case "string":
      return live === before ? before : live;
    case "number":
      // As JSON writes them: NaN and the infinities as null, -0 as 0.
      return Number.isFinite(live) ? (live === 0 ? 0 : live) : null;
    case "boolean":
      return live;
    case "bigint":
      // As JSON.stringify does.
      throw new TypeError("BigInt value can't be serialized in JSON");
    case "object":
      break;
    default:
      return undefined;
  }
  const json = (live as { toJSON?: unknown }).toJSON;
  if (typeof json === "function") return share((json as () => unknown).call(live), before);

  if (Array.isArray(live)) {
    const old = Array.isArray(before) ? before : null;
    // Built only from the first item that differs: an unchanged list makes no garbage.
    let out: unknown[] | null = old !== null && old.length === live.length ? null : new Array<unknown>(live.length);
    let ids: Map<string, unknown> | null = null;
    for (let i = 0; i < live.length; i += 1) {
      const item: unknown = live[i];
      let base = old?.[i];
      if (old && isRecord(item) && typeof item.id === "string" && !(isRecord(base) && base.id === item.id)) {
        ids ??= byId(old);
        base = ids.get(item.id);
      }
      const value = omitted(item) ? null : share(item, base);
      if (out === null && value !== old![i]) out = old!.slice(0, i);
      if (out !== null) out[i] = value;
    }
    return out ?? old;
  }

  const old = isRecord(before) ? before : null;
  const oldKeys = old ? Object.keys(old) : null;
  // As for lists: a new object only from the first entry that differs.
  let out: Bag | null = old === null ? {} : null;
  let count = 0;
  const source = live as Bag;
  for (const key of Object.keys(source)) {
    const item = source[key];
    if (omitted(item)) continue;
    const base = old && Object.prototype.hasOwnProperty.call(old, key) ? old[key] : undefined;
    const value = share(item, base);
    if (out === null && (oldKeys![count] !== key || value !== base)) {
      out = {};
      for (let k = 0; k < count; k += 1) put(out, oldKeys![k]!, old![oldKeys![k]!]);
    }
    if (out !== null) put(out, key, value);
    count += 1;
  }
  if (out === null && oldKeys!.length !== count) {
    out = {};
    for (let k = 0; k < count; k += 1) put(out, oldKeys![k]!, old![oldKeys![k]!]);
  }
  return out ?? old;
}

/**
 * `JSON.parse(JSON.stringify(live))`, with every part equal to the same
 * part of `before` (an earlier snapshot) taken from it. Never change
 * what it returns: earlier and later snapshots may hold the same parts.
 */
export function snapshot<T>(live: T, before?: T | null): T {
  return share(live, before ?? undefined) as T;
}

/** A snapshot as a value of its own to change: a copy of every object and array, strings and numbers as they are. */
export function thaw<T>(frozen: T): T {
  return copy(frozen) as T;
}

function copy(value: unknown): unknown {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    const out = new Array<unknown>(value.length);
    for (let i = 0; i < value.length; i += 1) out[i] = copy(value[i]);
    return out;
  }
  const out: Bag = {};
  for (const key of Object.keys(value)) put(out, key, copy((value as Bag)[key]));
  return out;
}

/**
 * What a snapshot adds beyond `others` (for the tests and the bench):
 * `slots`, the entries of its objects and arrays not found in them (an
 * object or array counts one more), and `chars`, the characters of its
 * strings not found in them. `bytes` is a rough total: 16 a slot, one a
 * character.
 */
export function addedSize(snap: unknown, others: readonly unknown[]): { slots: number; chars: number; bytes: number } {
  const seen = new Set<unknown>();
  const strings = new Set<string>();
  const mark = (value: unknown) => {
    if (typeof value === "string") {
      strings.add(value);
      return;
    }
    if (value === null || typeof value !== "object" || seen.has(value)) return;
    seen.add(value);
    for (const item of Array.isArray(value) ? value : Object.values(value)) mark(item);
  };
  for (const other of others) mark(other);
  let slots = 0;
  let chars = 0;
  const walk = (value: unknown) => {
    if (typeof value === "string") {
      if (!strings.has(value)) {
        strings.add(value);
        chars += value.length;
      }
      return;
    }
    if (value === null || typeof value !== "object" || seen.has(value)) return;
    seen.add(value);
    const items = Array.isArray(value) ? value : Object.values(value);
    slots += items.length + 1;
    for (const item of items) walk(item);
  };
  walk(snap);
  return { slots, chars, bytes: slots * 16 + chars };
}
