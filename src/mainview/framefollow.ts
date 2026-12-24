/**
 * An <iframe> on <body> laid over a place in the layout, and kept there.
 * It moves when something could have moved the place: a resize of it or of
 * the document area, a scroll, a paint. While nothing happens nothing runs
 * (docs/adr/0002-low-resource-use.md).
 */
import { onPaint } from "./state";

function lay(frame: HTMLElement, target: HTMLElement): void {
  const box = target.getBoundingClientRect();
  const visible = box.width > 0 && box.height > 0;
  frame.hidden = !visible;
  if (!visible) return;
  const want = { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` };
  for (const side of ["left", "top", "width", "height"] as const) {
    if (frame.style[side] !== want[side]) frame.style[side] = want[side];
  }
}

/** Lays `frame` over `target` until the answer is called, or `target` leaves the page (then `gone` is). */
export function followPlace(frame: HTMLElement, target: HTMLElement, gone: () => void): () => void {
  let asked = 0;
  const place = () => {
    if (target.isConnected) return lay(frame, target);
    stop();
    gone();
  };
  /** One frame for however many events come before it. */
  const soon = () => {
    asked ||= requestAnimationFrame(() => {
      asked = 0;
      place();
    });
  };
  // Straight away: the observer runs between layout and paint, so the frame never lags behind.
  const sizes = new ResizeObserver(place);
  sizes.observe(target);
  const area = document.getElementById("doc");
  if (area) sizes.observe(area);
  document.addEventListener("scroll", soon, { capture: true, passive: true });
  window.addEventListener("resize", soon);
  // A repaint may take the place away, or move it without a new size (two panes swapped).
  const painted = onPaint(() => (target.isConnected ? soon() : place()));
  const stop = () => {
    cancelAnimationFrame(asked);
    sizes.disconnect();
    document.removeEventListener("scroll", soon, { capture: true });
    window.removeEventListener("resize", soon);
    painted();
  };
  place();
  return stop;
}
