/**
 * The end-to-end bridge: lets a test drive the real app, as a person
 * would, when (and only when) the environment variable `NOTER_E2E` names
 * a scenario bundle. scripts/e2e.ts sets it; a normal start never does,
 * and then nothing here runs.
 *
 * - When the page is ready the bundle (built from src/e2e/) is injected
 *   into the webview with `executeJavascript`.
 * - The bundle talks back through the existing `logToBun` message, one
 *   JSON request a line, prefixed `E2E `: `{op, id, …}`.
 * - Input is real: keys and clicks go through X11's XTest extension
 *   (libXtst through bun:ffi), so they pass through GTK and WebKit exactly
 *   like a person's. That is what makes a shortcut test mean something.
 * - Screenshots are taken from the X display with ffmpeg.
 * - Each request is answered by calling `window.__e2eAck(id, error)` in
 *   the page, so a scenario waits for its key or click to land.
 *
 * Results go to stdout as `E2E-RESULT {json}` lines; `done` exits the app
 * with 0 when every scenario passed, 1 otherwise.
 */

import { dlopen, FFIType, ptr } from "bun:ffi";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { Utils, type BrowserWindow } from "electrobun/bun";

type Point = [number, number];
type Request =
  | { op: "key"; id: number; combo: string }
  | { op: "type"; id: number; text: string }
  | { op: "click"; id: number; x: number; y: number; button?: number; double?: boolean; mods?: string[] }
  | { op: "move"; id: number; x: number; y: number }
  | { op: "hold"; id: number; keys: string[]; down: boolean }
  | { op: "dialogs"; id: number; answers?: DialogAnswer[] }
  | { op: "drag"; id: number; from: Point; to: Point; hold?: number; slow?: boolean }
  | { op: "shot"; id: number; name: string; window?: boolean; dir?: string }
  | { op: "result"; id: number; name: string; ok: boolean; error?: string; ms: number }
  | { op: "log"; id: number; text: string }
  | { op: "fs"; id: number; action: "read" | "write" | "home" | "repo"; path: string; text?: string }
  | { op: "xprop"; id: number; name: string }
  | { op: "frame"; id: number }
  | { op: "restart"; id: number; name: string }
  | { op: "done"; id: number; passed: number; failed: number };

/** Whether this run is an end-to-end test run. */
export function e2eEnabled(): boolean {
  return !!process.env.NOTER_E2E;
}

/* ------------------------------------------------------------------ *
 * X11 input through XTest
 * ------------------------------------------------------------------ */

function openX11() {
  return dlopen("libX11.so.6", {
    XOpenDisplay: { args: [FFIType.ptr], returns: FFIType.ptr },
    XStringToKeysym: { args: [FFIType.ptr], returns: FFIType.u64 },
    XKeysymToKeycode: { args: [FFIType.ptr, FFIType.u64], returns: FFIType.u8 },
    XSync: { args: [FFIType.ptr, FFIType.i32], returns: FFIType.i32 },
  });
}

function openXtst() {
  return dlopen("libXtst.so.6", {
    XTestFakeKeyEvent: { args: [FFIType.ptr, FFIType.u32, FFIType.i32, FFIType.u64], returns: FFIType.i32 },
    XTestFakeButtonEvent: { args: [FFIType.ptr, FFIType.u32, FFIType.i32, FFIType.u64], returns: FFIType.i32 },
    XTestFakeMotionEvent: { args: [FFIType.ptr, FFIType.i32, FFIType.i32, FFIType.i32, FFIType.u64], returns: FFIType.i32 },
  });
}

type X = { display: unknown; x11: ReturnType<typeof openX11>; xtst: ReturnType<typeof openXtst> };
let x: X | null = null;

function xInput(): X {
  if (x) return x;
  const x11 = openX11();
  const xtst = openXtst();
  const display = x11.symbols.XOpenDisplay(null);
  if (!display) throw new Error("Could not open the X display for test input");
  x = { display, x11, xtst };
  return x;
}

