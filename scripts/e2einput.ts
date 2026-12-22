/**
 * What the end-to-end bridge does outside the page: real X11 input
 * through XTest (libXtst through bun:ffi), screenshots of the X display
 * with ffmpeg, X11 window properties with xprop, and the test home's
 * files. A test tool, never part of the app: scripts/e2e-driver.ts (a
 * small Bun script) runs the app under the virtual screen and carries
 * out, with this, the requests the app relays (`E2E-REQ` lines).
 *
 * Every request names page coordinates; `perform` turns them into screen
 * points with the window's frame (where the page's top-left is on screen).
 */

import { dlopen, FFIType, ptr } from "bun:ffi";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";

export type Point = [number, number];
/** Where the page is on screen; `zoom` is the page zoom (the Tauri app's interface size), 1 when absent. */
export type Frame = { x: number; y: number; width: number; height: number; zoom?: number };

/** The requests carried out here (the in-page harness's ops, src/e2e/harness.ts). */
export type InputRequest =
  | { op: "key"; id: number; combo: string }
  | { op: "type"; id: number; text: string }
  | { op: "click"; id: number; x: number; y: number; button?: number; double?: boolean; mods?: string[] }
  | { op: "move"; id: number; x: number; y: number }
  | { op: "hold"; id: number; keys: string[]; down: boolean }
  | { op: "drag"; id: number; from: Point; to: Point; hold?: number; slow?: boolean; cancel?: boolean }
  | { op: "shot"; id: number; name: string; window?: boolean; dir?: string }
  | { op: "fs"; id: number; action: "read" | "write" | "home" | "repo"; path: string; text?: string }
  | { op: "xprop"; id: number; name: string };

export const INPUT_OPS = new Set<string>(["key", "type", "click", "move", "hold", "drag", "shot", "fs", "xprop"]);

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

/** On Wayland (`bun run e2e --wayland`) input goes to scripts/e2e-wayland.py, through this FIFO. */
const WAYLAND = process.env.NOTER_E2E_WL_INPUT ?? "";
const wayland = (request: Record<string, unknown>) => appendFileSync(WAYLAND, `${JSON.stringify(request)}\n`);
const keysymName = (name: string) => KEYSYM[name.toLowerCase()] ?? (name.length === 1 ? name.toLowerCase() : name);

/** Keycodes already looked up, by key name: typing asks for the same few keys over and over. */
const keycodes = new Map<string, number>();

function keycode(name: string): number {
  const known = keycodes.get(name);
  if (known) return known;
  const { x11, display } = xInput();
  const sym = keysymName(name);
  // Held in a variable, so the buffer outlives the native call that reads it.
  const bytes = new TextEncoder().encode(`${sym}\0`);
  const keysym = x11.symbols.XStringToKeysym(ptr(bytes));
  if (!keysym) throw new Error(`Unknown key "${name}"`);
  const code = x11.symbols.XKeysymToKeycode(display as never, keysym) as number;
  if (!code) throw new Error(`No keycode for "${name}"`);
  keycodes.set(name, code);
  return code;
}

/** Keys by name: down together, then up. */
function press(names: string[]): void {
  if (WAYLAND) {
    hold(names, true);
    hold(names, false);
    return;
  }
  const codes = names.map(keycode);
  const { xtst, x11, display } = xInput();
  for (const code of codes) xtst.symbols.XTestFakeKeyEvent(display as never, code, 1, 0);
  for (const code of [...codes].reverse()) xtst.symbols.XTestFakeKeyEvent(display as never, code, 0, 0);
  x11.symbols.XSync(display as never, 0);
}

/** "ctrl+shift+p", "F2", "Escape": pressed together, then released. "ctrl++" is Ctrl and plus. */
function pressCombo(combo: string): void {
  const parts = combo.split("+").map((part) => part.trim()).filter(Boolean);
  if (combo.endsWith("++")) parts.push("plus");
  press(parts);
}

/**
 * The pause after each typed character (NOTER_E2E_KEY_GAP overrides it;
 * 0 types in one burst). The app's first shell crashed under a burst
 * of key events (XTest typing a sentence in under a millisecond;
 * docs/TASKS.md, row 95); typing stays paced like a fast typist, so a run
 * never depends on how a shell takes such bursts.
 */
export const KEY_GAP_MS = Number(process.env.NOTER_E2E_KEY_GAP ?? 5);

/** Types text character by character, with Shift where a US layout needs it, paced like fast typing. */
async function typeText(text: string): Promise<void> {
  for (const char of text) {
    if (char === "\n") press(["Return"]);
    else if (SHIFTED[char]) press(["shift", SHIFTED[char]!]);
    else if (/[A-Z]/.test(char)) press(["shift", char.toLowerCase()]);
    else press([char]);
    if (KEY_GAP_MS > 0) await sleep(KEY_GAP_MS);
  }
}

