/**
 * The knowledge base's link resolution in Rust (native/src/kb.rs), put in
 * front of the script's (`setLinkEngine`, shared/workspaceindex.ts).
 *
 * The Rust side keeps a mirror of every note's link facts. A build sends
 * only the notes whose entry changed since the last one (entries are
 * replaced, never edited, when a note changes: an entry object seen
 * before is a note already mirrored) and takes out the ones gone, then
 * resolves every link there and gets the edges back as typed arrays.
 * At 100,000 notes that is the difference between seconds and a tenth
 * of one (scripts/bench-graph.ts).
 *
 * Anything odd (a key holding a NUL, the same entry twice, an encoding
 * that does not read back) returns null, and the script builds as
 * before. Results are the script's to the letter: the differential test
 * (shared/workspaceindex.native.test.ts) holds them to it.
 */
import { encodeNote, encodeTarget, type LinkEngine, type NoteEntry, type PageTarget } from "../shared/workspaceindex";
import { nativeModule, type NativeKb } from "./native";

/** How many notes go over in one call (bounds the strings joined at once). */
const CHUNK = 4000;

export class KbMirror implements LinkEngine {
  readonly name = "native";
  private slots = new WeakMap<NoteEntry, number>();
  private live = new Map<number, NoteEntry>();
  private free: number[] = [];
  private next = 0;

  constructor(private readonly kb: NativeKb) {}

  /** How many notes the mirror holds. */
  get size(): number {
    return this.live.size;
  }

  private reset(): void {
    this.kb.kbClear();
    this.slots = new WeakMap();
    this.live.clear();
    this.free = [];
    this.next = 0;
  }

  /** Sends the notes in `fresh`; false when one does not encode cleanly. */
  private send(fresh: NoteEntry[]): boolean {
    for (let at = 0; at < fresh.length; at += CHUNK) {
      const part = fresh.slice(at, at + CHUNK);
      const nums: number[] = [];
      const strs: string[] = [];
      for (const entry of part) encodeNote(entry, nums, strs);
      for (const text of strs) if (text.includes("\0")) return false;
      const slots = Uint32Array.from(part, (entry) => this.slots.get(entry)!);
      if (!this.kb.kbUpsert(slots, Uint32Array.from(nums), strs.join("\0"))) return false;
    }
    return true;
  }

  /** Brings the mirror to `entries`: the changed notes in, the gone ones out. Null when it could not. */
  sync(entries: readonly NoteEntry[]): Uint32Array | null {
    const order = new Uint32Array(entries.length);
    const present = new Set<number>();
    const fresh: NoteEntry[] = [];
    const freshAt: number[] = [];
    entries.forEach((entry, at) => {
      const slot = this.slots.get(entry);
      if (slot !== undefined && this.live.get(slot) === entry) {
        if (present.has(slot)) present.add(-1); // the same entry twice: let the script do it
        present.add(slot);
        order[at] = slot;
      } else {
        fresh.push(entry);
        freshAt.push(at);
      }
    });
    if (present.has(-1) || new Set(fresh).size !== fresh.length) return null;
    const gone = [...this.live.keys()].filter((slot) => !present.has(slot));
    if (gone.length) {
      this.kb.kbRemove(Uint32Array.from(gone));
      for (const slot of gone) {
        this.live.delete(slot);
        this.free.push(slot);
      }
    }
    fresh.forEach((entry, i) => {
      const slot = this.free.pop() ?? this.next++;
      this.slots.set(entry, slot);
      this.live.set(slot, entry);
      order[freshAt[i]!] = slot;
    });
    if (!this.send(fresh)) {
      this.reset();
      return null;
    }
    return order;
  }

  build(sorted: readonly NoteEntry[], siteOf: Uint32Array, sites: number) {
    const order = this.sync(sorted);
    if (!order) return null;
    const built = this.kb.kbBuild(order, siteOf, sites);
    if (!built) return null;
    const { generation } = built;
    const resolve = (from: NoteEntry, to: PageTarget): number | null | undefined => {
      const slot = this.slots.get(from);
      if (slot === undefined || this.live.get(slot) !== from) return undefined;
      const nums: number[] = [];
      const strs: string[] = [];
      encodeTarget(to, nums, strs);
      if (strs.some((text) => text.includes("\0"))) return undefined;
      const g = this.kb.kbResolve(generation, slot, Uint32Array.from(nums), strs.join("\0"));
      return g === -2 ? undefined : g === -1 ? null : g;
    };
    return { from: built.from, to: built.to, kind: built.kind, unresolved: built.unresolved, resolve };
  }
}

let engine: KbMirror | null | undefined;

/** The Rust link engine, or null without the native module (NOTER_NATIVE=0, not built). */
export function nativeLinkEngine(): KbMirror | null {
  if (engine !== undefined) return engine;
  const kb = nativeModule();
  engine = kb ? new KbMirror(kb) : null;
  return engine;
}
