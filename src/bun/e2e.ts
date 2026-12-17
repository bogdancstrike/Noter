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
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { BrowserWindow } from "electrobun/bun";

type Point = [number, number];
type Request =
  | { op: "key"; id: number; combo: string }
  | { op: "type"; id: number; text: string }
  | { op: "click"; id: number; x: number; y: number; button?: number; double?: boolean; mods?: string[] }
  | { op: "move"; id: number; x: number; y: number }
  | { op: "drag"; id: number; from: Point; to: Point }
  | { op: "shot"; id: number; name: string; window?: boolean; dir?: string }
  | { op: "result"; id: number; name: string; ok: boolean; error?: string; ms: number }
  | { op: "log"; id: number; text: string }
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

function keycode(name: string): number {
  const { x11, display } = xInput();
  const sym = KEYSYM[name.toLowerCase()] ?? (name.length === 1 ? name.toLowerCase() : name);
  const keysym = x11.symbols.XStringToKeysym(ptr(new TextEncoder().encode(`${sym}\0`)));
  if (!keysym) throw new Error(`Unknown key "${name}"`);
  const code = x11.symbols.XKeysymToKeycode(display as never, keysym) as number;
  if (!code) throw new Error(`No keycode for "${name}"`);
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

/** Types text character by character, with Shift where a US layout needs it. */
function typeText(text: string): void {
  for (const char of text) {
    if (char === "\n") press([keycode("Return")]);
    else if (SHIFTED[char]) press([keycode("shift"), keycode(SHIFTED[char]!)]);
    else if (/[A-Z]/.test(char)) press([keycode("shift"), keycode(char.toLowerCase())]);
    else press([keycode(char)]);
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
const outDir = () => process.env.NOTER_E2E_OUT || join(process.cwd(), "build", "e2e");

function ack(id: number, error?: string): void {
  win?.webview.executeJavascript(`window.__e2eAck && window.__e2eAck(${id}, ${error ? JSON.stringify(error) : "null"})`);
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

async function handle(request: Request): Promise<void> {
  switch (request.op) {
    case "key":
      pressCombo(request.combo);
      break;
    case "type":
      typeText(request.text);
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
      moveTo(toScreen(...request.from));
      await sleep(40);
      button(1, true);
      const steps = 12;
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        moveTo(toScreen(request.from[0] + (request.to[0] - request.from[0]) * t, request.from[1] + (request.to[1] - request.from[1]) * t));
        await sleep(25);
      }
      await sleep(60);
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
  let request: Request;
  try {
    request = JSON.parse(msg.slice(4)) as Request;
  } catch {
    console.log(`E2E-LOG bad request: ${msg}`);
    return true;
  }
  handle(request).then(
    () => ack(request.id),
    (error: unknown) => ack(request.id, error instanceof Error ? error.message : String(error)),
  );
  return true;
}

/** Injects the scenario bundle once the page is ready; gives up after NOTER_E2E_TIMEOUT seconds. */
export function startE2E(window: BrowserWindow): void {
  if (!e2eEnabled()) return;
  win = window;
  const bundle = readFileSync(process.env.NOTER_E2E!, "utf8");
  let injected = false;
  const inject = () => {
    if (injected) return;
    injected = true;
    // The bundle waits for the app's first paint itself.
    window.webview.executeJavascript(bundle);
  };
  window.webview.on("dom-ready", () => setTimeout(inject, 1000));
  setTimeout(inject, 8000);
  const limit = Number(process.env.NOTER_E2E_TIMEOUT || 900) * 1000;
  setTimeout(() => {
    console.log('E2E-DONE {"passed":0,"failed":1,"timeout":true}');
    process.exit(2);
  }, limit);
}
