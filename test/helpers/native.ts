/**
 * The Rust back end for `bun test`: native/ built as a Node-API module
 * (native/noter_native.node, `bun scripts/build-native.ts`), whose
 * `RpcBackend` answers the view's requests in process as the Tauri app's
 * `rpc` command does (native/src/rpc/node.rs). Only the tests load it;
 * the app links the same Rust (desktop/).
 */
import { existsSync } from "node:fs";
import { join } from "node:path";

/** The back end as native/src/rpc/node.rs exports it. */
export interface RustBackend {
  dispatch(method: string, params: string): string;
  queueOpen(paths: string[]): void;
  queueMessage(button: number): void;
  clearQueues(): void;
  /** Variables over the process's for the programs a handler runs. */
  setEnv(env: string): void;
  takeHostCalls(): string;
  /** What the clipboard holds (`null`: it cannot be read). */
  setClipboard(text: string | null): void;
  /** The shell's quit hook: every watcher stopped. */
  quit(): void;
}

export interface RpcNative {
  RpcBackend: new (config: string, scheme: string, nativeFrame: boolean) => RustBackend;
  rpcPorted(): string[];
  rpcConstants(): string;
}

export const NATIVE_MODULE = join(import.meta.dir, "..", "..", "native", "noter_native.node");

let loaded: RpcNative | null | undefined;

/** The native module, or null when it is not built (test/preload.ts builds it before a run). */
export function rpcNative(): RpcNative | null {
  if (loaded !== undefined) return loaded;
  loaded = existsSync(NATIVE_MODULE) ? (require(NATIVE_MODULE) as RpcNative) : null;
  return loaded?.RpcBackend ? loaded : (loaded = null);
}

/**
 * The settings the Rust back end makes of a preferences file holding
 * `raw` (`Prefs::read`, which normalises every value), or its defaults
 * with no file: on a home of its own (the same one each time, as the
 * vault folder's default is under it).
 */
export function rustSettings(raw?: unknown): import("../../src/shared/types").AppSettings {
  const module = rpcNative();
  if (!module) throw new Error("the Rust back end is not built: bun scripts/build-native.ts");
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = require("node:fs") as typeof import("node:fs");
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { tmpdir } = require("node:os") as typeof import("node:os");
  settingsHome ??= mkdtempSync(join(tmpdir(), "noter-settings-"));
  const home = settingsHome;
  rmSync(join(home, "Noter"), { recursive: true, force: true });
  {
    if (raw !== undefined) {
      mkdirSync(join(home, "Noter"), { recursive: true });
      writeFileSync(join(home, "Noter", "preferences.json"), JSON.stringify({ settings: raw }));
    }
    const backend = new module.RpcBackend(JSON.stringify({ home, argv: ["noter"], cwd: home, env: {}, userName: "noter-test" }), "light", true);
    const envelope = JSON.parse(backend.dispatch("settings", "{}")) as { ok: boolean; value: { settings: import("../../src/shared/types").AppSettings } };
    backend.quit();
    return envelope.value.settings;
  }
}

let settingsHome: string | undefined;
