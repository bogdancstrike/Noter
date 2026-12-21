/**
 * RPC parity: one request sent to the TypeScript handler (bun/index.ts,
 * loaded with the Electrobun fakes) and to the Rust one (native/src/rpc,
 * through the native module's `RpcBackend`), each on its own throwaway
 * home seeded with the same files; the answers, what each asked of the
 * window and the panels, and the files each left behind must match.
 * See docs/TAURI-MIGRATION.md › "Parity tests" for how to add a case.
 *
 *   const p = await parity((home) => writeFileSync(join(home, "a.noter.html"), …));
 *   await p.check("openFile", { path: "~/a.noter.html" });
 *
 * Paths: write `~` for the home folder in params and panel answers; it
 * becomes each side's own home, and each side's home becomes `~` again in
 * what is compared.
 */
import { expect } from "bun:test";
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, relative } from "node:path";
import { buildNative } from "../../scripts/build-native";
import { native } from "../../src/bun/native";
import { after, before, settle } from "../../src/shared/rpcshims";
import { realBun } from "../fakes/backend";
import { dialogs, windowCalls, type CapturedRPC } from "../fakes/electrobun-bun";
import { record, type Recorder } from "./rpcrecord";

/** The Rust back end as the native module exports it (native/src/rpc/node.rs). */
export interface RustBackend {
  dispatch(method: string, params: string): string;
  queueOpen(paths: string[]): void;
  queueMessage(button: number): void;
  takeHostCalls(): string;
  /** What the clipboard holds (`null`: it cannot be read). */
  setClipboard(text: string | null): void;
  /** The shell's quit hook: every watcher stopped. */
  quit(): void;
}

interface RpcNative {
  RpcBackend: new (config: string, scheme: string, nativeFrame: boolean) => RustBackend;
  rpcPorted(): string[];
  rpcConstants(): string;
}

const built = buildNative(() => {});

/** The native module with the RPC back end, or null (no Rust here, or an older module). */
export function rpcNative(): RpcNative | null {
  const found = built ? (native() as Partial<RpcNative> | null) : null;
  return found?.RpcBackend && found.rpcPorted ? (found as RpcNative) : null;
}

export interface CheckOptions {
  /** Answers for the Open panels the request shows, oldest first (`[]`: cancelled). */
  open?: string[][];
  /** Answers for the questions it asks (the button's index). */
  message?: number[];
  /** Leave `mtime` fields out of the comparison (files written during the test differ in time between the two homes). */
  ignoreMtime?: boolean;
  /** Fields to leave out of the answers, wherever they are (e.g. `stamp`). */
  ignore?: string[];
  /**
   * Generated ids (a Markdown note's page and block ids, made afresh by each reader) named by
   * their first appearance in each answer, so answers that differ only in them compare equal.
   */
  canonIds?: boolean;
}

export interface Outcome {
  answer: unknown;
  host: unknown[];
}

/** Every string in `value` with `from` swapped for `to` where it starts a path. */
function swapHome(value: unknown, from: string, to: string): unknown {
  if (typeof value === "string") {
    if (value === from) return to;
    return value.split(`${from}/`).join(`${to}/`);
  }
  if (Array.isArray(value)) return value.map((item) => swapHome(item, from, to));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, swapHome(item, from, to)]));
  return value;
}

/** `~` in a test's params made into this side's home. */
function materialize(value: unknown, home: string): unknown {
  if (typeof value === "string") return value === "~" ? home : value.startsWith("~/") ? home + value.slice(1) : value;
  if (Array.isArray(value)) return value.map((item) => materialize(item, home));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, materialize(item, home)]));
  return value;
}

/** A saved note's "saved at" minute, which two writes a moment apart may not share. */
const STAMP = /\d{4}-\d\d-\d\d \d\d:\d\d/g;

function strip(value: unknown, keys: string[]): unknown {
  if (Array.isArray(value)) return value.map((item) => strip(item, keys));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).filter(([key]) => !keys.includes(key)).map(([key, item]) => [key, strip(item, keys)]));
  return value;
}

