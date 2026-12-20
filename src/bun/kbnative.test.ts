/**
 * The Rust link engine (native/src/kb.rs through bun/kbnative.ts) against
 * the script build (shared/workspaceindex.ts): on the same entries, the
 * same edges in the same order, the same neighbours, inbound counts and
 * unresolved links, every link resolved to the same page, and the graph,
 * stats and activity queries giving the same JSON. Then the same after
 * notes change, come and go (the mirror is updated, not re-sent).
 * Builds the module first when Rust is there; skipped without it.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { buildNative } from "../../scripts/build-native";
import { syntheticEntries } from "../../scripts/bench-graph";
import {
  buildWorkspace,
  setLinkEngine,
  workspaceActivity,
  workspaceGraph,
  workspaceStats,
  type NoteEntry,
  type PageEntry,
  type PageLink,
  type Workspace,
} from "../shared/workspaceindex";
import type { ItemRef } from "../shared/itemref";
import { KbMirror } from "./kbnative";
import { nativeModule, type NativeKb } from "./native";

const ready = buildNative(() => {});
const kb = ready ? nativeModule() : null;
const maybe = kb ? test : test.skip;

afterEach(() => setLinkEngine(null));

function page(note: NoteEntry["note"], pageId: string, title: string, extra: Partial<PageEntry> = {}): PageEntry {
  return {
    note,
    pageId,
    title,
    trail: [],
    parentId: null,
    level: 0,
    folder: false,
    tags: [],
    properties: {},
    headings: [],
    blockIds: [],
    links: [],
    mentions: [],
    embeds: [],
    threads: { open: 0, resolved: 0 },
    features: [],
    words: 1,
    ...extra,
  };
}

const link = (to: PageLink["to"], blockId = "b"): PageLink => ({ to, blockId, text: "" });

/** Hand-made notes for the corners: Unicode case, spaces, NUL-free oddities, duplicates, no path. */
function tricky(): NoteEntry[] {
  const a = { path: "C:\\vault\\Ωmega.md", noteId: "a" };
  const b = { path: "/vault/ΟΔΟΣ.noter.html", noteId: "b" };
  const c = { path: null, noteId: "c" };
  const d = { path: "/vault/dup.md", noteId: "d" };
  const e = { path: "/vault/dup.md", noteId: "e" };
  return [
    {
      note: a,
      title: "  Ωmega  ",
      path: a.path,
      mtime: 1,
      size: 1,
      pages: [
        page(a, "p1", "Straße", {
          headings: [{ blockId: "h", text: " İstanbul ", level: 2 }],
          links: [
            link({ kind: "wiki", page: "οδος" }),
            link({ kind: "wiki", page: "ΟΔΟΣ" }),
            link({ kind: "wiki", note: "ΟΔΟΣ", page: "σ final" }),
            link({ kind: "file", path: "/vault/ΟΔΟΣ.noter.html", pageId: "" }),
            link({ kind: "file", path: "C:/vault/Ωmega.md", pageId: "p2" }),
            link({ kind: "file", path: "/nowhere.md" }),
            link({ kind: "wiki", note: "", page: "STRASSE" }),
            link({ kind: "page", pageId: "p2" }),
            link({ kind: "page", pageId: "p1" }),
          ],
          mentions: [link({ kind: "mention", text: "Dup page, said   twice" }), link({ kind: "mention", text: "5pm" })],
          embeds: [link({ kind: "page", pageId: "p2" })],
        }),
        page(a, "p2", "  istanbul", { mentions: [link({ kind: "mention", text: "Straße!" })], links: [link({ kind: "wiki", page: "İstanbul" })] }),
        page(a, "p2", "second p2", { links: [link({ kind: "wiki", page: "dup" })] }),
      ],
    },
    {
      note: b,
      title: "",
      path: b.path,
      mtime: 1,
      size: 1,
      pages: [
        page(b, "x", "ΣΑΣ σ final", { links: [link({ kind: "wiki", page: "Ωmega" }), link({ kind: "wiki", page: "straße" })] }),
        page(b, "y", "ΣΑΣ σ final"),
      ],
    },
    { note: c, title: "Dup page", path: null, mtime: 1, size: 1, pages: [] },
    { note: d, title: "dup", path: d.path, mtime: 1, size: 1, pages: [page(d, "p1", "Dup page", { links: [link({ kind: "file", path: "/vault/dup.md" })] })] },
    { note: e, title: "dup", path: e.path, mtime: 1, size: 1, pages: [page(e, "p1", "other", { links: [link({ kind: "wiki", page: "dup" }), link({ kind: "wiki", note: "dup", page: "nope" })] })] },
  ];
}

const plain = (ws: Workspace) => ({
  edges: ws.edges,
  neighbours: [...ws.neighbours].map(([id, set]) => [id, [...set]]),
  inbound: [...ws.inbound],
  unresolved: ws.unresolved,
  compact: {
    ids: ws.compact!.ids,
    from: [...ws.compact!.from],
    to: [...ws.compact!.to],
    kind: [...ws.compact!.kind],
    unresolved: [...ws.compact!.unresolved],
  },
});

/** Every link of every page, resolved. */
function resolvedAll(ws: Workspace): (string | null)[] {
  const out: (string | null)[] = [];
  for (const entry of ws.entries) for (const p of entry.pages) for (const l of [...p.links, ...p.embeds, ...p.mentions]) out.push(ws.resolve(entry, l.to)?.id ?? null);
  return out;
}

