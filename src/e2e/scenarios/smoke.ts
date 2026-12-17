/** The harness itself: clicks and keys reach the app. */
import { scenario } from "../harness";

scenario("Smoke: a click puts the caret in the page and keys type", async (t) => {
  const field = await t.waitFor(".sheet .blk [contenteditable]");
  await t.click(field);
  await t.type("hello");
  await t.waitFor(() => field.textContent?.includes("hello") || null, 3000, `"hello" typed (got "${field.textContent}")`);
});

scenario("Smoke: where the window is", async (t) => {
  t.log(`screenX ${window.screenX} screenY ${window.screenY} outer ${window.outerWidth}x${window.outerHeight} inner ${window.innerWidth}x${window.innerHeight}`);
});

scenario("Smoke: Ctrl N reaches the page", async (t) => {
  const seen: string[] = [];
  const spy = (e: KeyboardEvent) => seen.push(`${e.ctrlKey ? "C-" : ""}${e.shiftKey ? "S-" : ""}${e.key}/${e.code}${e.defaultPrevented ? "!" : ""}`);
  window.addEventListener("keydown", spy, true);
  const field = await t.waitFor(".sheet .blk [contenteditable]");
  await t.click(field);
  const before = document.querySelectorAll(".tree__row").length;
  await t.key("ctrl+n");
  await new Promise((r) => setTimeout(r, 800));
  window.removeEventListener("keydown", spy, true);
  t.log(`keys: ${seen.join(" ")} rows ${before} -> ${document.querySelectorAll(".tree__row").length}; title ${document.title}`);
});
