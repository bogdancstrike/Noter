#!/usr/bin/env bun
/**
 * The shell check's steps, run by scripts/tauri-shell-check.sh inside
 * Xvfb and a private D-Bus session with a throwaway home (never run it
 * directly). Two runs of the real Tauri app on the same home:
 *
 *  1. the system's frame: the explorer shows a file made outside within a
 *     second, "Show in file manager" goes to the desktop's opener, a menu's
 *     Paste reads the clipboard, the desktop's dark setting reaches the page
 *     and back, the open queue and a second launch hand their files over,
 *     closing with an unsaved note asks (Cancel keeps the window, Discard
 *     closes it and the app), the window's place and size are written;
 *  2. the app's own bar (NOTER_FRAME=app): the window comes back where it
 *     was, the bar's maximise/restore/minimise/close buttons, a corner grip
 *     resizes (windowSetFrame), the edges and the bar ask the window
 *     manager for a resize and a move, the interface zoom works.
 *
 * Every request and message is in <out>/app-*.log (NOTER_RPC_LOG=1); the
 * window manager's view in <out>/wm.log; screenshots <out>/NN-*.png.
 */
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const [out, bin] = process.argv.slice(2) as [string, string];
const repo = resolve(import.meta.dir, "..");
const home = process.env.HOME!;
const vault = join(home, "Noter");
const python = process.env.XDRIVE_PYTHON ?? "python3";
if (!out || !bin || !home.startsWith(out)) throw new Error("run scripts/tauri-shell-check.sh, not this file");

let failures = 0;
const results: string[] = [];
function check(name: string, ok: boolean, detail = ""): boolean {
  const line = `${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`;
  console.log(line);
  results.push(line);
  if (!ok) failures++;
  return ok;
}

const sleep = (ms: number) => Bun.sleep(ms);

function x(...args: (string | number)[]): string {
  const run = Bun.spawnSync([python, join(repo, "scripts", "xdrive.py"), ...args.map(String)], { stdout: "pipe", stderr: "pipe" });
  return run.stdout.toString().trim();
}

let shotNumber = 0;
function shot(name: string): void {
  const file = join(out, `${String(++shotNumber).padStart(2, "0")}-${name}.png`);
  Bun.spawnSync(["ffmpeg", "-loglevel", "error", "-y", "-f", "x11grab", "-video_size", "1600x1000", "-i", process.env.DISPLAY!, "-frames:v", "1", file]);
}

type Geometry = { x: number; y: number; width: number; height: number };
function geometry(id: string): Geometry {
  const [gx, gy, width, height] = x("geometry", id).split(" ").map(Number);
  return { x: gx!, y: gy!, width: width!, height: height! };
}

/** The app, its stdout lines kept. */
class App {
  log: string;
  proc: ReturnType<typeof Bun.spawn>;
  constructor(name: string, env: Record<string, string> = {}, file = join(vault, "Welcome.noter.html")) {
    this.log = join(out, `app-${name}.log`);
    writeFileSync(this.log, "");
    this.proc = Bun.spawn([bin, file], { cwd: home, env: { ...process.env, ...env }, stdout: Bun.file(this.log), stderr: "inherit" });
  }
  lines(): string[] {
    return readFileSync(this.log, "utf8").split("\n");
  }
  count(line: string): number {
    return this.lines().filter((l) => l === line).length;
  }
  /** Waits until `line` has been printed more than `after` times; the ms it took, or -1. */
  async waitFor(line: string, after = this.count(line), limit = 5000): Promise<number> {
    const start = performance.now();
    while (performance.now() - start < limit) {
      if (this.count(line) > after) return Math.round(performance.now() - start);
      await sleep(20);
    }
    return -1;
  }
  get running(): boolean {
    return this.proc.exitCode === null && !this.proc.killed;
  }
  async exited(limit: number): Promise<boolean> {
    const start = performance.now();
    while (this.running && performance.now() - start < limit) await sleep(50);
    return !this.running;
  }
}

