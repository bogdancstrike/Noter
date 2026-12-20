/**
 * The end-to-end bridge's message handling (the X11 input and ffmpeg
 * screenshots need a real display and only run under `bun run e2e`).
 */
import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BrowserWindow } from "electrobun/bun";
import { dialogs } from "../../test/fakes/electrobun-bun";
import { describePath, e2eEnabled, handleE2EMessage, homePath, openFileDialog, showMessageBox, startE2E, takeDialogs } from "./e2e";

const saved = { ...process.env };
let logs: string[] = [];
let logSpy: ReturnType<typeof spyOn>;

beforeEach(() => {
  logs = [];
  logSpy = spyOn(console, "log").mockImplementation((...args: unknown[]) => void logs.push(args.join(" ")));
});

afterEach(() => {
  logSpy.mockRestore();
  process.env = { ...saved };
});

function fakeWindow() {
  const scripts: string[] = [];
  const handlers = new Map<string, () => void>();
  const window = {
    webview: {
      executeJavascript: (script: string) => void scripts.push(script),
      on: (event: string, handler: () => void) => void handlers.set(event, handler),
    },
    getFrame: () => ({ x: 100, y: 50, width: 800, height: 600 }),
  };
  return { window: window as unknown as BrowserWindow, scripts, handlers };
}

test("off unless NOTER_E2E names a bundle: messages pass through, nothing is injected", () => {
  delete process.env.NOTER_E2E;
  expect(e2eEnabled()).toBe(false);
  expect(handleE2EMessage('E2E {"op":"log","id":1,"text":"hi"}')).toBe(false);
  const { window, scripts, handlers } = fakeWindow();
  startE2E(window);
  expect(scripts).toEqual([]);
  expect(handlers.size).toBe(0);
});

test("when on, results, logs and bad requests are reported and acknowledged", async () => {
  const dir = mkdtempSync(join(tmpdir(), "noter-e2e-"));
  const bundle = join(dir, "bundle.js");
  writeFileSync(bundle, "window.__bundle = 1;");
  process.env.NOTER_E2E = bundle;
  process.env.NOTER_E2E_TIMEOUT = "100000";
  expect(e2eEnabled()).toBe(true);

  const { window, scripts, handlers } = fakeWindow();
  startE2E(window);
  expect(handlers.has("dom-ready")).toBe(true);

  expect(handleE2EMessage("plain view log")).toBe(false);
  expect(handleE2EMessage("E2E {not json")).toBe(true);
  expect(logs.some((line) => line.startsWith("E2E-LOG bad request"))).toBe(true);

  expect(handleE2EMessage('E2E {"op":"result","id":7,"name":"opens","ok":true,"ms":12}')).toBe(true);
  expect(handleE2EMessage('E2E {"op":"log","id":8,"text":"step"}')).toBe(true);
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(logs).toContain('E2E-RESULT {"name":"opens","ok":true,"ms":12}');
  expect(logs.some((line) => line.startsWith("E2E-LOG step | frame {\"x\":100"))).toBe(true);
  // Each request is acknowledged in the page, by id.
  expect(scripts).toContain("window.__e2eAck && window.__e2eAck(7, null)");
  expect(scripts).toContain("window.__e2eAck && window.__e2eAck(8, null)");
});

test("files: only inside the test's home folder, read as text or a listing", () => {
  const home = mkdtempSync(join(tmpdir(), "noter-e2e-home-"));
  expect(homePath("~/Noter/session.json", home)).toBe(join(home, "Noter", "session.json"));
  expect(homePath("Notes/a.md", home)).toBe(join(home, "Notes", "a.md"));
  expect(homePath("~", home)).toBe(home);
  expect(() => homePath("../elsewhere", home)).toThrow("outside");
  expect(() => homePath("/etc/passwd", home)).toThrow("outside");
  expect(() => homePath("~/../x", home)).toThrow("outside");

  mkdirSync(join(home, "Noter"));
  writeFileSync(join(home, "Noter", "b.json"), "{}");
  writeFileSync(join(home, "Noter", "a.txt"), "hello");
  expect(describePath(join(home, "missing"))).toEqual({ exists: false, isDirectory: false, text: null, entries: [] });
  expect(describePath(join(home, "Noter"))).toEqual({ exists: true, isDirectory: true, text: null, entries: ["a.txt", "b.json"] });
  expect(describePath(join(home, "Noter", "a.txt"))).toEqual({ exists: true, isDirectory: false, text: "hello", entries: [] });
});

