import { expect, mock, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import * as os from "node:os";
import { join } from "node:path";

/*
 * Preferences written by an earlier run are read at start-up, and a user
 * name the OS cannot give falls back to "Me". Both happen when files.ts
 * is first imported, so this file sets them up before importing it.
 */

const home = os.homedir();
mkdirSync(join(home, "Noter"), { recursive: true });
writeFileSync(
  join(home, "Noter", "preferences.json"),
  JSON.stringify({
    recent: Array.from({ length: 14 }, (_, i) => `/notes/${i}.noter.html`),
    seen: true,
    settings: { theme: "dark", uiZoom: 1.2, authorName: "  Ada  " },
  }),
);
const fake = {
  ...os,
  userInfo: () => {
    throw new Error("no passwd entry");
  },
};
mock.module("node:os", () => ({ ...fake, default: fake }));

const files = await import("./files");

test("an earlier run's preferences are read back, the recent list capped at ten", () => {
  expect(files.fileInfo().firstRun).toBe(false);
  const settings = files.getSettings();
  expect(settings.theme).toBe("dark");
  expect(settings.uiZoom).toBe(1.2);
  expect(settings.authorName).toBe("Ada");
  // None of the remembered files exist, so none are offered...
  expect(files.fileInfo().recent).toEqual([]);
  // ...but ten were kept: remembering one more and dropping it keeps nine of them.
  files.rememberRecent("/notes/new.noter.html");
  const written = JSON.parse(require("node:fs").readFileSync(files.PREFS_PATH, "utf8"));
  expect(written.recent).toHaveLength(10);
  expect(written.recent[0]).toBe("/notes/new.noter.html");
});

test("without an OS user name, comments are signed 'Me'", () => {
  expect(files.DEFAULT_SETTINGS.authorName).toBe("Me");
});