/** Names a person writes, mapped to X keysym names. */
const KEYSYM: Record<string, string> = {
  ctrl: "Control_L", control: "Control_L", shift: "Shift_L", alt: "Alt_L", meta: "Super_L", super: "Super_L",
  enter: "Return", return: "Return", esc: "Escape", escape: "Escape", tab: "Tab", space: "space",
  backspace: "BackSpace", delete: "Delete", del: "Delete", up: "Up", down: "Down", left: "Left", right: "Right",
  home: "Home", end: "End", pageup: "Prior", pagedown: "Next", menu: "Menu",
  ",": "comma", ".": "period", "/": "slash", "-": "minus", "=": "equal", "[": "bracketleft", "]": "bracketright",
  ";": "semicolon", "'": "apostrophe", "`": "grave", "\\": "backslash", " ": "space",
};

/** Characters that need Shift on a US layout, and the key that makes them. */
const SHIFTED: Record<string, string> = {
  "!": "1", "@": "2", "#": "3", $: "4", "%": "5", "^": "6", "&": "7", "*": "8", "(": "9", ")": "0",
  _: "minus", "+": "equal", "{": "bracketleft", "}": "bracketright", ":": "semicolon", '"': "apostrophe",
  "~": "grave", "|": "backslash", "<": "comma", ">": "period", "?": "slash",
};

/** Keycodes already looked up, by key name: typing asks for the same few keys over and over. */
const keycodes = new Map<string, number>();

function keycode(name: string): number {
  const known = keycodes.get(name);
  if (known) return known;
  const { x11, display } = xInput();
  const sym = KEYSYM[name.toLowerCase()] ?? (name.length === 1 ? name.toLowerCase() : name);
  // Held in a variable, so the buffer outlives the native call that reads it.
  const bytes = new TextEncoder().encode(`${sym}\0`);
  const keysym = x11.symbols.XStringToKeysym(ptr(bytes));
  if (!keysym) throw new Error(`Unknown key "${name}"`);
  const code = x11.symbols.XKeysymToKeycode(display as never, keysym) as number;
  if (!code) throw new Error(`No keycode for "${name}"`);
  keycodes.set(name, code);
  return code;
}

function press(codes: number[]): void {
  const { xtst, x11, display } = xInput();
  for (const code of codes) xtst.symbols.XTestFakeKeyEvent(display as never, code, 1, 0);
  for (const code of [...codes].reverse()) xtst.symbols.XTestFakeKeyEvent(display as never, code, 0, 0);
  x11.symbols.XSync(display as never, 0);
}

/** "ctrl+shift+p", "F2", "Escape": pressed together, then released. "ctrl++" is Ctrl and plus. */
function pressCombo(combo: string): void {
  const parts = combo.split("+").map((part) => part.trim()).filter(Boolean);
  if (combo.endsWith("++")) parts.push("plus");
  press(parts.map(keycode));
}

/**
 * The pause after each typed character (NOTER_E2E_KEY_GAP overrides it;
 * 0 types in one burst). Electrobun reports every key press and release
 * to the Bun worker through a threadsafe FFI callback, and on Bun 1.3.13
 * (Electrobun 1.18's own) a burst of those — XTest typing a sentence in
 * under a millisecond — corrupted the worker's heap: a segfault in
 * `FFI_Callback_threadsafe_call`, or the GC spinning forever (docs/TASKS.md,
 * row 95). The app now runs on Bun 1.4 (electrobun.config.ts
 * `bunVersion`), where bursts are fine; typing stays paced like a fast
 * typist anyway, so a run never depends on that again.
 */
export const KEY_GAP_MS = Number(process.env.NOTER_E2E_KEY_GAP ?? 5);

