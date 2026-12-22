import { expect, test } from "bun:test";
import { keepScroll } from "./pagescroll";

/** A scroller that, like a browser's, cannot scroll past what it holds. */
function box(height: number) {
  let top = 0;
  return {
    height,
    get scrollTop() {
      return top;
    },
    set scrollTop(value: number) {
      top = Math.max(0, Math.min(value, this.height));
    },
  };
}
const frames = () => new Promise((done) => setTimeout(done, 60));

test("a page drawn again stays where it was; another starts at its top, and going back finds the place", () => {
  const host = box(1000);
  const as = host as unknown as HTMLElement;
  keepScroll(as, "a")();
  host.scrollTop = 400;
  const back = keepScroll(as, "a");
  host.scrollTop = 0; // the sheet was taken down
  back();
  expect(host.scrollTop).toBe(400);
  keepScroll(as, "b")();
  expect(host.scrollTop).toBe(0);
  host.scrollTop = 70;
  keepScroll(as, "a")();
  expect(host.scrollTop).toBe(400);
  keepScroll(as, "b")();
  expect(host.scrollTop).toBe(70);
});

test("a page that grows a little late is still put back, unless it was scrolled meanwhile", async () => {
  globalThis.requestAnimationFrame ??= ((run: () => void) => setTimeout(run, 4)) as never;
  const host = box(1000);
  const as = host as unknown as HTMLElement;
  keepScroll(as, "late")();
  host.scrollTop = 500;
  let back = keepScroll(as, "late");
  host.height = 100;
  host.scrollTop = 0;
  back();
  host.height = 1000;
  await frames();
  expect(host.scrollTop).toBe(500);

  back = keepScroll(as, "late");
  host.height = 100;
  back();
  host.height = 1000;
  host.scrollTop = 20;
  await frames();
  expect(host.scrollTop).toBe(20);
});
