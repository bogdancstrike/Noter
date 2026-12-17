/**
 * Number tools: finding the numbers in a piece of text and changing
 * them in place. Pure and DOM-free; tested in numbers.test.ts.
 *
 * What counts as a number: an optional minus, digits (with thousands
 * commas if grouped in threes: 1,234,567), and an optional decimal part.
 * A minus counts only when it does not follow a letter or digit, so
 * "10-5" is the numbers 10 and 5, and "item-3" holds 3. Parts of a
 * version string or a dotted number ("1.2.3", "192.168.0.1") are left
 * alone: a number touching another "." and digit on either side is not
 * one.
 */

/** Global: every number in a text. */
export const NUMBER_PATTERN = /(?<![\p{L}\p{N}_.])(?:(?<![\p{L}\p{N}_])-)?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?![\p{L}\p{N}_]|\.\d)/gu;

/** The value of a number as written ("1,234.50" → 1234.5). */
export function parseNumber(token: string): number {
  return Number(token.replace(/,/g, ""));
}

/** Every number in the text, as values. */
export function findNumbers(text: string): number[] {
  return [...text.matchAll(NUMBER_PATTERN)].map((match) => parseNumber(match[0]));
}

function decimalsOf(token: string): number {
  const at = token.indexOf(".");
  return at === -1 ? 0 : token.length - at - 1;
}

/** Thousands separators on an integer part ("1234567" → "1,234,567"). */
function group(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/**
 * Writes `value` the way `like` was written: as many decimals (or
 * `decimals`), the same zero padding ("007"), and grouped if it was.
 */
export function formatLike(value: number, like: string, decimals = decimalsOf(like)): string {
  const negative = value < 0 && Math.abs(value) >= 0.5 * 10 ** -decimals;
  let [integer = "0", fraction] = Math.abs(value).toFixed(decimals).split(".");
  const writtenInteger = like.replace(/^-/, "").split(".")[0]!.replace(/,/g, "");
  if (writtenInteger.length > 1 && writtenInteger.startsWith("0")) integer = integer.padStart(writtenInteger.length, "0");
  if (like.includes(",")) integer = group(integer);
  return `${negative ? "-" : ""}${integer}${fraction !== undefined ? `.${fraction}` : ""}`;
}

/** Adds `delta` to every number in the text, keeping each one's look. */
export function shiftNumbers(text: string, delta: number): string {
  const deltaDecimals = decimalsOf(String(delta).replace(/e.*$/, ""));
  return text.replace(NUMBER_PATTERN, (token) => formatLike(parseNumber(token) + delta, token, Math.max(decimalsOf(token), deltaDecimals)));
}

export interface SequenceSpec {
  start: number;
  step: number;
  /** How the start was written, for padding and decimals ("01" → "02"). */
  startText: string;
  stepText: string;
}

/** "5", "1, 2", "1 2", "10:-1" → start and step. Throws on anything else. */
export function parseSequenceSpec(spec: string): SequenceSpec {
  const match = /^\s*(-?\d+(?:\.\d+)?)\s*(?:[,;: ]\s*(-?\d+(?:\.\d+)?))?\s*$/.exec(spec);
  if (!match) throw new Error(`“${spec.trim()}” is not a start (and step), e.g. “1” or “10, 5”`);
  const startText = match[1]!;
  const stepText = match[2] ?? "1";
  return { start: Number(startText), step: Number(stepText), startText, stepText };
}

/** The `index`-th value of a sequence, written like its start. */
export function sequenceValue(spec: SequenceSpec, index: number): string {
  return formatLike(spec.start + index * spec.step, spec.startText, Math.max(decimalsOf(spec.startText), decimalsOf(spec.stepText)));
}

/**
 * Numbers each non-blank line: "1. first", "2. second". An existing
 * "3. " or "3) " at the start of a line is replaced; indentation is kept.
 */
export function numberLines(text: string, spec: SequenceSpec = parseSequenceSpec("1")): string {
  const trailing = text.endsWith("\n");
  const lines = (trailing ? text.slice(0, -1) : text).split("\n");
  let index = 0;
  const out = lines.map((line) => {
    if (!line.trim()) return line;
    const match = /^(\s*)(?:\d+[.)]\s+)?(.*)$/s.exec(line)!;
    return `${match[1]}${sequenceValue(spec, index++)}. ${match[2]}`;
  });
  return out.join("\n") + (trailing ? "\n" : "");
}

export interface NumberStats {
  count: number;
  sum: number;
  mean: number;
  median: number;
  min: number;
  max: number;
}

/** Count, sum, mean, median, min and max of the numbers in the text; null when there are none. */
export function numberStats(text: string): NumberStats | null {
  const values = findNumbers(text);
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const sum = values.reduce((total, value) => total + value, 0);
  const middle = Math.floor(sorted.length / 2);
  return {
    count: values.length,
    sum: clean(sum),
    mean: clean(sum / values.length),
    median: sorted.length % 2 ? sorted[middle]! : clean((sorted[middle - 1]! + sorted[middle]!) / 2),
    min: sorted[0]!,
    max: sorted[sorted.length - 1]!,
  };
}

/** Drops floating-point noise: 0.1 + 0.2 → 0.3. */
export function clean(value: number): number {
  return Number(value.toPrecision(12));
}

/** The statistics as lines of text, for a dialog. */
export function describeStats(stats: NumberStats): string {
  const show = (value: number) => value.toLocaleString("en-US", { maximumFractionDigits: 10 });
  return [
    `Numbers   ${stats.count}`,
    `Sum       ${show(stats.sum)}`,
    `Average   ${show(stats.mean)}`,
    `Median    ${show(stats.median)}`,
    `Minimum   ${show(stats.min)}`,
    `Maximum   ${show(stats.max)}`,
  ].join("\n");
}

/** Adds thousands separators to every number of four or more digits (not to zero-padded ones). */
export function addThousands(text: string): string {
  return text.replace(NUMBER_PATTERN, (token) => {
    const [integer, fraction] = token.replace(/,/g, "").split(".");
    const digits = integer!.replace(/^-/, "");
    if (digits.length > 1 && digits.startsWith("0")) return token;
    return `${integer!.startsWith("-") ? "-" : ""}${group(digits)}${fraction !== undefined ? `.${fraction}` : ""}`;
  });
}

/** Removes thousands separators from every grouped number. */
export function removeThousands(text: string): string {
  return text.replace(NUMBER_PATTERN, (token) => token.replace(/,/g, ""));
}

/** Rounds every number with a decimal part to `decimals` places (0 to 10). Whole numbers are left alone. */
export function roundNumbers(text: string, decimals: number): string {
  const places = Math.max(0, Math.min(10, Math.trunc(decimals)));
  return text.replace(NUMBER_PATTERN, (token) => (token.includes(".") ? formatLike(parseNumber(token), token, places) : token));
}
