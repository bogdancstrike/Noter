import { describe, expect, test } from "bun:test";
import { heapStats } from "bun:jsc";
import { diagramBlock, emptyDoc, newPage, paragraph, table } from "./document";
import { addedSize, snapshot, thaw } from "./snapshot";
import type { NoterDoc } from "./types";

const roundTrip = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** Every object and array reachable from `value`. */
function nodes(value: unknown, out = new Set<object>()): Set<object> {
  if (value && typeof value === "object" && !out.has(value)) {
    out.add(value);
    for (const item of Object.values(value)) nodes(item, out);
  }
  return out;
}

/** A note of about `mb` MB: pages of 200 paragraphs (as scripts/bench-startup.ts --big makes it), a table and a diagram on each page. */
function bigNote(mb: number): NoterDoc {
  const doc = emptyDoc("Big note");
  const words = "alpha beta gamma delta kernel parser graph canvas zone node link token".split(" ");
  let size = 0;
  doc.pages = [];
  for (let p = 0; size < mb * 1e6; p += 1) {
    const blocks = [];
    for (let b = 0; b < 200; b += 1) {
      let text = `<b>Page ${p}</b> paragraph ${b}: `;
      for (let w = 0; w < 40; w += 1) text += `${words[(p * 31 + b * 7 + w * w) % words.length]} `;
      blocks.push(paragraph(text));
      size += text.length + 80;
    }
    if (p % 10 === 0) blocks.push(table(2, 2), diagramBlock());
    doc.pages.push(newPage(`Page ${p}`, blocks));
  }
  return doc;
}

describe("a snapshot is the JSON round trip", () => {
  test("to the key order, with what JSON drops dropped and what it changes changed", () => {
    const date = new Date(Date.UTC(2026, 0, 2));
    const value = {
      b: 1,
      a: "x",
      gone: undefined,
      fn: () => 1,
      sym: Symbol("s"),
      nan: Number.NaN,
      inf: -Infinity,
      negZero: -0,
      date,
      list: [1, undefined, () => 2, null, { z: undefined, y: [[]] }, Number.NaN],
      nested: { deep: { deeper: { text: "é→😀", n: 2.5 } } },
      2: "integer key",
      1: "first integer key",
      withJson: { toJSON: () => ({ replaced: true }) },
    };
    const own = JSON.parse('{"__proto__": {"x": 1}, "k": 2}');
    expect(JSON.stringify(snapshot(value))).toBe(JSON.stringify(value));
    expect(snapshot(value)).toEqual(roundTrip(value));
    expect(JSON.stringify(snapshot(own))).toBe(JSON.stringify(own));
    expect(Object.keys(snapshot(own))).toEqual(["__proto__", "k"]);
    expect(Object.is((snapshot({ z: -0 }) as { z: number }).z, 0)).toBe(true);
    expect(() => snapshot({ n: BigInt(1) })).toThrow(TypeError);
  });

  test("thousands of random values, alone and against a random earlier one", () => {
    let seed = 7;
    const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    const keys = ["id", "a", "b", "kind", "text", "__proto__", "0", "7"];
    const make = (depth: number): unknown => {
      const r = rand();
      if (depth > 3 || r < 0.3) {
        const pick = Math.floor(rand() * 9);
        return [null, true, false, 0, -0, 1.5, Number.NaN, undefined, `s${Math.floor(rand() * 4)}`][pick];
      }
      if (r < 0.6) return Array.from({ length: Math.floor(rand() * 4) }, () => make(depth + 1));
      const out: Record<string, unknown> = {};
      for (let i = 0; i < Math.floor(rand() * 4); i += 1) {
        const key = keys[Math.floor(rand() * keys.length)]!;
        const item = key === "id" ? `i${Math.floor(rand() * 3)}` : make(depth + 1);
        if (key === "__proto__") Object.defineProperty(out, key, { value: item, enumerable: true, writable: true, configurable: true });
        else out[key] = item;
      }
      return out;
    };
    for (let run = 0; run < 3000; run += 1) {
      const value = make(0);
      if (value === undefined) continue;
      const earlier = snapshot(make(0));
      const snap = snapshot(value, earlier);
      expect(JSON.stringify(snap)).toBe(JSON.stringify(value));
      expect(JSON.stringify(thaw(snap))).toBe(JSON.stringify(value));
    }
  });
});

