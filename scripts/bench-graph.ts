#!/usr/bin/env bun
/**
 * Benchmarks the knowledge base's graph work: the workspace index's
 * queries (`shared/workspaceindex.ts`) over synthetic entries, and the
 * graph's physics (`shared/forcesim.ts`, in script and, when built, the
 * WebAssembly port) on graphs of several sizes.
 *
 *   bun scripts/bench-graph.ts                 everything
 *   bun scripts/bench-graph.ts --index         only the index queries
 *   bun scripts/bench-graph.ts --sim           only the physics
 *   --notes 2000,100000   the vault sizes; --engine script|native   one link engine (memory is then its own)
 */
import { buildWorkspace, compactOf, occurrences, pageNodeId, scopePages, setLinkEngine, workspaceActivity, workspaceGraph, workspaceStats, type NoteEntry, type PageEntry, type PageLink } from "../src/shared/workspaceindex";
import { ForceSim, type SimLink } from "../src/shared/forcesim";

/** `notes` synthetic note entries, 3 pages each, ~8 links per page (wiki, page, file, mention), tags, dates. */
export function syntheticEntries(notes: number, seed = 1): NoteEntry[] {
  let a = seed >>> 0;
  const rand = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = (n: number) => Math.floor(rand() * n);
  const out: NoteEntry[] = [];
  for (let i = 0; i < notes; i += 1) {
    const path = `/vault/d${i % 200}/n${i}.md`;
    const note = { path, noteId: `id${i}` };
    const pages: PageEntry[] = [];
    for (let p = 0; p < 3; p += 1) {
      const links: PageLink[] = [];
      const mentions: PageLink[] = [];
      const embeds: PageLink[] = [];
      for (let k = 0; k < 6; k += 1) {
        const other = pick(notes);
        const r = rand();
        if (r < 0.5) links.push({ to: { kind: "wiki", page: `Note ${other}` }, blockId: `b${p}_${k}`, text: `[[Note ${other}]]` });
        else if (r < 0.65) links.push({ to: { kind: "wiki", note: `Note ${other}`, page: `Part ${pick(3)}` }, blockId: `b${p}_${k}`, text: `Note ${other}` });
        else if (r < 0.8) links.push({ to: { kind: "file", path: `/vault/d${other % 200}/n${other}.md` }, blockId: `b${p}_${k}`, text: `n${other}` });
        else if (r < 0.9) links.push({ to: { kind: "page", pageId: `p${pick(3)}` }, blockId: `b${p}_${k}`, text: "here" });
        else links.push({ to: { kind: "wiki", page: `Missing ${other}` }, blockId: `b${p}_${k}`, text: "gone" });
      }
      if (rand() < 0.3) mentions.push({ to: { kind: "mention", text: `Note ${pick(notes)} said so` }, blockId: `b${p}_m`, text: "@x", item: "it1" });
      if (rand() < 0.1) embeds.push({ to: { kind: "page", pageId: `p${(p + 1) % 3}` }, blockId: `b${p}_e`, text: "" });
      const tags = [`tag${pick(20)}`, ...(rand() < 0.4 ? [`area/sub${pick(10)}`] : [])];
      const day = `2025-${String(1 + pick(12)).padStart(2, "0")}-${String(1 + pick(28)).padStart(2, "0")}`;
      const dated = rand() < 0.3;
      pages.push({
        note,
        pageId: `p${p}`,
        title: p === 0 ? `Note ${i}` : `Part ${p}`,
        trail: p === 0 ? [] : [`Note ${i}`],
        parentId: p === 0 ? null : "p0",
        level: p === 0 ? 0 : 1,
        folder: false,
        tags,
        properties: {},
        headings: [{ blockId: `h${p}`, text: `Heading ${i}.${p}`, level: 2 }],
        blockIds: [...links, ...mentions, ...embeds].map((l) => l.blockId).concat([`h${p}`]),
        links,
        mentions,
        embeds,
        threads: { open: 0, resolved: 0 },
        features: rand() < 0.1 ? [{ blockId: `b${p}_m`, kind: "board", title: "Board", items: 3 }] : [],
        words: 100 + pick(900),
        created: day,
        updated: day,
        createdFrom: dated ? "property" : "file",
        updatedFrom: "file",
      });
    }
    out.push({ note, title: `Note ${i}`, path, mtime: 1_700_000_000_000 + i, size: 1000, pages });
  }
  return out;
}

function time<T>(label: string, fn: () => T, runs = 5): { result: T; ms: number } {
  let result = fn(); // warm
  const t = performance.now();
  for (let r = 0; r < runs; r += 1) result = fn();
  const ms = (performance.now() - t) / runs;
  console.log(`  ${label.padEnd(44)} ${ms.toFixed(2).padStart(9)} ms`);
  return { result, ms };
}