/** A generated id: a lower-case prefix, then letters and digits (some digit), 12 or more in all. */
const GENERATED_ID = /\b(?=[a-z0-9]*\d)[a-z][a-z0-9]{11,}\b/g;

/** `value` with each generated id replaced by `#n`, n counted in order of first appearance. */
export function canonIds(value: unknown): unknown {
  const names = new Map<string, string>();
  const name = (text: string) => text.replace(GENERATED_ID, (id) => names.get(id) ?? (names.set(id, `#${names.size}`), names.get(id)!));
  const visit = (item: unknown): unknown => {
    if (typeof item === "string") return name(item);
    if (Array.isArray(item)) return item.map(visit);
    if (item && typeof item === "object") return Object.fromEntries(Object.entries(item).map(([key, inner]) => [key, visit(inner)]));
    return item;
  };
  return visit(value);
}

/** Every file under a home (caches aside) with its text, home swapped for `~`. */
export function snapshot(home: string): Record<string, string> {
  const out: Record<string, string> = {};
  const visit = (dir: string) => {
    for (const name of readdirSync(dir).sort()) {
      const full = join(dir, name);
      const rel = relative(home, full);
      if (rel === ".cache" || rel === ".config" || rel === ".local") continue;
      const info = lstatSync(full, { throwIfNoEntry: false });
      if (!info) continue;
      if (info.isSymbolicLink()) out[rel] = `-> ${readlinkSync(full).split(home).join("~")}`;
      else if (info.isDirectory()) {
        out[`${rel}/`] = "";
        visit(full);
      } else out[rel] = readFileSync(full, "utf8").split(home).join("~").replace(STAMP, "<saved>");
    }
  };
  visit(home);
  return out;
}

export interface Parity {
  tsHome: string;
  rustHome: string;
  ts: CapturedRPC;
  rust: RustBackend;
  /** Requests that went through `check` (the coverage report lists the ported ones that never did). */
  checked: Set<string>;
  /** Sends one request to both, expects the same answer, host calls and files; returns the TypeScript side's (home as `~`). */
  check(method: string, params?: unknown, options?: CheckOptions): Promise<Outcome>;
  /** Each side's answer, without comparing (for answers that legitimately differ, e.g. a stamp). */
  both(method: string, params?: unknown, options?: CheckOptions): Promise<{ ts: Outcome; rust: Outcome }>;
  /** Writes the same files into both homes (after start, e.g. a note made between two requests). */
  seed(write: (home: string) => void): void;
}

/**
 * Seeds both homes with `seed`, then starts both back ends (the
 * TypeScript one reads ~/Noter/preferences.json as it loads, so the seed
 * comes first). Call once per test file, before anything imports bun/files.ts.
 * `options.env` sets environment variables for the Rust side only (its
 * `Backend::env`): the TypeScript side reads `process.env`, which the
 * native module's own environment does not follow.
 */
