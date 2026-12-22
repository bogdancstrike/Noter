/**
 * The explorer's live refresh (vaultwatch.ts): while the window is in
 * front the back end watches the folders the explorer shows; told of
 * a change, the explorer lists the folder again. Going to the back stops
 * the watch. The back end's watching is native/src/rpc/watch.rs.
 */
import { beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { backend, boot, click, sendToView, settle, until } from "../../../test/app";
import { seedVault, waitRow } from "../../../test/helpers/explorer";
import { refreshVault, shownVaultFolders } from "../vaultview";
import { syncVaultWatch, WATCH_LIMIT } from "../vaultwatch";

let root = "";
let focused = true;

beforeAll(async () => {
  root = seedVault({ "Projects/plan.md": "# Plan\n", "readme.md": "# Readme\n" });
  Object.defineProperty(document, "hasFocus", { configurable: true, value: () => focused });
  await boot();
  await refreshVault();
  await waitRow(join(root, "Projects"));
});

const lastWatch = () => backend.callsTo("watchVault").at(-1) as { folders: string[] } | undefined;

test("in front, the vault's root is watched; told of a change, the explorer lists again", async () => {
  syncVaultWatch();
  await until(() => lastWatch()?.folders.includes(root));
  const before = backend.callsTo("listVault").length;
  sendToView("vaultChanged", {});
  await until(() => backend.callsTo("listVault").length > before);
});

test("going to the back stops the watch, and a change told then is left to the focus", async () => {
  focused = false;
  window.dispatchEvent(new Event("blur"));
  await until(() => lastWatch()?.folders.length === 0);
  await settle(2);
  const before = backend.callsTo("listVault").length;
  sendToView("vaultChanged", {});
  await settle(3);
  expect(backend.callsTo("listVault").length).toBe(before);
  focused = true;
  window.dispatchEvent(new Event("focus"));
  await until(() => (lastWatch()?.folders.length ?? 0) > 0);
});

test("the same folders are not asked for twice; an opened folder is added", async () => {
  syncVaultWatch();
  await settle(2);
  const calls = backend.callsTo("watchVault").length;
  syncVaultWatch();
  syncVaultWatch();
  await settle(2);
  expect(backend.callsTo("watchVault").length).toBe(calls);
  expect(shownVaultFolders(WATCH_LIMIT)).toEqual([root]);
  // The Projects folder opened in the explorer: watched too.
  click(await waitRow(join(root, "Projects")));
  await until(() => lastWatch()?.folders.includes(join(root, "Projects")));
  expect(shownVaultFolders(WATCH_LIMIT)).toEqual([root, join(root, "Projects")]);
});

test("a vault bigger than the limit is not watched (the focus refreshes it)", () => {
  expect(shownVaultFolders(1)).toBeNull();
  expect(shownVaultFolders(WATCH_LIMIT)).not.toBeNull();
});

test("a drag that ends without a dragend (its row was drawn again) does not hold back what is new", async () => {
  for (const end of [new Event("drop"), Object.assign(new Event("pointermove"), { buttons: 0 })]) {
    window.dispatchEvent(new Event("pointerdown"));
    await settle(2);
    const before = backend.callsTo("listVault").length;
    sendToView("vaultChanged", {});
    await settle(3);
    expect(backend.callsTo("listVault").length).toBe(before);
    window.dispatchEvent(end);
    await until(() => backend.callsTo("listVault").length > before);
  }
});

test("asked again while a listing is on its way, the explorer waits for a newer one (once for all who ask)", async () => {
  // The folder opened above has a listing of its own on its way, and the watcher says what the tests
  // before wrote up to 250 ms later (native/src/rpc/watch.rs DEBOUNCE): waited for, not counted.
  let listed = -1;
  while (listed !== backend.callsTo("listVault").length) {
    listed = backend.callsTo("listVault").length;
    await refreshVault();
    listed += 1;
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  const before = backend.callsTo("listVault").length;
  void refreshVault();
  await Promise.all([refreshVault(), refreshVault()]);
  expect(backend.callsTo("listVault").length).toBe(before + 2);
});
