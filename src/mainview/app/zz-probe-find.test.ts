import { beforeAll, expect, test } from "bun:test";
import { $, $$, boot, key, settle, type } from "../../../test/app";
import { page } from "../../../test/helpers/editor";
import { paragraph, heading, list, table, quote, code } from "../../shared/document";
import { currentPage } from "../state";

beforeAll(boot);

test("probe", async () => {
  const q = quote("a quoted apple", "Apple Inc");
  await page(heading("Apple heading"), paragraph("one <b>app</b>le two apple"), list("bullet", ["apple item"]), table(1, 2), q, code("let apple = 1;", "js"));
  await settle();
  console.log($("#doc .sheet").outerHTML.slice(0, 4000));
  console.log("highlight", typeof (globalThis as any).Highlight, typeof (globalThis as any).CSS?.highlights);
  key("f", { ctrl: true });
  await settle();
  const input = $("#findbar .findbar__input") as HTMLInputElement;
  type(input, "apple");
  await settle();
  console.log($("#findbar .findbar__count").textContent, document.activeElement?.className);
});
