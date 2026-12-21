/**
 * Records what the parity tests ask of the Rust back end, so the cases
 * outlive the TypeScript handlers: with NOTER_RPC_RECORD=<folder>,
 * `parity()` wraps its `RpcBackend` and writes, per test file, one
 * `<file>.json.gz` session that native/tests/rpc_replay.rs replays through
 * `Backend::dispatch` with the RecordingHost.
 *
 * A session is the back end's configuration, then its calls in order;
 * before each call, the files the test itself changed (seeds, touches,
 * chmods) since the last one; after each `dispatch`, its answer and the
 * files it wrote or removed. Paths under the Rust side's home, the scratch
 * working folder and the checkout are written `<HOME>`, `<CWD>`, `<REPO>`.
 */
import { afterAll } from "bun:test";
import { lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { basename, join, relative, resolve } from "node:path";

/** The options of the `check` (or `both`) a dispatch was sent under. */
export interface RecordOptions {
  ignore?: string[];
  ignoreMtime?: boolean;
  canonIds?: boolean;
  /** Sent by `both`: the test compares the answers itself. */
  loose?: boolean;
  /** The host calls taken before a request (what came before it, not compared). */
  clearing?: boolean;
}

interface Entry {
  /** file text (UTF-8) */
  f?: string;
  /** file bytes (base64), when not UTF-8 */
  b?: string;
  /** a folder */
  d?: 1;
  /** a symbolic link's target */
  l?: string;
  /** permission bits */
  m?: number;
  /** modified, nanoseconds since 1970, as text (files and folders) */
  t?: string;
}

type Tree = Map<string, Entry & { key: string }>;

const REPO = resolve(import.meta.dir, "..", "..");

/** The backend's methods, as the native module has them. */
interface Backend {
  dispatch(method: string, params: string): string;
  queueOpen(paths: string[]): void;
  queueMessage(button: number): void;
  takeHostCalls(): string;
  setClipboard(text: string | null): void;
  quit(): void;
}

const SKIP_TOP = new Set([".cache"]);

function scan(root: string, previous: Tree): Tree {
  const out: Tree = new Map();
  const visit = (dir: string) => {
    let names: string[];
    try {
      // The folder's own order (tmpfs: newest first), which listings and the walk follow.
      names = readdirSync(dir);
    } catch {
      return;
    }
    for (const name of names) {
      const full = join(dir, name);
      const rel = relative(root, full);
      if (SKIP_TOP.has(rel)) continue;
      const info = lstatSync(full, { bigint: true, throwIfNoEntry: false });
      if (!info) continue;
      const mode = Number(info.mode & 0o7777n);
      if (info.isSymbolicLink()) {
        const target = readlinkSync(full);
        out.set(rel, { l: target, key: `l:${target}` });
      } else if (info.isDirectory()) {
        out.set(rel, { d: 1, m: mode, t: String(info.mtimeNs), key: `d:${mode}:${info.mtimeNs}` });
        visit(full);
      } else {
        const key = `f:${mode}:${info.mtimeNs}:${info.size}:${info.ino}:${info.ctimeNs}`;
        const old = previous.get(rel);
        if (old && old.key === key) {
          out.set(rel, old);
          continue;
        }
        let bytes: Buffer | null = null;
        try {
          bytes = readFileSync(full);
        } catch {
          // Unreadable (a test's chmod 000): the text it had.
        }
        const entry: Entry & { key: string } = { m: mode, t: String(info.mtimeNs), key };
        if (bytes === null) Object.assign(entry, old?.b !== undefined ? { b: old.b } : { f: old?.f ?? "" });
        else {
          const text = bytes.toString("utf8");
          if (Buffer.from(text, "utf8").equals(bytes)) entry.f = text;
          else entry.b = bytes.toString("base64");
        }
        out.set(rel, entry);
      }
    }
  };
  visit(root);
  return out;
}

/** What changed from `a` to `b`: entries set (all fields) and paths removed. */
function diff(a: Tree, b: Tree, withTimes: boolean): { set: Record<string, Entry>; del: string[] } {
  const set: Record<string, Entry> = {};
  for (const [rel, entry] of b) {
    const old = a.get(rel);
    const same = old && (withTimes ? old.key === entry.key : sameIgnoringTime(old, entry));
    if (!same) {
      const { key: _key, ...plain } = entry;
      set[rel] = withTimes ? plain : { ...plain, t: undefined };
    }
  }
  const del = [...a.keys()].filter((rel) => !b.has(rel));
  return { set, del };
}

function sameIgnoringTime(a: Entry, b: Entry): boolean {
  return a.f === b.f && a.b === b.b && a.d === b.d && a.l === b.l && a.m === b.m;
}

let sessions = 0;

export interface Recorder {
  backend: Backend;
  /** Sets the options the next dispatches go under (until cleared with `{}`). */
  options(next: RecordOptions): void;
}

/**
 * Wraps `inner` so every call is recorded; the session is written after
 * the test file's last test. `roots`: the home (and the scratch working
 * folder, when the test runs from one).
 */
export function record(inner: Backend, config: { home: string; argv: string[]; cwd: string; env: Record<string, string> }, scheme: string, nativeFrame: boolean): Recorder {
  const dir = process.env.NOTER_RPC_RECORD!;
  const name = `${basename(Bun.main).replace(/\.test\.ts$/, "")}${sessions++ ? `.${sessions}` : ""}`;
  const cwdIsScratch = config.cwd !== REPO && !config.cwd.startsWith(`${REPO}/`) && config.cwd !== config.home;
  const roots: [string, string][] = [["<HOME>", config.home], ...(cwdIsScratch ? [["<CWD>", config.cwd] as [string, string]] : [])];
  // The OS user's name (the author a note is saved with): the replay gives its own.
  const user = userInfo().username;
  const tokens: [string, string][] = [...roots.map(([token, path]) => [path, token] as [string, string]), [REPO, "<REPO>"], ...(user.length >= 4 ? [[user, "<USER>"] as [string, string]] : [])];
  const hide = (value: unknown): unknown => {
    if (typeof value === "string") {
      let text = value;
      for (const [path, token] of tokens) text = text.split(path).join(token);
      return text;
    }
    if (Array.isArray(value)) return value.map(hide);
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [hide(key), hide(item)]));
    return value;
  };
  const known = new Map<string, Tree>(roots.map(([token]) => [token, new Map()]));
  const ops: unknown[] = [];
  let current: RecordOptions = {};
  let last = performance.now();

  /** The files the test changed since the last call. */
  const before = () => {
    for (const [token, path] of roots) {
      const now = scan(path, known.get(token)!);
      const { set, del } = diff(known.get(token)!, now, true);
      if (Object.keys(set).length || del.length) ops.push({ op: "files", root: token, set: Object.entries(hideEntries(set)), del });
      known.set(token, now);
    }
    const waited = Math.round(performance.now() - last);
    return waited;
  };
  const hideEntries = (set: Record<string, Entry>) => Object.fromEntries(Object.entries(set).map(([rel, entry]) => [rel, entry.f !== undefined ? { ...entry, f: hide(entry.f) } : entry.l !== undefined ? { ...entry, l: hide(entry.l) } : entry]));
  const after = () => {
    const changed: Record<string, unknown> = {};
    for (const [token, path] of roots) {
      const now = scan(path, known.get(token)!);
      const { set, del } = diff(known.get(token)!, now, false);
      if (Object.keys(set).length || del.length) changed[token] = { set: hideEntries(set), del };
      known.set(token, now);
    }
    last = performance.now();
    return changed;
  };

  const backend: Backend = {
    dispatch(method, params) {
      const waited = before();
      const result = inner.dispatch(method, params);
      const files = after();
      ops.push({ op: "dispatch", method, params: hide(JSON.parse(params || "null")), result: hide(JSON.parse(result)), files, options: current, waited });
      return result;
    },
    queueOpen(paths) {
      before();
      ops.push({ op: "queueOpen", paths: hide(paths) });
      inner.queueOpen(paths);
      after();
    },
    queueMessage(button) {
      before();
      ops.push({ op: "queueMessage", button });
      inner.queueMessage(button);
      after();
    },
    takeHostCalls() {
      const waited = before();
      const calls = inner.takeHostCalls();
      ops.push({ op: "takeHostCalls", calls: hide(JSON.parse(calls)), clear: !!current.clearing, waited });
      after();
      return calls;
    },
    setClipboard(text) {
      before();
      ops.push({ op: "setClipboard", text });
      inner.setClipboard(text);
      after();
    },
    quit() {
      before();
      ops.push({ op: "quit" });
      inner.quit();
      after();
    },
  };

  // The files the session starts with.
  before();

  afterAll(() => {
    mkdirSync(dir, { recursive: true });
    const session = {
      name,
      config: hide({ argv: ["bun", ...config.argv.slice(1)], cwd: config.cwd, env: config.env, scheme, nativeFrame }),
      tools: Object.fromEntries(["pdftotext", "soffice", "libreoffice", "catdoc", "weasyprint", "java", "gio", "uv"].map((program) => [program, Bun.which(program) !== null])),
      ops,
    };
    writeFileSync(join(dir, `${name}.json.gz`), Bun.gzipSync(Buffer.from(JSON.stringify(session))));
  });

  return {
    backend,
    options(next) {
      current = next;
    },
  };
}
