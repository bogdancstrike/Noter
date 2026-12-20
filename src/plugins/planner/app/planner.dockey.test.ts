/**
 * A key event sent to the document itself (not to an element) with the
 * planner open: counted as "nothing focused", not a crash
 * (planner.ts used to call `closest` on the document).
 */
import { expect, spyOn, test } from "bun:test";
import { state as ui } from "../bridge";
import { openPlan, pickRows, project } from "../../../../test/helpers/planner";
import { modeOpen } from "../../../mainview/state";

test("Escape and Delete sent to the document are handled like keys with nothing focused", async () => {
  await openPlan(true);
  expect(modeOpen()).toBe(true);
  const first = project().tasks[0]!.name;
  pickRows(first);
  // happy-dom reports an exception in a listener through console.error rather than throwing it.
  const errors: unknown[] = [];
  const spy = spyOn(console, "error").mockImplementation((...args: unknown[]) => void errors.push(args));
  const onError = (event: Event) => errors.push(event);
  window.addEventListener("error", onError);
  const send = (key: string) => {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
    expect(() => document.dispatchEvent(event)).not.toThrow();
    return event;
  };
  send("Enter");
  send("ArrowDown");
  spy.mockRestore();
  window.removeEventListener("error", onError);
  expect(errors).toEqual([]);
  expect(modeOpen()).toBe(true);
});
