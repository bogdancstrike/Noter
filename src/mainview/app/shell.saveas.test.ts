/**
 * Save as, pressed through quickly: the file goes into the folder the
 * dialog shows, never the app's working directory (found by the real-app
 * test of task 23, where Enter came before the folder was listed).
 */
import { beforeAll, beforeEach, expect, test } from "bun:test";
import { backend, boot, click, settle, until } from "../../../test/app";
import { button, dialog, menuPath, resetShell, toastWith, topDialog } from "../../../test/helpers/shell";
import type { DirectoryListing } from "../../shared/types";

beforeAll(boot);
beforeEach(resetShell);

test("Save before the folder is listed waits for it, then saves there", async () => {
  let answer: (listing: DirectoryListing) => void = () => {};
  backend.on("listDirectory", () => new Promise<DirectoryListing>((resolve) => (answer = resolve)));
  backend.on("saveFileAs", ({ directory, filename }: { directory: string; filename: string }) => ({
    cancelled: false,
    path: `${directory}/${filename}`,
    message: `Saved ${filename}`,
  }));
  menuPath("File", "Save as…");
  const dlg = await dialog("Save note as");
  click(button(dlg, "Save"));
  await settle();
  // Open until the file is written, and not to be pressed twice.
  expect(topDialog()).toBe(dlg);
  expect(button(dlg, "Save").disabled).toBe(true);
  expect(backend.callsTo("saveFileAs")).toHaveLength(0);
  answer({ path: "/home/me/Noter", parent: "/home/me", entries: [] });
  await until(() => backend.callsTo("saveFileAs").length > 0);
  expect(backend.callsTo("saveFileAs")[0]).toMatchObject({ directory: "/home/me/Noter" });
  await until(() => !topDialog());
});

test("a folder that cannot be listed saves nothing and says so", async () => {
  backend.on("listDirectory", () => Promise.reject(new Error("unreadable")));
  menuPath("File", "Save as…");
  const dlg = await dialog("Save note as");
  await settle();
  click(button(dlg, "Save"));
  await toastWith("Could not read the folder to save in");
  expect(backend.callsTo("saveFileAs")).toHaveLength(0);
});

test("after Save as the explorer reads the folder again and the note's row loses its unsaved dot", async () => {
  const { edit } = await import("../state");
  const { paragraph } = await import("../../shared/document");
  edit((d) => void d.pages[0]!.blocks.push(paragraph("words")));
  await settle();
  backend.on("listDirectory", () => ({ path: "/home/me/Noter", parent: "/home/me", entries: [] }));
  backend.on("saveFileAs", ({ directory, filename }: { directory: string; filename: string }) => ({
    cancelled: false,
    path: `${directory}/${filename}`,
    message: `Saved ${filename}`,
  }));
  const listed = backend.callsTo("listVault").length;
  menuPath("File", "Save as…");
  const dlg = await dialog("Save note as");
  await settle();
  click(button(dlg, "Save"));
  await until(() => backend.callsTo("saveFileAs").length > 0);
  await until(() => backend.callsTo("listVault").length > listed);
  await until(() => !document.querySelector("#sidebar .vault__row--on.is-dirty"));
});
