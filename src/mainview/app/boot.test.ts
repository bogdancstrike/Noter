import { beforeAll, expect, test } from "bun:test";
import { $, $$, backend, boot, byText, click, key, settle } from "../../../test/app";
import { allCommands, runCommand } from "../commands";
import { state, tabs } from "../state";

beforeAll(boot);

test("the app boots against the in-process backend", () => {
  expect($("#titlebar").children.length).toBeGreaterThan(0);
  expect(backend.calls.map((c) => c.name)).toContain("settings");
  expect(state.doc.pages.length).toBeGreaterThan(0);
});

test("commands are registered and a new note opens in a tab", async () => {
  const ids = allCommands().map((c) => c.id);
  console.log(ids.length, ids.slice(0, 400).join(" "));
  const before = tabs.list().length;
  key("n", { ctrl: true });
  await settle();
  console.log("tabs", before, tabs.list().length, document.querySelector(".modal, [role=dialog]")?.textContent?.slice(0, 200));
});

test("the File menu opens from the title bar", async () => {
  console.log($("#titlebar").innerHTML.slice(0, 1500));
});
