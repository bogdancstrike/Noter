/**
 * Font stacks without the families this machine does not have.
 *
 * WebKitGTK resolves a CSS font stack family by family, through
 * fontconfig, for every font size and weight it meets, and a family that
 * is not installed costs as much as one that is (about 5 ms a size, on a
 * desktop with ~600 fonts) before it is skipped. The interface's stack
 * (`--sans`: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto,
 * Inter, "Helvetica Neue", Arial, sans-serif) has seven names a Linux
 * desktop rarely has before Arial: measured, the first layout of the
 * window took 416 ms with it and 63 ms without them, and the note opened
 * at start waited behind it (docs/PERFORMANCE-AUDIT.md).
 *
 * So the families the engine skips are left out of `--sans`, `--mono` and
 * the Personalization fonts. The result is the same text: a family the
 * engine skips is skipped for every character, so dropping it changes
 * nothing it draws. Which families it skips is asked of the engine itself
 * (`probe`): a family is skipped when a stack that starts with it draws a
 * line exactly as the stack without it does, against two different
 * fallbacks (monospace and serif). The answer is kept in localStorage and
 * used before the first paint; it is asked again in idle time when the
 * fonts on the machine changed (the back end's `fontStamp`), the engine
 * changed, or nothing is kept yet.
 */
import { FONT_STACK } from "../shared/personalize";

/** index.css's `--sans` and `--mono` (fontprune.test.ts holds them equal). */
export const DEFAULT_SANS = 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Inter, "Helvetica Neue", Arial, sans-serif';
export const DEFAULT_MONO = '"SF Mono", "Cascadia Mono", "Roboto Mono", Consolas, monospace';

const CACHE_KEY = "noter.fontsMissing";
const STYLE_ID = "noter-font-prune";

/** CSS's generic families: always there, never asked about. */
const GENERIC = new Set(["serif", "sans-serif", "monospace", "cursive", "fantasy", "math", "emoji", "fangsong"]);

interface Cache {
  /** The families the engine skipped, as written in the stacks. */
  missing: string[];
  /** The machine's fonts when asked (the back end's fontStamp) and the engine. */
  stamp: string;
  engine: string;
}

/** A stack's families as written (quotes kept), in order. */
export function familiesOf(stack: string): string[] {
  const out: string[] = [];
  let current = "";
  let quote = "";
  for (const char of stack) {
    if (quote) {
      current += char;
      if (char === quote) quote = "";
    } else if (char === '"' || char === "'") {
      current += char;
      quote = char;
    } else if (char === ",") {
      if (current.trim()) out.push(current.trim());
      current = "";
    } else current += char;
  }
  if (current.trim()) out.push(current.trim());
  return out;
}

/** How a family is known in the cache: quotes off, spaces folded, lower case (the engine ignores case). */
export function familyKey(family: string): string {
  const trimmed = family.trim();
  const unquoted = /^(["']).*\1$/.test(trimmed) ? trimmed.slice(1, -1) : trimmed;
  // An unquoted keyword and the same name quoted are different things to CSS (`system-ui` vs "system-ui").
  const quoted = unquoted !== trimmed;
  return `${quoted ? "q:" : ""}${unquoted.replace(/\s+/g, " ").toLowerCase()}`;
}

/** `stack` without the families in `missing`; the stack itself when that would leave nothing. */
export function prunedStack(stack: string, missing: ReadonlySet<string>): string {
  if (!missing.size) return stack;
  const families = familiesOf(stack);
  const kept = families.filter((family) => !missing.has(familyKey(family)));
  return kept.length ? kept.join(", ") : stack;
}

/** Every family the probe asks about: the stacks the window's text can be drawn in. */
export function probedFamilies(): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const stack of [DEFAULT_SANS, DEFAULT_MONO, ...Object.values(FONT_STACK)]) {
    for (const family of familiesOf(stack)) {
      const key = familyKey(family);
      if (GENERIC.has(key) || seen.has(key)) continue;
      seen.add(key);
      out.push(family);
    }
  }
  return out;
}

function engine(): string {
  return typeof navigator === "undefined" ? "" : navigator.userAgent;
}