describe("what a snapshot shares", () => {
  test("nothing changed: the earlier snapshot itself; one block changed: only the path to it is new", () => {
    const doc = bigNote(0.5);
    const first = snapshot(doc);
    expect(snapshot(doc, first)).toBe(first);

    const page = doc.pages[3]!;
    const block = page.blocks[5] as { html: string };
    block.html = "<b>Changed</b>";
    const second = snapshot(doc, first);
    expect(second).not.toBe(first);
    expect(JSON.stringify(second)).toBe(JSON.stringify(doc));
    // Every other page is the earlier snapshot's own.
    second.pages.forEach((entry, at) => (at === 3 ? expect(entry).not.toBe(first.pages[at]) : expect(entry).toBe(first.pages[at]!)));
    // On the changed page, every other block too.
    second.pages[3]!.blocks.forEach((entry, at) => (at === 5 ? expect(entry).not.toBe(first.pages[3]!.blocks[at]) : expect(entry).toBe(first.pages[3]!.blocks[at]!)));
    // New objects: the note, its pages list, the page, its blocks list, the block.
    const before = nodes(first);
    const fresh = [...nodes(second)].filter((node) => !before.has(node));
    expect(fresh.length).toBe(5);
  });

  test("a block put in above others: those others are matched by id and kept", () => {
    const doc = bigNote(0.2);
    const first = snapshot(doc);
    const page = doc.pages[0]!;
    page.blocks.unshift(paragraph("New first block"));
    const second = snapshot(doc, first);
    expect(JSON.stringify(second)).toBe(JSON.stringify(doc));
    for (let at = 1; at < page.blocks.length; at += 1) expect(second.pages[0]!.blocks[at]).toBe(first.pages[0]!.blocks[at - 1]!);
  });

  test("text is never copied: the snapshot holds the note's own strings", () => {
    const doc = bigNote(0.2);
    const snap = snapshot(doc);
    // Only the objects are its own: not one character beyond the note's.
    expect(addedSize(snap, [doc]).chars).toBe(0);
    expect(addedSize(snap, [doc]).slots).toBeGreaterThan(0);
    expect(addedSize(snap, []).chars).toBeGreaterThan(100_000);
  });

  test("thaw: a copy to change that changes no snapshot", () => {
    const doc = bigNote(0.1);
    const snap = snapshot(doc);
    const text = JSON.stringify(snap);
    const live = thaw(snap);
    expect(JSON.stringify(live)).toBe(text);
    const shared = nodes(snap);
    for (const node of nodes(live)) expect(shared.has(node)).toBe(false);
    (live.pages[0]!.blocks[0] as { html: string }).html = "changed";
    live.pages.pop();
    expect(JSON.stringify(snap)).toBe(text);
  });
});

describe("a 20 MB note", () => {
  test("a step after one typed word costs kilobytes, not the note, and less time than the JSON clone", () => {
    const doc = bigNote(20);
    const size = JSON.stringify(doc).length;
    // As scripts/bench-startup.ts --big 20 makes it: ~20 MB of page, ~18 MB of JSON.
    expect(size).toBeGreaterThan(17e6);

    const median = (list: number[]) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)]!;
    const jsonTimes: number[] = [];
    for (let i = 0; i < 3; i += 1) {
      const started = performance.now();
      roundTrip(doc);
      jsonTimes.push(performance.now() - started);
    }

    const heap = () => {
      Bun.gc(true);
      return heapStats().heapSize;
    };
    const heapBefore = heap();
    const snaps = [snapshot(doc)];
    const stepTimes: number[] = [];
    const stepBytes: number[] = [];
    for (let i = 0; i < 10; i += 1) {
      const block = doc.pages[(i * 37) % doc.pages.length]!.blocks[i] as { html: string };
      block.html += ` word${i}`;
      const started = performance.now();
      const next = snapshot(doc, snaps.at(-1));
      stepTimes.push(performance.now() - started);
      stepBytes.push(addedSize(next, snaps.slice(-1)).bytes);
      snaps.push(next);
    }
    const heapGrowth = heap() - heapBefore;
    expect(JSON.stringify(snaps.at(-1))).toBe(JSON.stringify(doc));
    const json = median(jsonTimes);
    const step = median(stepTimes);
    console.log(
      `20 MB note (${(size / 1e6).toFixed(1)} MB JSON, ${doc.pages.length} pages): JSON clone ${json.toFixed(1)} ms and ${(size / 1e6).toFixed(1)} MB a step; ` +
        `shared snapshot ${step.toFixed(1)} ms and ${(median(stepBytes) / 1024).toFixed(1)} KB a step; ` +
        `11 snapshots (the first one whole) grew the heap ${(heapGrowth / 1e6).toFixed(1)} MB`,
    );
    // Eleven JSON clones would be ~160 MB of heap (each ~14.5 MB); the first shared one is the note's objects, no text.
    expect(heapGrowth).toBeLessThan(40e6);
    // Memory: the path to the change (the page's block list, ~200 slots), not 20 MB.
    for (const bytes of stepBytes) expect(bytes).toBeLessThan(64 * 1024);
    // Time: a walk with no serialising, well under the round trip.
    expect(step).toBeLessThan(json);

    // Undo puts back a copy, which the next steps share with again.
    const started = performance.now();
    const back = thaw(snaps.at(-2)!);
    const thawMs = performance.now() - started;
    expect(JSON.stringify(back)).toBe(JSON.stringify(snaps.at(-2)));
    expect(snapshot(back, snaps.at(-2))).toBe(snaps.at(-2)!);
    console.log(`  thaw (undo) ${thawMs.toFixed(1)} ms`);
  }, 60_000);
});
