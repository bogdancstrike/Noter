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
  expect(topDialog()).toBeNull();
  expect(backend.callsTo("saveFileAs")).toHaveLength(0);
  answer({ path: "/home/me/Noter", parent: "/home/me", entries: [] });
  await until(() => backend.callsTo("saveFileAs").length > 0);
  expect(backend.callsTo("saveFileAs")[0]).toMatchObject({ directory: "/home/me/Noter" });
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