/** A process of this home named like `name` still running (a watcher's child left behind). */
function leftOver(name: string): boolean {
  const run = Bun.spawnSync(["pgrep", "-u", String(process.getuid?.() ?? ""), "-f", name], { stdout: "pipe" });
  for (const pid of run.stdout.toString().split("\n").filter(Boolean)) {
    try {
      if (readFileSync(`/proc/${pid}/environ`, "utf8").split("\0").includes(`HOME=${home}`)) return true;
    } catch {
      /* gone */
    }
  }
  return false;
}

/* ---- the home ---- */

mkdirSync(join(vault, "Projects"), { recursive: true });
// Made by the plugins request at start anyway; made here so the explorer's rows are where the clicks below expect them.
mkdirSync(join(vault, "plugins"), { recursive: true });
copyFileSync(join(repo, "examples", "sample.noter.html"), join(vault, "Welcome.noter.html"));
writeFileSync(join(vault, "Projects", "ideas.md"), "# Ideas\n");
// Drafts off: closing with an unsaved note then asks (with drafts on it keeps a draft and asks nothing).
writeFileSync(join(vault, "preferences.json"), JSON.stringify({ settings: { drafts: false } }));
const wm = Bun.spawn([python, join(repo, "scripts", "xdrive.py"), "wm", join(out, "wm.log")], { stdout: "inherit", stderr: "inherit" });
await sleep(500);
Bun.spawnSync(["gsettings", "set", "org.gnome.desktop.interface", "color-scheme", "default"]);

/* ---- 1. the system's frame ---- */

let app = new App("1");
check("the window opens with the note", (await app.waitFor("[rpc] openFile", 0, 20000)) >= 0);
await sleep(2500);
let win = x("find", "Noter  ");
let g = geometry(win);
check("the first window is most of the screen, centred", g.width === 1280 && g.height === 850 && g.x === 160 && g.y === 75, JSON.stringify(g));
shot("start");

// The explorer's live refresh: the window in front, a note made by another program.
x("click", g.x + 130, g.y + 640);
await sleep(800);
const changedBefore = app.count("[message] vaultChanged");
const listedBefore = app.count("[rpc] listVault");
writeFileSync(join(vault, "Fresh from outside.md"), "# Fresh\n");
const told = await app.waitFor("[message] vaultChanged", changedBefore, 3000);
const listed = await app.waitFor("[rpc] listVault", listedBefore, 3000);
check("a file made outside is listed again within a second", told >= 0 && listed >= 0 && listed <= 1000, `told after ${told} ms, listed after ${listed} ms`);
await sleep(500);
shot("explorer-refreshed");
// The app's own settings files in the vault folder set nothing off.
const quiet = app.count("[message] vaultChanged");
writeFileSync(join(vault, "session.json"), "{}");
writeFileSync(join(vault, ".hidden.md"), "x");
await sleep(800);
check("settings and hidden files in the vault folder are not changes", app.count("[message] vaultChanged") === quiet);

// "Show in file manager" on the Projects folder: the desktop's opener (recorded).
x("click", g.x + 70, g.y + 228, 3);
await sleep(700);
x("click", g.x + 70 + 99, g.y + 228 + 315);
await sleep(800);
const opened = existsSync(join(out, "xdg-open.log")) ? readFileSync(join(out, "xdg-open.log"), "utf8").trim() : "";
check("Show in file manager hands the folder to xdg-open", opened === join(vault, "Projects"), opened || "nothing");

// A menu's Paste reads the system clipboard (no WebKit permission prompt).
const owner = Bun.spawn([python, join(repo, "scripts", "xdrive.py"), "clipboard", " pasted from outside", "60"], { stdout: "pipe" });
await sleep(1000);
x("click", g.x + 100, g.y + 368); // the Overview page
await sleep(1500);
x("click", g.x + 1077, g.y + 207);
await sleep(300);
x("click", g.x + 1077, g.y + 207, 3);
await sleep(700);
const readBefore = app.count("[rpc] clipboardText");
x("click", g.x + 1077 - 171, g.y + 207 + 18);
check("Paste from the menu reads the clipboard", (await app.waitFor("[rpc] clipboardText", readBefore, 3000)) >= 0);
await sleep(800);
shot("pasted");

