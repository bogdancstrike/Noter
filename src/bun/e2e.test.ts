/**
 * The end-to-end bridge's message handling (the X11 input and ffmpeg
 * screenshots need a real display and only run under `bun run e2e`).
 */
import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BrowserWindow } from "electrobun/bun";
import { e2eEnabled, handleE2EMessage, startE2E } from "./e2e";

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
