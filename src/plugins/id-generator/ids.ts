/**
 * Random identifiers and values: ULID, UUID v7, nanoid, passwords, hex,
 * whole numbers, dice. Every generator takes the source of random
 * bytes, so tests can pass a fixed one; the default is the system's
 * cryptographic generator. Whole numbers are drawn without bias
 * (rejection sampling, not `%`). Pure and DOM-free; tested in ids.test.ts.
 */

export type RandomBytes = (count: number) => Uint8Array;

export const cryptoBytes: RandomBytes = (count) => crypto.getRandomValues(new Uint8Array(count));

/** A whole number from 0 to `size` − 1, evenly (size at most 2^32). */
export function uniform(size: number, random: RandomBytes = cryptoBytes): number {
  const range = 2 ** 32;
  const limit = range - (range % size);
  for (;;) {
    const [a, b, c, d] = random(4) as unknown as [number, number, number, number];
    const value = ((a << 24) >>> 0) + (b << 16) + (c << 8) + d;
    if (value < limit) return value % size;
  }
}

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** A ULID: 10 characters of time (ms) and 16 of randomness, in Crockford base 32; sorts by time. */
export function ulid(time = Date.now(), random: RandomBytes = cryptoBytes): string {
  let stamp = "";
  let rest = Math.floor(time);
  for (let i = 0; i < 10; i++) {
    stamp = CROCKFORD[rest % 32]! + stamp;
    rest = Math.floor(rest / 32);
  }
  let bits = 0n;
  for (const byte of random(10)) bits = (bits << 8n) | BigInt(byte);
  let tail = "";
  for (let i = 0; i < 16; i++) {
    tail = CROCKFORD[Number(bits & 31n)]! + tail;
    bits >>= 5n;
  }
  return stamp + tail;
}

const hex = (bytes: Uint8Array) => [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");

/** A UUID version 7: the time in milliseconds first, so they sort by creation (RFC 9562). */
export function uuidv7(time = Date.now(), random: RandomBytes = cryptoBytes): string {
  const bytes = new Uint8Array(random(16));
  let stamp = Math.floor(time);
  for (let i = 5; i >= 0; i--) {
    bytes[i] = stamp % 256;
    stamp = Math.floor(stamp / 256);
  }
  bytes[6] = 0x70 | (bytes[6]! & 0x0f);
  bytes[8] = 0x80 | (bytes[8]! & 0x3f);
  const text = hex(bytes);
  return `${text.slice(0, 8)}-${text.slice(8, 12)}-${text.slice(12, 16)}-${text.slice(16, 20)}-${text.slice(20)}`;
}

const NANOID_ALPHABET = "useandom-26T198340PX75pxJACKVERYMINDBUSHWOLF_GQZbfghjklqvwyzrict";

/** A nanoid: `size` characters from the 64-letter URL-safe alphabet. */
export function nanoid(size = 21, random: RandomBytes = cryptoBytes): string {
  return [...random(size)].map((byte) => NANOID_ALPHABET[byte & 63]).join("");
}

/** `bytes` random bytes as lower-case hex. */
export function randomHex(bytes: number, random: RandomBytes = cryptoBytes): string {
  return hex(random(bytes));
}

export const PASSWORD_CLASSES = ["abcdefghijkmnopqrstuvwxyz", "ABCDEFGHJKLMNPQRSTUVWXYZ", "23456789", "!#$%&*+-=?@^_~"];

/**
 * A password of `length` (4 to 256) with at least one lower-case letter,
 * capital, digit and symbol. Look-alikes (l, I, O, 0, 1) are left out.
 */
export function randomPassword(length = 20, random: RandomBytes = cryptoBytes): string {
  const size = Math.max(4, Math.min(256, Math.floor(length)));
  const all = PASSWORD_CLASSES.join("");
  const chars = PASSWORD_CLASSES.map((set) => set[uniform(set.length, random)]!);
  while (chars.length < size) chars.push(all[uniform(all.length, random)]!);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = uniform(i + 1, random);
    [chars[i], chars[j]] = [chars[j]!, chars[i]!];
  }
  return chars.join("");
}

/** A whole number from `min` to `max`, both included (either order). */
export function randomInt(min: number, max: number, random: RandomBytes = cryptoBytes): number {
  const [low, high] = min <= max ? [min, max] : [max, min];
  const span = high - low + 1;
  if (span > 2 ** 32) throw new Error("The range is too wide (at most 4,294,967,296 numbers)");
  return low + uniform(span, random);
}

/** "1-100", "-5..5", "1 to 6", or "10" (1 to 10). Throws on anything else. */
export function parseRange(text: string): [number, number] {
  const single = /^\s*(\d+)\s*$/.exec(text);
  if (single) return [1, Number(single[1])];
  const match = /^\s*(-?\d+)\s*(?:-|–|\.\.|to)\s*(-?\d+)\s*$/i.exec(text);
  if (!match) throw new Error(`“${text.trim()}” is not a range such as 1-100`);
  return [Number(match[1]), Number(match[2])];
}

export interface DiceSpec {
  count: number;
  sides: number;
  modifier: number;
}

/** "2d6", "d20", "3d8+2", "4d6 - 1". Throws on anything else. */
export function parseDice(text: string): DiceSpec {
  const match = /^\s*(\d*)\s*d\s*(\d+)\s*(?:([+-])\s*(\d+))?\s*$/i.exec(text);
  if (!match) throw new Error(`“${text.trim()}” is not a dice roll such as 2d6 or d20+3`);
  const count = match[1] ? Number(match[1]) : 1;
  const sides = Number(match[2]);
  if (count < 1 || count > 100) throw new Error("Roll 1 to 100 dice");
  if (sides < 2 || sides > 1000) throw new Error("Dice have 2 to 1000 sides");
  const modifier = match[4] ? Number(match[4]) * (match[3] === "-" ? -1 : 1) : 0;
  return { count, sides, modifier };
}

/** Rolls the dice: each roll, and the total with the modifier. */
export function rollDice(spec: DiceSpec, random: RandomBytes = cryptoBytes): { rolls: number[]; total: number } {
  const rolls = Array.from({ length: spec.count }, () => 1 + uniform(spec.sides, random));
  return { rolls, total: rolls.reduce((sum, roll) => sum + roll, 0) + spec.modifier };
}

/** "2d6+1: 3 + 5 + 1 = 9". */
export function describeRoll(spec: DiceSpec, roll: { rolls: number[]; total: number }): string {
  const name = `${spec.count}d${spec.sides}${spec.modifier > 0 ? `+${spec.modifier}` : spec.modifier < 0 ? spec.modifier : ""}`;
  const parts = roll.rolls.map(String);
  if (spec.modifier) parts.push(spec.modifier > 0 ? String(spec.modifier) : `(${spec.modifier})`);
  return `${name}: ${parts.join(" + ")} = ${roll.total}`;
}

/** One of the non-blank lines, trimmed; null when there are none. */
export function pickLine(text: string, random: RandomBytes = cryptoBytes): string | null {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  return lines.length ? lines[uniform(lines.length, random)]! : null;
}