// The desktop's light/dark setting, followed while the window is open.
const schemeBefore = app.count("[message] systemScheme");
Bun.spawnSync(["gsettings", "set", "org.gnome.desktop.interface", "color-scheme", "prefer-dark"]);
const dark = await app.waitFor("[message] systemScheme", schemeBefore, 4000);
check("the desktop switched to dark: the page is told", dark >= 0, `${dark} ms`);
await sleep(1000);
shot("desktop-dark");
Bun.spawnSync(["gsettings", "set", "org.gnome.desktop.interface", "color-scheme", "default"]);
check("and back to light", (await app.waitFor("[message] systemScheme", schemeBefore + 1, 4000)) >= 0);
await sleep(1000);
shot("desktop-light");

// Files left in the open queue (the desktop's opener for an older launcher).
copyFileSync(join(vault, "Welcome.noter.html"), join(vault, "Queued.noter.html"));
const pathsBefore = app.count("[message] openPaths");
appendFileSync(join(vault, "open.queue"), `${join(vault, "Queued.noter.html")}\n`);
const queued = await app.waitFor("[message] openPaths", pathsBefore, 3000);
check("a file left in the open queue opens in the window", queued >= 0 && queued <= 1000, `${queued} ms`);
await sleep(1000);

// A second launch hands its file to this window and quits.
copyFileSync(join(vault, "Welcome.noter.html"), join(vault, "Handed.noter.html"));
const handedBefore = app.count("[message] openPaths");
const startedAt = performance.now();
const second = Bun.spawnSync([bin, "Noter/Handed.noter.html"], { cwd: home, stdout: "pipe", stderr: "pipe", timeout: 10000 });
const secondMs = Math.round(performance.now() - startedAt);
check("a second launch hands its file over and quits", second.exitCode === 0 && secondMs < 3000, `exit ${second.exitCode} after ${secondMs} ms`);
check("the first window opens the handed file", (await app.waitFor("[message] openPaths", handedBefore, 3000)) >= 0);
await sleep(1500);
shot("handed-over");

// Moved and resized as the window manager would; the place is kept when it closes.
x("configure", win, 100, 60, 1200, 800);
await sleep(600);

// Closing with an unsaved note (the paste above): the question, then Cancel keeps the window.
const askedBefore = app.count("[rpc] confirmDiscard");
x("close", win);
check("the window manager's close asks about the unsaved note", (await app.waitFor("[rpc] confirmDiscard", askedBefore, 4000)) >= 0);
await sleep(1000);
let dialog = x("find", "Unsaved changes");
check("the question is a native dialog", dialog !== "");
shot("close-asks");
if (dialog) {
  const d = geometry(dialog);
  x("click", d.x + 484, d.y + 161); // Cancel
}
await sleep(1500);
check("Cancel keeps the window open", app.running && x("find", "Unsaved changes") === "");
x("close", win);
await app.waitFor("[rpc] confirmDiscard", askedBefore + 1, 4000);
await sleep(1000);
dialog = x("find", "Unsaved changes");
if (dialog) {
  const d = geometry(dialog);
  x("click", d.x + 290, d.y + 161); // Discard
}
check("Discard closes the window and the app", await app.exited(5000));
const saved = existsSync(join(vault, "window.json")) ? JSON.parse(readFileSync(join(vault, "window.json"), "utf8")) : null;
check("the window's place and size are written", saved?.x === 100 && saved?.y === 60 && saved?.width === 1200 && saved?.height === 800, JSON.stringify(saved));
await sleep(500);
check("no watcher's child is left running (gsettings monitor)", !leftOver("gsettings monitor"));
owner.kill();

/* ---- 2. the app's own bar ---- */

app = new App("2", { NOTER_FRAME: "app" });
check("the window opens again", (await app.waitFor("[rpc] openFile", 0, 20000)) >= 0);
await sleep(2500);
win = x("find", "Noter  ");
g = geometry(win);
check("it comes back where it was", g.x === 100 && g.y === 60 && g.width === 1200 && g.height === 800, JSON.stringify(g));
shot("restored-own-bar");

