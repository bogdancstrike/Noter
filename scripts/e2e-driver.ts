#!/usr/bin/env bun
/**
 * Runs the Tauri app for an end-to-end run and carries out what it cannot:
 * real X11 input, screenshots, the test home's files, window properties.
 *
 *   xvfb-run … dbus-run-session -- bun scripts/e2e-driver.ts <noter-tauri> [args…]
 *
 * scripts/e2e.ts starts this under the virtual screen (so it shares the
 * app's DISPLAY and X authority) with NOTER_E2E* in the environment. The
 * app (desktop/src/e2e.rs) prints the page's input requests as
 * `E2E-REQ {"request":…,"frame":…}`; this does them with src/bun/e2einput.ts
 * (the same code the Electrobun app runs in-process) and answers on the
 * app's stdin with `E2E-ACK {"id":…,"error":…,"value":…}`. Every other
 * line of the app's stdout and stderr is passed through, so scripts/e2e.ts
 * reads E2E-RESULT/DONE/RESTART/LOG as it does from the Electrobun app.
 * Exits with the app's exit code.
 */
import { perform, type Frame, type InputRequest } from "../src/bun/e2einput";

const [app, ...args] = process.argv.slice(2);
if (!app) {
  console.error("usage: bun scripts/e2e-driver.ts <noter-tauri> [args…]");
  process.exit(2);
}

const proc = Bun.spawn([app, ...args], { stdin: "pipe", stdout: "pipe", stderr: "pipe", env: process.env });

/** One request at a time, in the order the page sent them (it waits for each anyway). */
let queue: Promise<void> = Promise.resolve();

function answer(id: number, error?: string, value?: unknown): void {
  const reply: Record<string, unknown> = { id, error: error ?? null };
  if (value !== undefined) reply.value = value;
  try {
    proc.stdin.write(`E2E-ACK ${JSON.stringify(reply)}\n`);
    proc.stdin.flush();
  } catch {
    /* the app has gone */
  }
}

function request(text: string): void {
  let parsed: { request: InputRequest; frame: Frame };
  try {
    parsed = JSON.parse(text);
  } catch {
    console.log(`E2E-LOG bad request from the app: ${text}`);
    return;
  }
  const { request, frame } = parsed;
  queue = queue.then(() =>
    perform(request, () => frame).then(
      (value) => answer(request.id, undefined, value),
      (error: unknown) => answer(request.id, error instanceof Error ? error.message : String(error)),
    ),
  );
}

async function pass(stream: ReadableStream<Uint8Array>, out: (line: string) => void): Promise<void> {
  const decoder = new TextDecoder();
  let rest = "";
  for await (const chunk of stream) {
    rest += decoder.decode(chunk, { stream: true });
    const lines = rest.split("\n");
    rest = lines.pop() ?? "";
    for (const line of lines) {
      const at = line.indexOf("E2E-REQ ");
      if (at >= 0) request(line.slice(at + 8));
      else out(line);
    }
  }
  if (rest) out(rest);
}

const stop = (signal: NodeJS.Signals) => () => proc.kill(signal === "SIGINT" ? "SIGINT" : "SIGTERM");
process.on("SIGTERM", stop("SIGTERM"));
process.on("SIGINT", stop("SIGINT"));

await Promise.all([pass(proc.stdout, (line) => console.log(line)), pass(proc.stderr, (line) => console.error(line))]);
process.exit(await proc.exited);
