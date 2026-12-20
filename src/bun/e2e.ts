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

import { readFileSync } from "node:fs";
import { Utils, type BrowserWindow } from "electrobun/bun";
import { homePath, INPUT_OPS, perform, type Frame, type InputRequest } from "./e2einput";

export { describePath, homePath, KEY_GAP_MS } from "./e2einput";

type Request =
  | InputRequest
  | { op: "dialogs"; id: number; answers?: DialogAnswer[] }
  | { op: "result"; id: number; name: string; ok: boolean; error?: string; ms: number }
  | { op: "log"; id: number; text: string }
  | { op: "frame"; id: number }
  | { op: "restart"; id: number; name: string }
  | { op: "done"; id: number; passed: number; failed: number };

/** Whether this run is an end-to-end test run. */
export function e2eEnabled(): boolean {
  return !!process.env.NOTER_E2E;
}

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
function ack(id: number, error?: string, value?: unknown): void {
  const answer = value === undefined ? "" : `, ${JSON.stringify(value)}`;
  win?.webview.executeJavascript(`window.__e2eAck && window.__e2eAck(${id}, ${error ? JSON.stringify(error) : "null"}${answer})`);
}

async function handle(request: Request): Promise<unknown> {
  // Input, screenshots, files and window properties: the same code the Tauri driver runs (bun/e2einput.ts).
  if (INPUT_OPS.has(request.op)) return perform(request as InputRequest, () => win!.getFrame() as Frame);
  switch (request.op) {
    case "result":
      console.log(`E2E-RESULT ${JSON.stringify({ name: request.name, ok: request.ok, error: request.error, ms: request.ms })}`);
      return;
    case "log":
      console.log(`E2E-LOG ${request.text} | frame ${JSON.stringify(win?.getFrame())}`);
      return;
    case "dialogs":
      return takeDialogs(request.answers);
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