export async function parity(seed: (home: string) => void = () => {}, options: { env?: Record<string, string> } = {}): Promise<Parity> {
  const rpcModule = rpcNative();
  if (!rpcModule) throw new Error("the native module with the RPC back end is not built (bun scripts/build-native.ts)");
  const tsHome = homedir();
  const rustHome = mkdtempSync(join(tmpdir(), "noter-parity-rust-"));
  for (const home of [tsHome, rustHome]) {
    mkdirSync(home, { recursive: true });
    seed(home);
  }
  const ts = await realBun();
  // As bun/index.ts decides it.
  const nativeFrame = process.platform === "linux" && process.env.NOTER_FRAME !== "app" && !process.env.NOTER_E2E;
  // `env`: variables the Rust side's programs see over the process's (Bun's own `process.env` changes do not reach it).
  const config = { home: rustHome, argv: process.argv, cwd: process.cwd(), env: options.env ?? {} };
  if (process.env.NOTER_RPC_RECORD && process.platform === "linux") {
    // The Rust side's dates in UTC, as `bun test` runs the script's (the replay sets the same).
    const { dlopen, FFIType } = await import("bun:ffi");
    const libc = dlopen("libc.so.6", { setenv: { args: [FFIType.cstring, FFIType.cstring, FFIType.i32], returns: FFIType.i32 } });
    libc.symbols.setenv(Buffer.from("TZ\0"), Buffer.from("UTC\0"), 1);
  }
  const native = new rpcModule.RpcBackend(JSON.stringify(config), "light", nativeFrame);
  const recorder: Recorder | null = process.env.NOTER_RPC_RECORD ? record(native, config, "light", nativeFrame) : null;
  const rust = (recorder?.backend ?? native) as RustBackend;
  const checked = new Set<string>();

  async function runTs(method: string, params: unknown, options: CheckOptions): Promise<Outcome> {
    dialogs.reset();
    const firstWindowCall = windowCalls.length;
    for (const answer of options.open ?? []) dialogs.open.push(materialize(answer, tsHome) as string[]);
    dialogs.message.push(...(options.message ?? []));
    const handler = (ts.handlers.requests as Record<string, (p: unknown) => unknown>)[method];
    if (!handler) throw new Error(`no TypeScript handler for ${method}`);
    // Through JSON both ways, as the RPC carries them.
    const answer = JSON.parse(JSON.stringify((await handler(JSON.parse(JSON.stringify(materialize(params, tsHome))))) ?? null));
    const host = [
      ...dialogs.calls.map((entry) => ({ method: entry.kind === "open" ? "openFileDialog" : "showMessageBox", args: entry.options })),
      ...windowCalls.slice(firstWindowCall).map((entry) => ({ method: entry.method, args: entry.args.length === 1 ? entry.args[0] : entry.args.length ? entry.args : null })),
    ];
    return swapHome({ answer, host }, tsHome, "~") as Outcome;
  }

  async function runRust(method: string, params: unknown, options: CheckOptions & { loose?: boolean }): Promise<Outcome> {
    recorder?.options({ clearing: true });
    rust.takeHostCalls();
    recorder?.options({ ignore: options.ignore, ignoreMtime: options.ignoreMtime, canonIds: options.canonIds, loose: options.loose });
    for (const answer of options.open ?? []) rust.queueOpen(materialize(answer, rustHome) as string[]);
    for (const button of options.message ?? []) rust.queueMessage(button);
    const sent = before(method, JSON.parse(JSON.stringify(materialize(params, rustHome))));
    const send = async (step: string, value: unknown) => {
      const envelope = JSON.parse(rust.dispatch(step, JSON.stringify(value))) as { ok: boolean; value?: unknown; error?: string };
      if (!envelope.ok) throw new Error(`Rust ${step}: ${envelope.error}`);
      return envelope.value;
    };
    const answer = after(method, await settle(method, sent, await send(method, sent), send));
    const host = JSON.parse(rust.takeHostCalls()) as { method: string; args: unknown }[];
    recorder?.options({});
    // Electrobun's fake answers an empty panel with [""]; both mean "cancelled".
    return swapHome({ answer, host }, rustHome, "~") as Outcome;
  }

  async function both(method: string, params: unknown = {}, options: CheckOptions & { loose?: boolean } = {}) {
    checked.add(method);
    const tsOut = await runTs(method, params, options);
    const rustOut = await runRust(method, params, { ...options, loose: options.loose ?? true });
    return { ts: tsOut, rust: rustOut };
  }

  return {
    tsHome,
    rustHome,
    ts,
    rust,
    checked,
    both,
    seed(write) {
      write(tsHome);
      write(rustHome);
    },
    async check(method, params = {}, options = {}) {
      const { ts: tsOut, rust: rustOut } = await both(method, params, { ...options, loose: false });
      const keys = [...(options.ignore ?? []), ...(options.ignoreMtime ? ["mtime"] : [])];
      const shown = (answer: unknown) => (options.canonIds ? canonIds(strip(answer, keys)) : strip(answer, keys));
      expect(shown(rustOut.answer)).toEqual(shown(tsOut.answer) as never);
      expect(rustOut.host).toEqual(tsOut.host as never);
      expect(snapshot(rustHome)).toEqual(snapshot(tsHome));
      return tsOut;
    },
  };
}
