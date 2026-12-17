import { beforeAll, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { $, $$, backend, boot, settle, until } from "../../../test/app";

beforeAll(async () => {
  const vault = join(homedir(), "Noter");
  mkdirSync(join(vault, "Projects", "Deep"), { recursive: true });
  writeFileSync(join(vault, "Projects", "plan.md"), "# Plan\n\nhello [[Other]]\n");
  writeFileSync(join(vault, "readme.md"), "# Readme\n");
  await backend.request("vaultCreate", { folder: vault, kind: "note", name: "Alpha" });
  await boot();
});

test("probe", async () => {
  await until(() => document.querySelector(".vault__row"), 2000, "vault rows");
  for (const r of $$('#sidebar [role="treeitem"], #sidebar .explorer__group, #sidebar .vault__empty')) console.log(r.getAttribute("aria-level"), r.dataset.key, r.className, JSON.stringify(r.textContent?.slice(0,40)));
  const { state, tabs } = await import("../state");
  console.log(state.doc.title, state.doc.pages.map(p=>[p.title,p.level,p.folderKind, p.blocks.map(b=>b.kind).join(",")]));
  console.log(tabs.list().length, backend.calls.map(c=>c.name).join(" "));
});