const button = (fromRight: number) => [g.x + g.width - fromRight, g.y + 18] as const;
x("click", ...button(63));
await sleep(1000);
let state = x("state", win);
let now = geometry(win);
check("the bar's maximise button maximises", state.includes("_NET_WM_STATE_MAXIMIZED_VERT") && now.width === 1600 && now.height === 1000, `${state} ${JSON.stringify(now)}`);
shot("maximised");
x("click", 1600 - 63, 18);
await sleep(1000);
now = geometry(win);
check("and restores", !x("state", win).includes("MAXIMIZED") && now.width === 1200 && now.height === 800, JSON.stringify(now));

// A corner grip (the view's, windowSetFrame); the very edge is the window manager's (tao's own resize).
const setBefore = app.count("[rpc] windowSetFrame");
x("drag", g.x + g.width - 8, g.y + g.height - 8, g.x + g.width - 108, g.y + g.height - 108);
await sleep(1000);
now = geometry(win);
check("a corner grip resizes the window", app.count("[rpc] windowSetFrame") > setBefore && now.width === 1100 && now.height === 700, JSON.stringify(now));
const wmLog = () => readFileSync(join(out, "wm.log"), "utf8");
x("drag", g.x + 1098, g.y + 350, g.x + 1050, g.y + 350);
await sleep(500);
check("the right edge asks the window manager to resize", /_NET_WM_MOVERESIZE \S+ \[\d+, \d+, 3\]/.test(wmLog()));
x("drag", g.x + 600, g.y + 18, g.x + 650, g.y + 40);
await sleep(500);
check("the bar asks the window manager to move the window", /_NET_WM_MOVERESIZE \S+ \[\d+, \d+, 8\]/.test(wmLog()));

// The interface zoom (Electrobun's Linux webview has none). A click on the status bar first, for the keys.
now = geometry(win);
x("click", now.x + 800, now.y + now.height - 12);
await sleep(600);
const uiZoom = () => JSON.parse(readFileSync(join(vault, "preferences.json"), "utf8")).settings?.uiZoom ?? 1;
const zoomBefore = app.count("[rpc] setPageZoom");
const sizeBefore = uiZoom();
// One press; a second only if XTest's first key after the click was not taken (seen now and then under Xvfb).
x("key", "ctrl+equal");
await sleep(800);
if (uiZoom() === sizeBefore) {
  x("key", "ctrl+equal");
  await sleep(800);
}
check("Ctrl + makes the interface bigger", app.count("[rpc] setPageZoom") > zoomBefore && Math.abs(uiZoom() - sizeBefore - 0.1) < 1e-9, `uiZoom ${sizeBefore} -> ${uiZoom()}`);
shot("zoomed");
x("key", "ctrl+0");
await sleep(500);

// Minimise, then a second launch brings the window back with its file.
g = geometry(win);
x("click", g.x + g.width - 105, g.y + 18);
await sleep(1000);
check("the bar's minimise button minimises", x("state", win).startsWith("WM_STATE 3"), x("state", win));
const handBack = app.count("[message] openPaths");
Bun.spawnSync([bin, "Noter/Handed.noter.html"], { cwd: home, timeout: 10000 });
await app.waitFor("[message] openPaths", handBack, 3000);
await sleep(1000);
check("a second launch brings the minimised window back", x("state", win).startsWith("WM_STATE 1"), x("state", win));
shot("brought-back");

g = geometry(win);
x("click", g.x + g.width - 21, g.y + 18);
check("the bar's close button closes the app (nothing unsaved)", await app.exited(5000));
await sleep(500);
check("no watcher's child is left running", !leftOver("gsettings monitor"));

wm.kill();
writeFileSync(join(out, "results.txt"), `${results.join("\n")}\n`);
console.log(failures ? `${failures} check(s) failed` : `all ${results.length} checks passed`);
process.exit(failures ? 1 : 0);