test("answers carry a value; fs writes stay in the home folder; a restart is announced; a resumed run is told where to resume", async () => {
  const dir = mkdtempSync(join(tmpdir(), "noter-e2e-"));
  const bundle = join(dir, "bundle.js");
  writeFileSync(bundle, "window.__bundle = 1;");
  process.env.NOTER_E2E = bundle;
  process.env.NOTER_E2E_TIMEOUT = "100000";
  process.env.NOTER_E2E_RESUME = "Row 24: tabs come back";
  process.env.HOME = dir;

  const { window, scripts, handlers } = fakeWindow();
  startE2E(window);
  handlers.get("dom-ready")!();
  await new Promise((resolve) => setTimeout(resolve, 1100));
  // Wrapped so each document runs it once; the resume name comes first inside.
  expect(scripts[0]).toContain('window.__noterE2EStarted=true;\nwindow.__e2eResume = "Row 24: tabs come back";\nwindow.__bundle = 1;');

  handleE2EMessage('E2E {"op":"frame","id":20}');
  handleE2EMessage('E2E {"op":"fs","id":21,"action":"write","path":"~/Notes/x.md","text":"# X"}');
  await new Promise((resolve) => setTimeout(resolve, 5));
  handleE2EMessage('E2E {"op":"fs","id":22,"action":"read","path":"~/Notes/x.md"}');
  handleE2EMessage('E2E {"op":"fs","id":23,"action":"read","path":"../out"}');
  handleE2EMessage('E2E {"op":"fs","id":24,"action":"home","path":""}');
  handleE2EMessage('E2E {"op":"restart","id":25,"name":"Row 23: drafts"}');
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(readFileSync(join(dir, "Notes", "x.md"), "utf8")).toBe("# X");
  expect(scripts).toContain('window.__e2eAck && window.__e2eAck(20, null, {"x":100,"y":50,"width":800,"height":600,"zoom":null})');
  expect(scripts).toContain('window.__e2eAck && window.__e2eAck(22, null, {"exists":true,"isDirectory":false,"text":"# X","entries":[]})');
  expect(scripts.some((line) => line.startsWith("window.__e2eAck && window.__e2eAck(23, ") && line.includes("outside"))).toBe(true);
  expect(scripts).toContain(`window.__e2eAck && window.__e2eAck(24, null, ${JSON.stringify(dir)})`);
  expect(logs).toContain('E2E-RESTART {"name":"Row 23: drafts"}');
});

test("native dialogs are scripted in an end-to-end run: queued answers, what was asked, cancel when none is queued", async () => {
  process.env.NOTER_E2E = "/tmp/bundle.js";
  process.env.HOME = "/tmp/e2e-home";
  takeDialogs([{ button: 1 }, { paths: ["~/Notes/a.canvas"] }]);
  const asked = { title: "Unsaved changes", message: "Save this note before closing this note?", detail: "Untitled", buttons: ["Save", "Discard", "Cancel"], cancelId: 2 };
  expect(await showMessageBox(asked)).toEqual({ response: 1 });
  expect(await openFileDialog({ startingFolder: "/tmp/e2e-home", canChooseFiles: true })).toEqual(["/tmp/e2e-home/Notes/a.canvas"]);
  // Nothing queued: cancelled, never shown.
  expect(await showMessageBox(asked)).toEqual({ response: 2 });
  expect(await openFileDialog({ startingFolder: "/tmp/e2e-home" })).toEqual([]);
  const seen = takeDialogs();
  expect(seen.map((dialog) => [dialog.kind, dialog.message, dialog.answered])).toEqual([
    ["message", "Save this note before closing this note?", true],
    ["file", "/tmp/e2e-home", true],
    ["message", "Save this note before closing this note?", false],
    ["file", "/tmp/e2e-home", false],
  ]);
  expect(seen[0]!.buttons).toEqual(["Save", "Discard", "Cancel"]);
  expect(takeDialogs()).toEqual([]);
  // A path out of the test's home is refused.
  takeDialogs([{ paths: ["/etc/passwd"] }]);
  await expect(openFileDialog({})).rejects.toThrow(/outside the test's home/);
  takeDialogs();
});

test("outside an end-to-end run the real dialogs answer", async () => {
  delete process.env.NOTER_E2E;
  dialogs.message.push(1);
  expect((await showMessageBox({ message: "Sure?", buttons: ["Yes", "No"] })).response).toBe(1);
  expect(takeDialogs()).toEqual([]);
});

test("the scenario bundle runs once per document however often it is injected", () => {
  const { e2eGuarded } = require("./e2e") as typeof import("./e2e");
  const page = { __noterE2EStarted: false as boolean, runs: 0 };
  const code = e2eGuarded("window.runs += 1;");
  const run = new Function("window", code);
  run(page);
  run(page);
  run(page);
  expect(page.runs).toBe(1);
  // A new document (its own window) runs it again.
  const next = { __noterE2EStarted: false as boolean, runs: 0 };
  run(next);
  expect(next.runs).toBe(1);
  // A bundle with `export` inside a string still parses.
  expect(() => new Function("window", e2eGuarded("var s = `export default {}`;"))).not.toThrow();
});