/** Types text character by character, with Shift where a US layout needs it, paced like fast typing. */
async function typeText(text: string): Promise<void> {
  for (const char of text) {
    if (char === "\n") press([keycode("Return")]);
    else if (SHIFTED[char]) press([keycode("shift"), keycode(SHIFTED[char]!)]);
    else if (/[A-Z]/.test(char)) press([keycode("shift"), keycode(char.toLowerCase())]);
    else press([keycode(char)]);
    if (KEY_GAP_MS > 0) await sleep(KEY_GAP_MS);
  }
}

/** Holds keys down (true) or lets them go (false): the modifiers of a Ctrl-click or a Shift-click. */
function hold(names: string[], down: boolean): void {
  if (!names.length) return;
  const { xtst, x11, display } = xInput();
  for (const name of down ? names : [...names].reverse()) xtst.symbols.XTestFakeKeyEvent(display as never, keycode(name), down ? 1 : 0, 0);
  x11.symbols.XSync(display as never, 0);
}

function moveTo(point: Point): void {
  const { xtst, x11, display } = xInput();
  xtst.symbols.XTestFakeMotionEvent(display as never, -1, Math.round(point[0]), Math.round(point[1]), 0);
  x11.symbols.XSync(display as never, 0);
}

function button(which: number, down: boolean): void {
  const { xtst, x11, display } = xInput();
  xtst.symbols.XTestFakeButtonEvent(display as never, which, down ? 1 : 0, 0);
  x11.symbols.XSync(display as never, 0);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/* ------------------------------------------------------------------ *
 * The bridge
 * ------------------------------------------------------------------ */

let win: BrowserWindow | null = null;

/* ------------------------------------------------------------------ *
 * Native dialogs
 * ------------------------------------------------------------------ */

/**
 * A native dialog (GTK's message box, file chooser) runs a modal loop
 * that stops this process from reading the bridge, so a scenario could
 * neither see it nor press its buttons: the run would hang. In an
 * end-to-end run the dialogs are scripted instead. A scenario queues the
 * answers (`t.answerDialogs`), every dialog the app asks for takes the
 * next one, and what it asked (its message or starting folder) is kept
 * for the scenario to check (`t.dialogs`). A dialog with no answer queued
 * is cancelled, never shown. Outside an end-to-end run they are the
 * real dialogs.
 */
export type DialogAnswer = {
  /** A message box: the index of the button pressed. */
  button?: number;
  /** A file chooser: the paths chosen, in the test's home folder (`~/x` or relative to it). */
  paths?: string[];
};

/** What a scripted dialog asked, for `t.dialogs`. */
export type DialogSeen = { kind: "message" | "file"; title: string; message: string; detail: string; buttons: string[]; answered: boolean };

const dialogAnswers: DialogAnswer[] = [];
const dialogsSeen: DialogSeen[] = [];

/** The next scripted answer for a dialog, or null outside an end-to-end run. */
export function scriptedDialog(kind: DialogSeen["kind"], options: Record<string, unknown>): DialogAnswer | null {
  if (!e2eEnabled()) return null;
  const answer = dialogAnswers.shift() ?? null;
  const text = (key: string) => (typeof options[key] === "string" ? (options[key] as string) : "");
  dialogsSeen.push({
    kind,
    title: text("title"),
    message: text("message") || text("startingFolder"),
    detail: text("detail"),
    buttons: Array.isArray(options.buttons) ? options.buttons.map(String) : [],
    answered: !!answer,
  });
  console.log(`E2E-LOG ${kind} dialog: ${text("message") || text("startingFolder")}${answer ? "" : " (no answer queued: cancelled)"}`);
  return answer ?? (kind === "message" ? { button: typeof options.cancelId === "number" ? options.cancelId : 1 } : { paths: [] });
}

/** `Utils.showMessageBox`, scripted in an end-to-end run. */
export async function showMessageBox(options: Parameters<typeof Utils.showMessageBox>[0]): Promise<{ response: number }> {
  const scripted = scriptedDialog("message", options as Record<string, unknown>);
  if (scripted) return { response: scripted.button ?? 0 };
  return Utils.showMessageBox(options);
}

/** `Utils.openFileDialog`, scripted in an end-to-end run. */
export async function openFileDialog(options: Parameters<typeof Utils.openFileDialog>[0]): Promise<string[]> {
  const scripted = scriptedDialog("file", options as Record<string, unknown>);
  // The test's home, or the repository's own files (a scenario opening the README).
  const repo = process.env.NOTER_E2E_REPO;
  if (scripted) return (scripted.paths ?? []).map((path) => (repo && path.startsWith(`${repo}/`) && !path.includes("/../") ? path : homePath(path)));
  return Utils.openFileDialog(options);
}

/** Queues answers (when given) and hands back, then forgets, the dialogs asked since the last call. */
export function takeDialogs(answers?: DialogAnswer[]): DialogSeen[] {
  if (answers) dialogAnswers.splice(0, dialogAnswers.length, ...answers);
  return dialogsSeen.splice(0, dialogsSeen.length);
}
const outDir = () => process.env.NOTER_E2E_OUT || join(process.cwd(), "build", "e2e");

function ack(id: number, error?: string, value?: unknown): void {
  const answer = value === undefined ? "" : `, ${JSON.stringify(value)}`;
  win?.webview.executeJavascript(`window.__e2eAck && window.__e2eAck(${id}, ${error ? JSON.stringify(error) : "null"}${answer})`);
}

/** The test's home folder: scripts/e2e.ts sets HOME to a throwaway one. */
function testHome(): string {
  return process.env.HOME || homedir();
}

/**
 * A path in the test's home folder (`~/x` or relative to it). Anything
 * that leads out of it is refused: a scenario only ever looks at its own
 * throwaway home.
 */
export function homePath(path: string, home = testHome()): string {
  const full = resolve(home, path.replace(/^~(?=\/|$)/, "."));
  const rel = relative(home, full);
  if (rel.startsWith("..") || resolve(home, rel) !== full) throw new Error(`${path} is outside the test's home folder`);
  return full;
}

/** What `t.file` reports. */
export function describePath(full: string): { exists: boolean; isDirectory: boolean; text: string | null; entries: string[] } {
  if (!existsSync(full)) return { exists: false, isDirectory: false, text: null, entries: [] };
  if (statSync(full).isDirectory()) return { exists: true, isDirectory: true, text: null, entries: readdirSync(full).sort() };
  return { exists: true, isDirectory: false, text: readFileSync(full, "utf8"), entries: [] };
}

/** An X11 property of the app's window, read with xprop (the window is found by its title, through xwininfo). */
async function windowProperty(name: string): Promise<string> {
  const run = async (cmd: string[]) => {
    const proc = Bun.spawn(cmd, { stdout: "pipe", stderr: "pipe" });
    const out = await new Response(proc.stdout).text();
    if ((await proc.exited) !== 0) throw new Error(`${cmd[0]}: ${await new Response(proc.stderr).text()}`);
    return out;
  };
  // Without a window manager the app's top-level windows are children of the root.
  const tree = await run(["xwininfo", "-root", "-children"]);
  const ids = [...tree.matchAll(/^\s+(0x[0-9a-f]+) "([^"]*)"/gim)].map((match) => match[1]!);
  const props: string[] = [];
  for (const id of ids) {
    const out = await run(["xprop", "-id", id, name]).catch(() => "");
    if (out && !/not found|no such/i.test(out)) props.push(out.trim());
  }
  if (!props.length) throw new Error(`no window has ${name}`);
  return props.join("\n");
}

/** Page coordinates to screen coordinates: the page fills the window (the title bar is drawn in it). */
function toScreen(px: number, py: number): Point {
  const frame = win!.getFrame();
  return [frame.x + px, frame.y + py];
}

/**
 * Saves a PNG of the screen, or of the app window only (`window`), into
 * <out>/shots or <out>/<dir> (the README screenshots use their own folder).
 */
async function shot(name: string, window = false, dir = "shots"): Promise<void> {
  const folder = join(outDir(), dir.replace(/[^\w.-]+/g, "_"));
  mkdirSync(folder, { recursive: true });
  const file = join(folder, `${name.replace(/[^\w.-]+/g, "_")}.png`);
  const crop: string[] = [];
  if (window && win) {
    const frame = win.getFrame();
    crop.push("-vf", `crop=${frame.width}:${frame.height}:${frame.x}:${frame.y}`);
  }
  const proc = Bun.spawn(["ffmpeg", "-loglevel", "error", "-y", "-f", "x11grab", "-draw_mouse", "0", "-i", process.env.DISPLAY || ":0", ...crop, "-frames:v", "1", file], {
    stdout: "ignore",
    stderr: "pipe",
  });
  if ((await proc.exited) !== 0) throw new Error(`ffmpeg: ${await new Response(proc.stderr).text()}`);
}

async function handle(request: Request): Promise<unknown> {
  switch (request.op) {
    case "key":
      pressCombo(request.combo);
      break;
    case "type":
      await typeText(request.text);
      break;
    case "hold":
      hold(request.keys, request.down);
      break;
    case "move":
      moveTo(toScreen(request.x, request.y));
      break;
    case "click": {
      moveTo(toScreen(request.x, request.y));
      await sleep(40);
      hold(request.mods ?? [], true);
      // GTK must see the modifier down before the button, or the click goes without it.
      if (request.mods?.length) await sleep(60);
      try {
        for (let i = 0; i < (request.double ? 2 : 1); i++) {
          button(request.button ?? 1, true);
          button(request.button ?? 1, false);
          if (request.double) await sleep(40);
        }
      } finally {
        if (request.mods?.length) await sleep(60);
        hold(request.mods ?? [], false);
      }
      break;
    }
    case "drag": {
      // Screen points fixed at the start: a drag that moves or resizes the
      // window (its edge grips) must not chase the window as it goes.
      const [fromX, fromY] = toScreen(...request.from);
      const [toX, toY] = toScreen(...request.to);
      moveTo([fromX, fromY]);
      await sleep(40);
      button(1, true);
      const steps = request.slow ? 40 : 12;
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        moveTo([fromX + (toX - fromX) * t, fromY + (toY - fromY) * t]);
        await sleep(request.slow ? 40 : 25);
      }
      if (request.slow) {
        // A native drag's session starts after the first moves: a few more
        // over the target, so it sees the pointer there before the release.
        for (const dx of [2, -2, 1, 0]) {
          moveTo([toX + dx, toY]);
          await sleep(60);
        }
      }
      // WebKitGTK answers drag motion one move at a time and can miss the
      // last one: a hand never stops dead, so nudge a pixel and back while
      // holding, and the page hears where the pointer ended. Sideways, so
      // the nudge never crosses a row's top or bottom edge.
      // Just before letting go, so a page that changed under a still
      // pointer (a folded page opening) hears it again too.
      const hold = request.hold ?? 60;
      await sleep(Math.max(0, hold - 80));
      for (const dx of [1, 0]) {
        moveTo([toX + dx, toY]);
        await sleep(40);
      }
      button(1, false);
      break;
    }
    case "shot":
      await shot(request.name, request.window, request.dir);
      break;
    case "result":
      console.log(`E2E-RESULT ${JSON.stringify({ name: request.name, ok: request.ok, error: request.error, ms: request.ms })}`);
      return;
    case "log":
      console.log(`E2E-LOG ${request.text} | frame ${JSON.stringify(win?.getFrame())}`);
      return;
    case "fs": {
      if (request.action === "home") return testHome();
      if (request.action === "repo") return process.env.NOTER_E2E_REPO ?? process.cwd();
      const full = homePath(request.path);
      if (request.action === "write") {
        mkdirSync(dirname(full), { recursive: true });
        writeFileSync(full, request.text ?? "", "utf8");
        return;
      }
      return describePath(full);
    }
    case "dialogs":
      return takeDialogs(request.answers);
    case "xprop":
      return windowProperty(request.name);
    case "frame": {
      // With the page zoom WebKit reports, so a test can tell the interface size took.
      let zoom: number | null = null;
      try {
        zoom = win?.webview.getPageZoom() ?? null;
      } catch {
        /* not every build can say */
      }
      return { ...win?.getFrame(), zoom };
    }
    case "restart":
      // scripts/e2e.ts starts the app again once this process has ended.
      console.log(`E2E-RESTART ${JSON.stringify({ name: request.name })}`);
      return;
    case "done":
      console.log(`E2E-DONE ${JSON.stringify({ passed: request.passed, failed: request.failed })}`);
      setTimeout(() => process.exit(request.failed ? 1 : 0), 300);
      return;
  }
  // Let GTK and WebKit deliver the event before the scenario goes on.
  await sleep(request.op === "type" ? 80 : 150);
}

