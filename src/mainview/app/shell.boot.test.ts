/**
 * index.ts, starting up: a file opened from the desktop wins over the
 * welcome note, and settings that cannot be read leave the defaults in
 * place rather than stopping the app. (One boot per test file: the
 * backend is primed before it.)
 */
import { beforeAll, expect, test } from "bun:test";
import { backend, boot, until } from "../../../test/app";
import { emptyDoc, paragraph } from "../../shared/document";

const opened = emptyDoc("From the desktop");
opened.pages[0]!.blocks = [paragraph("Opened at start")];

const logged: unknown[][] = [];

beforeAll(async () => {
  // The failure is logged, not shown: kept here to check it.
  const realError = console.error;
  console.error = (...args: unknown[]) => void logged.push(args);
  backend.on("settings", () => {
    throw new Error("unreadable settings");
  });
  backend.on("takeOpenRequests", () => ({ paths: ["/desktop/asked.noter.html"] }));
  backend.on("openFile", ({ path }: { path: string }) => ({ doc: opened, path, format: "noter", message: "Opened" }));
  try {
    await boot();
    const { state } = await import("../state");
    await until(() => state.path === "/desktop/asked.noter.html", 3000, "the desktop's file");
  } finally {
    console.error = realError;
  }
});

test("the file the desktop asked for is open in front, with the settings at their defaults", async () => {
  const { state } = await import("../state");
  const { settings } = await import("../settings");
  await until(() => state.path === "/desktop/asked.noter.html", 3000, "the desktop's file");
  expect(state.doc.title).toBe("From the desktop");
  expect(backend.callsTo("openFile")).toEqual([{ path: "/desktop/asked.noter.html" }]);
  expect(backend.callsTo("openSample")).toEqual([]);
  expect(settings().uiZoom).toBe(1);
  expect(logged.some(([what]) => what === "Settings could not be read")).toBe(true);
});
