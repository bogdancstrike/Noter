/**
 * The window's frame: where the modes (studio, planner) sit, and whether
 * the sidebar is shown.
 *
 * The studio and the planner are drawn over the document area only, so
 * the title bar, the tabs, the sidebar and the status bar stay in view
 * and the way back to the pages is always one click. Their CSS reads
 * `--overlay-left`, `--overlay-top` and `--overlay-bottom`, which
 * `trackOverlayFrame` keeps equal to the document area's edges as the
 * tab bar comes and goes and the sidebar is collapsed or resized.
 */

import { RESIZE_EDGES, resizeFrame, type Frame, type ResizeEdge } from "../shared/windowframe";
import { rpc } from "./state";

const SIDEBAR_KEY = "noter.sidebarHidden";

/** Keeps the overlay variables in step with the document area. */
export function trackOverlayFrame(docHost: HTMLElement): void {
  const root = document.documentElement;
  const update = () => {
    const box = docHost.getBoundingClientRect();
    root.style.setProperty("--overlay-left", `${Math.round(box.left)}px`);
    root.style.setProperty("--overlay-top", `${Math.round(box.top)}px`);
    root.style.setProperty("--overlay-bottom", `${Math.max(0, Math.round(window.innerHeight - box.bottom))}px`);
  };
  new ResizeObserver(update).observe(docHost);
  window.addEventListener("resize", update);
  // The tab bar showing up moves the area down without resizing it.
  const tabs = document.getElementById("tabs");
  if (tabs) new MutationObserver(update).observe(tabs, { childList: true });
  update();
}

export function sidebarHidden(): boolean {
  return document.body.classList.contains("sidebar-hidden");
}

/** Shows or hides the sidebar (View › Sidebar, Ctrl \), remembered between runs. */
export function toggleSidebar(force?: boolean): void {
  const hide = force ?? !sidebarHidden();
  document.body.classList.toggle("sidebar-hidden", hide);
  try {
    localStorage.setItem(SIDEBAR_KEY, hide ? "1" : "");
  } catch {
    /* storage is a convenience */
  }
}

export function restoreSidebar(): void {
  try {
    if (localStorage.getItem(SIDEBAR_KEY)) document.body.classList.add("sidebar-hidden");
  } catch {
    /* nothing remembered */
  }
}

/* ------------------------------------------------------------------ *
 * Resizing from the window's edges
 *
 * The window draws its own frame (`titleBarStyle: "hidden"`), so the
 * desktop's resize borders are gone. Thin invisible grips on the four
 * edges and corners take their place (styled in shell.css as
 * `.win-grip`). Electrobun can start a native window move but not a
 * native resize, so a drag is followed here: each animation frame, the
 * pointer's travel becomes a new frame (`resizeFrame`, which keeps the
 * minimum size and pins the opposite edge) and Bun applies it with
 * setFrame. At most one frame is in flight; the latest wins.
 * ------------------------------------------------------------------ */

const CURSOR: Record<ResizeEdge, string> = {
  n: "ns-resize",
  s: "ns-resize",
  e: "ew-resize",
  w: "ew-resize",
  ne: "nesw-resize",
  sw: "nesw-resize",
  nw: "nwse-resize",
  se: "nwse-resize",
};

function startResize(edge: ResizeEdge, down: MouseEvent): void {
  if (down.button !== 0 || document.body.classList.contains("window-maximized")) return;
  down.preventDefault();
  down.stopPropagation();
  const originX = down.screenX;
  const originY = down.screenY;
  let start: Frame | null = null;
  let wanted: Frame | null = null;
  let sending = false;
  let frame = 0;
  let done = false;

  const send = async () => {
    if (!wanted || sending) return;
    const next = wanted;
    wanted = null;
    sending = true;
    try {
      await rpc.windowSetFrame(next);
    } finally {
      sending = false;
    }
    if (wanted && !done) frame ||= requestAnimationFrame(flush);
  };
  const flush = () => {
    frame = 0;
    void send();
  };
  const move = (event: MouseEvent) => {
    if (!start) return;
    wanted = resizeFrame(start, edge, event.screenX - originX, event.screenY - originY);
    if (!frame && !sending) frame = requestAnimationFrame(flush);
  };
  const up = (event: MouseEvent) => {
    move(event);
    done = true;
    window.removeEventListener("mousemove", move, true);
    window.removeEventListener("mouseup", up, true);
    document.body.classList.remove("window-resizing");
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    void send(); // the last position, so the window ends where the pointer did
  };

  document.documentElement.style.setProperty("--resize-cursor", CURSOR[edge]);
  document.body.classList.add("window-resizing");
  window.addEventListener("mousemove", move, true);
  window.addEventListener("mouseup", up, true);
  void rpc.windowResizeStart({}).then((result) => {
    if (done) return;
    if (result.maximized) {
      // Maximised from the desktop (a shortcut, a snap): nothing to drag.
      up(down);
      return;
    }
    start = { x: result.x, y: result.y, width: result.width, height: result.height };
  });
}

/** Puts the edge and corner grips on the window. Call once, at boot. */
export function mountResizeGrips(): void {
  for (const edge of RESIZE_EDGES) {
    const grip = document.createElement("div");
    grip.className = `win-grip win-grip--${edge}`;
    grip.setAttribute("aria-hidden", "true");
    grip.addEventListener("mousedown", (event) => startResize(edge, event));
    document.body.append(grip);
  }
}