/**
 * Takes a `logToBun` line; true when it was an end-to-end request (so it
 * is not printed as an ordinary view log).
 */
export function handleE2EMessage(msg: string): boolean {
  if (!e2eEnabled() || !msg.startsWith("E2E ")) return false;
  if (watching) watchdog();
  let request: Request;
  try {
    request = JSON.parse(msg.slice(4)) as Request;
  } catch {
    console.log(`E2E-LOG bad request: ${msg}`);
    return true;
  }
  handle(request).then(
    (value) => ack(request.id, undefined, value),
    (error: unknown) => ack(request.id, error instanceof Error ? error.message : String(error)),
  );
  return true;
}

/** The bundle wrapped so a document runs it once, however often it is injected. */
export function e2eGuarded(bundle: string): string {
  return `(function(){if(window.__noterE2EStarted)return;window.__noterE2EStarted=true;\n${bundle}\n})();`;
}

/** Injects the scenario bundle once the page is ready; gives up after NOTER_E2E_TIMEOUT seconds. */
export function startE2E(window: BrowserWindow): void {
  if (!e2eEnabled()) return;
  win = window;
  // After a restart (`t.quitAndRestart`), the scenario to pick up again.
  const resume = process.env.NOTER_E2E_RESUME;
  const bundle = `${resume ? `window.__e2eResume = ${JSON.stringify(resume)};\n` : ""}${readFileSync(process.env.NOTER_E2E!, "utf8")}`;
  // Injected on every dom-ready and twice more as a fallback, each document
  // running it once (the page's own guard): a dom-ready can belong to a
  // document the app's page then replaces, and a bundle put only there
  // was lost with it (the run then waited for its whole time-out). Before
  // Electrobun's string patch dom-ready never arrived, so only the 8 s
  // fallback ran. The bundle waits for the app's first paint itself.
  const inject = () => window.webview.executeJavascript(e2eGuarded(bundle));
  window.webview.on("dom-ready", () => setTimeout(inject, 1000));
  setTimeout(inject, 8000);
  setTimeout(inject, 20000);
  watchdog();
}

/**
 * Gives up when the scenarios have sent nothing for NOTER_E2E_TIMEOUT
 * seconds (no bundle ran, or a scenario hangs). Every request starts the
 * wait again: the whole suite runs far longer than any one silence, and a
 * fixed limit from the start cut a healthy full run off half way.
 */
let watching: ReturnType<typeof setTimeout> | null = null;
function watchdog(): void {
  if (watching) clearTimeout(watching);
  const limit = Number(process.env.NOTER_E2E_TIMEOUT || 900) * 1000;
  watching = setTimeout(() => {
    console.log('E2E-DONE {"passed":0,"failed":1,"timeout":true}');
    process.exit(2);
  }, limit);
}