function readCache(): Cache | null {
  try {
    const raw = JSON.parse(localStorage.getItem(CACHE_KEY) ?? "null") as Partial<Cache> | null;
    if (!raw || !Array.isArray(raw.missing) || typeof raw.stamp !== "string" || typeof raw.engine !== "string") return null;
    return { missing: raw.missing.filter((name): name is string => typeof name === "string"), stamp: raw.stamp, engine: raw.engine };
  } catch {
    return null;
  }
}

let missing: ReadonlySet<string> = new Set();

/** The families left out now (keys, see `familyKey`). */
export function missingFamilies(): ReadonlySet<string> {
  return missing;
}

/** A stack as the window should use it. */
export function windowStack(stack: string): string {
  return prunedStack(stack, missing);
}

function writeStyle(): void {
  if (typeof document === "undefined") return;
  let style = document.getElementById(STYLE_ID) as HTMLStyleElement | null;
  if (!missing.size) {
    style?.remove();
    return;
  }
  if (!style) {
    style = document.createElement("style");
    style.id = STYLE_ID;
    document.head.append(style);
  }
  style.textContent = `:root { --sans: ${windowStack(DEFAULT_SANS)}; --mono: ${windowStack(DEFAULT_MONO)}; }`;
}

let onChange: (() => void) | null = null;

/** Called when the families left out change (the look's own fonts are set again then). */
export function onMissingFamiliesChange(hook: () => void): void {
  onChange = hook;
}

/** Before the first paint: the families the engine skipped last time are left out. */
export function applyCachedFontPruning(): void {
  const cache = readCache();
  if (!cache || cache.engine !== engine()) return;
  missing = new Set(cache.missing.map(familyKey));
  writeStyle();
}

/**
 * Asks the engine which of `families` it skips: each is drawn at the
 * front of a monospace stack and of a serif one, and compared with the
 * fallback alone. `measure` is the one layout read (tests pass their own).
 */
export function probe(families: string[], measure = measureWidths): string[] {
  const stacks: string[] = ["monospace", "serif"];
  for (const family of families) stacks.push(`${family}, monospace`, `${family}, serif`);
  const widths = measure(stacks);
  const mono = widths[0]!;
  const serif = widths[1]!;
  const skipped: string[] = [];
  families.forEach((family, i) => {
    if (widths[2 + 2 * i] === mono && widths[3 + 2 * i] === serif) skipped.push(family);
  });
  return skipped;
}

const SAMPLE = "Hamburgefonstiv WMQ@&% 0123456789 iiillljjj";

/** The width of SAMPLE in each stack, in one layout. */
function measureWidths(stacks: string[]): number[] {
  const box = document.createElement("div");
  box.setAttribute("aria-hidden", "true");
  box.style.cssText = "position:absolute;left:-10000px;top:0;visibility:hidden;white-space:nowrap;contain:layout style;";
  const spans = stacks.map((stack) => {
    const span = document.createElement("span");
    span.style.cssText = "display:block;width:max-content;font-size:32px;font-weight:400;font-style:normal;";
    span.style.fontFamily = stack;
    span.textContent = SAMPLE;
    box.append(span);
    return span;
  });
  document.body.append(box);
  const widths = spans.map((span) => span.getBoundingClientRect().width);
  box.remove();
  return widths;
}

/**
 * Checks the cache against the machine (`stamp`, from the back end) and,
 * when it is missing or old, asks the engine again in idle time, a few
 * families at a time, then keeps the answer and applies it.
 */
export function refreshFontPruning(stamp: string, schedule: (task: () => void) => void = idle): void {
  const cache = readCache();
  if (cache && cache.stamp === stamp && cache.engine === engine()) return;
  const families = probedFamilies();
  const skipped: string[] = [];
  let at = 0;
  const step = () => {
    skipped.push(...probe(families.slice(at, at + 4)));
    at += 4;
    if (at < families.length) return schedule(step);
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify({ missing: skipped, stamp, engine: engine() } satisfies Cache));
    } catch {
      /* storage is a convenience */
    }
    const next = new Set(skipped.map(familyKey));
    const changed = next.size !== missing.size || [...next].some((key) => !missing.has(key));
    missing = next;
    if (changed) {
      writeStyle();
      onChange?.();
    }
  };
  schedule(step);
}

function idle(task: () => void): void {
  const request = (globalThis as { requestIdleCallback?: (cb: () => void, options?: { timeout: number }) => number }).requestIdleCallback;
  if (request) request(task, { timeout: 2000 });
  else setTimeout(task, 50);
}