function queries(ws: Workspace, entries: NoteEntry[]) {
  const refsList: ItemRef[][] = [[], [{ kind: "folder", path: "/vault/d3" }], [{ kind: "tag", name: "area" }]];
  if (entries[2]) refsList.push([{ kind: "note", note: entries[2].note }]);
  const out: unknown[] = [];
  for (const refs of refsList) {
    for (const depth of [0, 2]) for (const blocks of [false, true]) out.push(workspaceGraph(ws, { refs, depth, blocks, maxNodes: 50 }));
    out.push(workspaceGraph(ws, { refs, mode: "tags" }));
    out.push(workspaceStats(ws, { refs, top: 5 }));
    out.push(workspaceActivity(ws, { refs }));
  }
  return out;
}

function both(entries: NoteEntry[], mirror: KbMirror) {
  setLinkEngine(null);
  const script = buildWorkspace(entries);
  setLinkEngine(mirror);
  const native = buildWorkspace(entries);
  return { script, native };
}

describe("the Rust link engine", () => {
  maybe("resolves the tricky notes as the script does", () => {
    kb!.kbClear();
    const mirror = new KbMirror(kb!);
    const entries = tricky();
    const { script, native } = both(entries, mirror);
    expect(mirror.size).toBe(entries.length);
    expect(plain(native)).toEqual(plain(script));
    expect(resolvedAll(native)).toEqual(resolvedAll(script));
    expect(JSON.stringify(queries(native, entries))).toBe(JSON.stringify(queries(script, entries)));
    // Sanity: the corners are exercised (Unicode titles resolve, the dup path goes to the last note).
    expect(script.edges.length).toBeGreaterThan(5);
  });

  for (const seed of [1, 2, 3]) {
    maybe(`resolves a generated vault (seed ${seed}) as the script does`, () => {
      kb!.kbClear();
      const mirror = new KbMirror(kb!);
      const entries = syntheticEntries(1500, seed);
      const { script, native } = both(entries, mirror);
      expect(plain(native)).toEqual(plain(script));
      expect(resolvedAll(native)).toEqual(resolvedAll(script));
      expect(JSON.stringify(queries(native, entries))).toBe(JSON.stringify(queries(script, entries)));
    });
  }

  maybe("follows notes that change, come and go, sending only those", () => {
    kb!.kbClear();
    const sent: number[] = [];
    const removed: number[] = [];
    const spy: NativeKb = {
      ...kb!,
      kbUpsert: (slots, nums, strings) => (sent.push(slots.length), kb!.kbUpsert(slots, nums, strings)),
      kbRemove: (slots) => (removed.push(slots.length), kb!.kbRemove(slots)),
      kbClear: () => kb!.kbClear(),
      kbBuild: (o, s, n) => kb!.kbBuild(o, s, n),
      kbResolve: (g, s, n, t) => kb!.kbResolve(g, s, n, t),
    };
    const mirror = new KbMirror(spy);
    let entries = syntheticEntries(800, 9).concat(tricky());
    both(entries, mirror);
    const first = sent.reduce((a, b) => a + b, 0);
    expect(first).toBe(entries.length);
    // Change 3 notes (new entry objects, renamed pages), drop 2, add 1.
    sent.length = 0;
    const renamed = (entry: NoteEntry, title: string): NoteEntry => ({ ...entry, title, pages: entry.pages.map((p, i) => ({ ...p, title: i ? p.title : title })) });
    entries = entries.slice();
    entries[10] = renamed(entries[10]!, "Note 20");
    entries[11] = renamed(entries[11]!, "Ωmega");
    entries[803] = renamed(entries[803]!, "Note 1");
    entries.splice(300, 2);
    entries.push(syntheticEntries(3, 77)[1]!);
    const { script, native } = both(entries, mirror);
    expect(sent.reduce((a, b) => a + b, 0)).toBe(4);
    expect(removed.at(-1)).toBe(5); // two gone, three replaced
    expect(plain(native)).toEqual(plain(script));
    expect(resolvedAll(native)).toEqual(resolvedAll(script));
    expect(JSON.stringify(queries(native, entries))).toBe(JSON.stringify(queries(script, entries)));
    // Nothing changed: nothing sent.
    sent.length = 0;
    const again = both(entries, mirror);
    expect(sent.length).toBe(0);
    expect(plain(again.native)).toEqual(plain(script));
  });

  maybe("an old workspace's resolve still answers after a newer build (from the script)", () => {
    kb!.kbClear();
    const mirror = new KbMirror(kb!);
    const entries = tricky();
    const { script, native } = both(entries, mirror);
    buildWorkspace(syntheticEntries(50, 4)); // a newer build replaces the Rust lookups
    expect(resolvedAll(native)).toEqual(resolvedAll(script));
  });

  maybe("falls back to the script for what it cannot encode", () => {
    kb!.kbClear();
    const mirror = new KbMirror(kb!);
    const entries = tricky();
    entries[0] = { ...entries[0]!, title: "nul\0inside" };
    expect(mirror.build(entries, new Uint32Array(0), 0)).toBeNull();
    const { script, native } = both(entries, mirror);
    expect(plain(native)).toEqual(plain(script));
    // The same entry twice: the script.
    const twice = [...tricky(), ...tricky().slice(0, 1)];
    twice[twice.length - 1] = twice[0]!;
    expect(mirror.sync(twice)).toBeNull();
  });
});