/** Holds keys down (true) or lets them go (false): the modifiers of a Ctrl-click or a Shift-click. */
function hold(names: string[], down: boolean): void {
  if (!names.length) return;
  if (WAYLAND) {
    for (const name of down ? names : [...names].reverse()) wayland({ op: "key", sym: keysymName(name), down });
    return;
  }
  const { xtst, x11, display } = xInput();
  for (const name of down ? names : [...names].reverse()) xtst.symbols.XTestFakeKeyEvent(display as never, keycode(name), down ? 1 : 0, 0);
  x11.symbols.XSync(display as never, 0);
}

function moveTo(point: Point): void {
  if (WAYLAND) return wayland({ op: "move", x: Math.round(point[0]), y: Math.round(point[1]) });
  const { xtst, x11, display } = xInput();
  xtst.symbols.XTestFakeMotionEvent(display as never, -1, Math.round(point[0]), Math.round(point[1]), 0);
  x11.symbols.XSync(display as never, 0);
}

function button(which: number, down: boolean): void {
  if (WAYLAND) return wayland({ op: "button", button: which, down });
  const { xtst, x11, display } = xInput();
  xtst.symbols.XTestFakeButtonEvent(display as never, which, down ? 1 : 0, 0);
  x11.symbols.XSync(display as never, 0);
}

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/* ------------------------------------------------------------------ *
 * Files, screenshots, window properties
 * ------------------------------------------------------------------ */

export const outDir = () => process.env.NOTER_E2E_OUT || join(process.cwd(), "build", "e2e");

/** The test's home folder: scripts/e2e.ts sets HOME to a throwaway one. */
export function testHome(): string {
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
export async function windowProperty(name: string): Promise<string> {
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

/**
 * Saves a PNG of the screen, or of the app window only (`frame`), into
 * <out>/shots or <out>/<dir> (the README screenshots use their own folder).
 */
export async function shot(name: string, frame: Frame | null, dir = "shots"): Promise<void> {
  const folder = join(outDir(), dir.replace(/[^\w.-]+/g, "_"));
  mkdirSync(folder, { recursive: true });
  const file = join(folder, `${name.replace(/[^\w.-]+/g, "_")}.png`);
  if (WAYLAND) {
    wayland({ op: "shot", file });
    await sleep(700);
    return;
  }
  if (process.platform !== "linux") {
    // The whole screen, by the system's own means.
    const grab = `Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $s = [Windows.Forms.Screen]::PrimaryScreen.Bounds; $b = New-Object Drawing.Bitmap $s.Width, $s.Height; [Drawing.Graphics]::FromImage($b).CopyFromScreen($s.Location, [Drawing.Point]::Empty, $s.Size); $b.Save($env:NOTER_SHOT)`;
    const command = process.platform === "darwin" ? ["screencapture", "-x", file] : ["powershell", "-NoProfile", "-Command", grab];
    const taken = Bun.spawn(command, { stdout: "ignore", stderr: "pipe", env: { ...process.env, NOTER_SHOT: file } });
    if ((await taken.exited) !== 0) throw new Error(`${command[0]}: ${await new Response(taken.stderr).text()}`);
    return;
  }
  const crop: string[] = [];
  if (frame) crop.push("-vf", `crop=${frame.width}:${frame.height}:${frame.x}:${frame.y}`);
  const proc = Bun.spawn(["ffmpeg", "-loglevel", "error", "-y", "-f", "x11grab", "-draw_mouse", "0", "-i", process.env.DISPLAY || ":0", ...crop, "-frames:v", "1", file], {
    stdout: "ignore",
    stderr: "pipe",
  });
  if ((await proc.exited) !== 0) throw new Error(`ffmpeg: ${await new Response(proc.stderr).text()}`);
}

/* ------------------------------------------------------------------ *
 * One request
 * ------------------------------------------------------------------ */

/**
 * Carries out one input, screenshot, file or property request. `frame` is
 * where the page is on screen (page coordinates + its x/y = screen points),
 * asked for when needed: a drag that moves the window must not chase it.
 * Answers with the request's value (files, properties) or undefined.
 */
export async function perform(request: InputRequest, frame: () => Frame): Promise<unknown> {
  const toScreen = (px: number, py: number): Point => {
    // (A Wayland app is not told where its window is: the shell adds that.)
    const at = WAYLAND ? { ...frame(), x: 0, y: 0 } : frame();
    // Page coordinates are CSS pixels: with the page zoomed, each is `zoom` screen pixels.
    const zoom = at.zoom ?? 1;
    return [at.x + px * zoom, at.y + py * zoom];
  };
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
      // Esc while the button is still down: the drag is called off, and the release drops nothing.
      if (request.cancel) {
        pressCombo("Escape");
        await sleep(150);
      }
      button(1, false);
      break;
    }
    case "shot":
      await shot(request.name, request.window ? frame() : null, request.dir);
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
    case "xprop":
      return windowProperty(request.name);
  }
  // Let GTK and WebKit deliver the event before the scenario goes on.
  await sleep(request.op === "type" ? 80 : 150);
}
