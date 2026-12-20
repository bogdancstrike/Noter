/**
 * The vault's folder walk in Rust (native/src/walk.rs): every folder
 * under a root read and its entries `stat`ed on every core, each real
 * folder once. `vault.ts` replays it in the order its script walks go
 * (sorted with its collator, depth first, the first visit of a real
 * folder winning), so the results are the same; the script walks stay
 * as the fallback when the native module is not there (NOTER_NATIVE=0,
 * or a build without Rust).
 *
 * Folders are numbers here: folder `d`'s entries are
 * `entryAt[d]..entryAt[d + 1]`, and an entry that is a folder names the
 * folder it really is (`children`, -1 when its real path is unknown), so
 * two paths to one folder (a link) name the same number and the
 * "already seen" test of the script walks is a set of numbers.
 */
import { nativeFunction } from "./native";
import { NAME_ORDER, type FolderScan } from "../shared/vaultread";

// The walk's result and its order are shared with the view (shared/vaultread.ts).
export { entriesInOrder, NAME_ORDER, STAT_DIR, STAT_FILE, STAT_NONE, TYPE_DIR, TYPE_FILE, TYPE_LINK, type FolderScan } from "../shared/vaultread";

/** `stat` every entry. */
export const SCAN_ALL = 0;
/** `stat` folders, links and the files the explorer lists only. */
export const SCAN_LIST = 1;


/** Names checked once: the native sort must put them in the collator's order, or it is not used. */
function probeNames(): string[] {
  const alphabet = "aAbBcCdDghHlLnNsSyYzZ019 -._'(~";
  const out: string[] = [];
  for (const x of alphabet) for (const y of alphabet) out.push(x + y);
  out.push(..."ch cz dzs sch ll aa ij rz ss th oe ae ng ny zs dz lj nj".split(" "));
  out.push("01", "1", "001a", "a01b", "a1b", "a01", "10", "9", "x-1", "x1", "x 1", "x_1", "x.1", "2.10", "2.9", "0", "00", "", "a10b2", "a10b10", "A10B3");
  out.push("Item 10.md", "item 2.md", "ITEM 1.MD", "notes.noter.html", "Notes.md", "notes-old.md", "notes_old.md", "notes old.md");
  return out;
}

let ranksMade: Uint8Array | null | undefined;

/**
 * Each printable ASCII character's weight in the collator (by code; 0
 * for the rest), for the native walk to sort names with; null when the
 * locale's collator does not order ASCII names character by character
 * (a contraction, or another order of digits), so JavaScript sorts.
 */
export function collatorRanks(): Uint8Array | null {
  if (ranksMade !== undefined) return ranksMade;
  ranksMade = null;
  const sortNames = nativeFunction<(names: string[], ranks: Uint8Array) => Uint32Array | null>("sortNames");
  if (!sortNames) return null;
  const chars: string[] = [];
  for (let code = 0x20; code < 0x7f; code += 1) chars.push(String.fromCharCode(code));
  chars.sort(NAME_ORDER.compare);
  const ranks = new Uint8Array(128);
  let rank = 0;
  chars.forEach((char, at) => {
    if (at === 0 || NAME_ORDER.compare(chars[at - 1]!, char) !== 0) rank += 1;
    ranks[char.charCodeAt(0)] = rank;
  });
  // The digits must stand together, in order, each its own weight.
  for (let digit = 1; digit < 10; digit += 1) if (ranks[48 + digit] !== ranks[47 + digit]! + 1) return null;
  const probe = probeNames();
  const expected = [...probe].sort(NAME_ORDER.compare);
  const order = sortNames(probe, ranks);
  if (!order || order.length !== probe.length) return null;
  for (let at = 0; at < order.length; at += 1) if (probe[order[at]!] !== expected[at]) return null;
  ranksMade = ranks;
  return ranks;
}

interface RawScan {
  names: string;
  types: Uint8Array;
  stats: Uint8Array;
  mtimes: Float64Array;
  children: Int32Array;
  entryAt: Uint32Array;
  listed: Uint8Array;
  order: Uint32Array;
  sorted: Uint8Array;
}


let forced: boolean | null = null;

/** For the tests: walk natively (true), in script (false), or as the app does (null). */
export function useNativeWalk(on: boolean | null): void {
  forced = on;
}

/** Whether the walks use the native module. */
export function nativeWalk(): boolean {
  if (forced === false) return false;
  return nativeFunction("scanFolder") !== null;
}

/** The folders under `root`, or null when the native walk is not used. */
export function scanFolder(root: string, mode: number): FolderScan | null {
  if (!nativeWalk()) return null;
  const scan = nativeFunction<(root: string, mode: number, ranks: Uint8Array | null) => RawScan>("scanFolder")!;
  const raw = scan(root, mode, collatorRanks());
  const names = raw.names.split("\0");
  names.pop(); // after the last NUL
  return { ...raw, names, count: raw.listed.length };
}
