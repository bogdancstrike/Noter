/**
 * Every file of the vault is listed, and opens by what it is; a folder
 * opened with Noter becomes the vault (openany.ts, vaultview.ts).
 */
import { beforeAll, beforeEach, expect, test } from "bun:test";
import { join } from "node:path";
import { $, backend, boot, click, sendToView, settle, until } from "../../../test/app";
import { fileRow, seedVault, toasts, waitRow } from "../../../test/helpers/explorer";
import { isProgram, opensInNoter } from "../openany";
import { settings } from "../settings";
import { refreshVault } from "../vaultview";

let root = "";

beforeAll(async () => {
  root = seedVault({ "code/main.py": "print(1)\n", "code/setup.exe": "MZ", "readme.md": "# Readme\n" });
  await boot();
  await refreshVault();
  click(await waitRow(join(root, "code")));
});

beforeEach(() => {
  backend.reset();
  backend.on("reveal", () => ({ ok: true }));
});

test("a folder shows its plain files, with their endings", async () => {
  const row = await waitRow(join(root, "code/main.py"));
  expect(row.querySelector(".vault__label")!.textContent).toBe("main.py");
  expect(row.title).toStartWith("File");
});

test("a file Noter does not read opens in the desktop's application, not as a broken note", async () => {
  click(await waitRow(join(root, "code/main.py")));
  await until(() => backend.callsTo("reveal").length, 2000, "handed to the desktop");
  expect(backend.callsTo("reveal")).toEqual([{ path: join(root, "code/main.py") }]);
  expect(backend.callsTo("openFile")).toHaveLength(0);
});

test("a program is never started: its folder is shown", async () => {
  click(await waitRow(join(root, "code/setup.exe")));
  await until(() => backend.callsTo("reveal").length, 2000, "shown");
  expect(backend.callsTo("reveal")).toEqual([{ path: join(root, "code") }]);
  expect(isProgram("a.js", "Win32")).toBe(true);
  expect(isProgram("a.js", "Linux x86_64")).toBe(false);
  expect(isProgram("notes.txt", "Win32")).toBe(false);
});

test("what Noter opens is told by the name, a type whose plugin is off included", () => {
  for (const name of ["/v/a.noter.html", "/v/a.MD", "/v/a.canvas", "/v/a.docx", "/v/a.pdf", "/v/a.mpp"]) expect(opensInNoter(name)).toBe(true);
  for (const name of ["/v/a.py", "/v/a.xml", "/v/a.html", "/v/Makefile", "/v/a.png"]) expect(opensInNoter(name)).toBe(false);
});

test("a folder opened with Noter becomes the vault, in the settings and in the explorer", async () => {
  const other = join(root, "code");
  sendToView("openPaths", { paths: [], folder: other });
  await until(() => settings().vaultFolder === other, 2000, "the setting");
  await waitRow(join(other, "main.py"));
  await until(() => !fileRow(join(root, "readme.md")), 2000, "the old vault gone");
  expect($(".vault__tree .explorer__group[title]").textContent!.trim()).toBe("code");
  expect(toasts()).toContain("Files now shows code");
  await settle();
});