async function benchIndex(notes: number, engine: "script" | "native"): Promise<void> {
  const entries = syntheticEntries(notes);
  if (engine === "native") {
    const { KbMirror } = await import("../src/bun/kbnative");
    const { nativeModule } = await import("../src/bun/native");
    const kb = nativeModule();
    if (!kb) return void console.log(`\n${notes} notes: native module not built`);
    kb.kbClear();
    const mirror = new KbMirror(kb);
    setLinkEngine(mirror);
    const t = performance.now();
    buildWorkspace(entries);
    console.log(`\n${notes} notes (${notes * 3} pages), native`);
    console.log(`  ${"first build (sends every note)".padEnd(44)} ${(performance.now() - t).toFixed(2).padStart(9)} ms`);
    // One note changed: a fresh entry object.
    const changed = entries.slice();
    changed[17] = { ...changed[17]!, title: "Changed" };
    const t2 = performance.now();
    buildWorkspace(changed);
    console.log(`  ${"rebuild after one note changed".padEnd(44)} ${(performance.now() - t2).toFixed(2).padStart(9)} ms`);
  } else {
    setLinkEngine(null);
    console.log(`\n${notes} notes (${notes * 3} pages), script`);
  }
  const ws = time("buildWorkspace (nothing new)", () => buildWorkspace(entries), 3).result;
  console.log(`    (${ws.pages.size} pages, ${compactOf(ws).from.length} edges, ${ws.unresolved} unresolved)`);
  time("scopePages (all)", () => scopePages(ws, []));
  time("scopePages (tag)", () => scopePages(ws, [{ kind: "tag", name: "area" }]));
  const g = time("workspaceGraph (vault, max 5000)", () => workspaceGraph(ws, { refs: [] }), 3).result;
  time("  JSON.stringify of it", () => JSON.stringify(g), 3);
  const gAll = time("workspaceGraph (vault, no cap)", () => workspaceGraph(ws, { refs: [], maxNodes: Infinity }), 3).result;
  time("  JSON.stringify of it", () => JSON.stringify(gAll), 3);
  time("workspaceGraph (one note, depth 2)", () => workspaceGraph(ws, { refs: [{ kind: "note", note: entries[5]!.note }], depth: 2 }));
  time("workspaceGraph (vault, blocks)", () => workspaceGraph(ws, { refs: [], blocks: true }), 3);
  time("workspaceStats (vault)", () => workspaceStats(ws, { refs: [] }));
  time("workspaceActivity (vault)", () => workspaceActivity(ws, {}));
  // As the workspaceOccurrences handler does: every note linking to the target, its links resolved.
  const target = entries[3]!.pages[0]!;
  const targetId = pageNodeId(target.note, target.pageId);
  time("occurrences (handler loop, links only)", () => {
    const c = compactOf(ws);
    const site = c.index.get(targetId)!;
    const linking = new Set<NoteEntry>();
    for (let i = 0; i < c.to.length; i += 1) if (c.to[i] === site) linking.add(c.sites[c.from[i]!]!.entry);
    let n = 0;
    for (const entry of ws.entries) if (linking.has(entry)) n += occurrences(entry, { note: target.note, pageId: target.pageId, title: target.title }, { workspace: ws }).length;
    return n;
  });
  Bun.gc(true);
  console.log(`  RSS ${(process.memoryUsage().rss / 1e6).toFixed(0)} MB`);
}

/** A graph like a vault's: `n` nodes, each linking to ~2 others, a few hubs. */
export function syntheticGraph(n: number, seed = 7): SimLink[] {
  let a = seed >>> 0;
  const rand = () => {
    a = (Math.imul(a, 1664525) + 1013904223) >>> 0;
    return a / 4294967296;
  };
  const links: SimLink[] = [];
  for (let i = 1; i < n; i += 1) {
    links.push({ source: i, target: Math.floor(rand() * i) });
    if (rand() < 0.6) links.push({ source: i, target: Math.floor(rand() * Math.min(n, 20)) });
  }
  return links;
}

interface SimLike {
  tick(): void;
  settled: boolean;
  free?(): void;
}

async function benchSim(sizes: number[]): Promise<void> {
  let wasm: ((n: number, links: SimLink[]) => SimLike) | null = null;
  try {
    const mod = await import("../src/shared/forcesimwasm");
    const ok = await mod.loadForceWasm(await Bun.file(new URL("../native/forcesim.wasm", import.meta.url).pathname).arrayBuffer());
    if (ok) wasm = (n, links) => mod.makeForceSim(n, links, { seed: 1 }) as unknown as SimLike;
  } catch {
    /* not built yet */
  }
  for (const n of sizes) {
    const links = syntheticGraph(n);
    const engines: [string, () => SimLike][] = [["ts", () => new ForceSim(n, links, { seed: 1 })]];
    if (wasm) engines.push(["wasm", () => wasm!(n, links)]);
    for (const [name, make] of engines) {
      const t0 = performance.now();
      const sim = make();
      const built = performance.now() - t0;
      const ticks = n > 50000 ? 20 : n > 10000 ? 60 : 200;
      const t1 = performance.now();
      for (let i = 0; i < ticks; i += 1) sim.tick();
      const per = (performance.now() - t1) / ticks;
      let settle = 0;
      if (n <= 5000) {
        const s = make();
        const t2 = performance.now();
        let k = 0;
        while (!s.settled && k < 800) {
          s.tick();
          k += 1;
        }
        settle = performance.now() - t2;
        s.free?.();
      }
      sim.free?.();
      console.log(
        `  ${name.padEnd(5)} ${String(n).padStart(6)} nodes ${String(links.length).padStart(6)} links: build ${built.toFixed(1)} ms, ` +
          `${per.toFixed(2)} ms/tick (${(1000 / per).toFixed(0)} ticks/s)` +
          (settle ? `, settle ${settle.toFixed(0)} ms` : `, settle ≈ ${((per * 300) / 1000).toFixed(1)} s (300 ticks)`),
      );
    }
  }
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const all = !args.includes("--index") && !args.includes("--sim");
  const sizesArg = args.includes("--notes") ? args[args.indexOf("--notes") + 1]!.split(",").map(Number) : null;
  if (all || args.includes("--index")) {
    const engines = args.includes("--engine") ? [args[args.indexOf("--engine") + 1] as "script" | "native"] : (["script", "native"] as const);
    for (const n of sizesArg ?? [2000, 20000, 100000]) for (const engine of engines) await benchIndex(n, engine);
  }
  if (all || args.includes("--sim")) {
    console.log("\nforce simulation");
    await benchSim([500, 5000, 20000, 100000]);
  }
}
