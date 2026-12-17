/**
 * The plugin host when ~/Noter/plugins could not be listed at startup:
 * "Open plugins folder" has to ask for the folder itself.
 */
import { beforeAll, expect, test } from "bun:test";
import { $$, backend, boot, settle } from "../../../test/app";
import { runCommand } from "../commands";
import { installedPlugins } from "./host";

beforeAll(async () => {
  console.error = () => {};
  backend.on("listPlugins", () => {
    throw new Error("no folder");
  });
  await boot();
  await settle(5);
});

test("built-ins start even though the user's folder could not be listed", () => {
  expect(installedPlugins().length).toBeGreaterThan(0);
  expect(installedPlugins().every((record) => record.origin === "builtin")).toBe(true);
});

test("Open plugins folder says it cannot find the folder, then finds it once it can be listed", async () => {
  backend.on("reveal", () => ({ ok: true }));
  await runCommand("plugins.open-folder");
  await settle();
  expect($$("#toasts .toast").map((el) => el.textContent)).toContain("Could not find the plugins folder");
  expect(backend.callsTo("reveal")).toEqual([]);

  backend.on("listPlugins", () => ({ folder: "/somewhere/plugins", plugins: [] }));
  await runCommand("plugins.open-folder");
  await settle();
  expect(backend.callsTo("reveal")).toEqual([{ path: "/somewhere/plugins" }]);
});
