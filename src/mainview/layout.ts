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
const narrowTile = window.matchMedia("(max-width: 560px)");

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
  if (narrowTile.matches) return;
  try {
    localStorage.setItem(SIDEBAR_KEY, hide ? "1" : "");
  } catch {
    /* storage is a convenience */
  }
}

export function restoreSidebar(): void {
  // Collapse to the rail on entry to a small tile. Reopening it there
  // is temporary and leaves the normal window preference untouched.
  const restore = () => {
    let hide = narrowTile.matches;
    try {
      hide ||= localStorage.getItem(SIDEBAR_KEY) === "1";
    } catch {
      /* nothing remembered */
    }
    document.body.classList.toggle("sidebar-hidden", hide);
  };
  restore();
  narrowTile.addEventListener("change", restore);
}

/* ------------------------------------------------------------------ *
 * The sidebar's width: drag its right edge
 * ------------------------------------------------------------------ */

const WIDTH_KEY = "noter.sidebarWidth";
const MIN_WIDTH = 180;
const DEFAULT_WIDTH = 264;

const maxWidth = () => Math.max(MIN_WIDTH, Math.min(560, Math.round(window.innerWidth * 0.45)));

function setSidebarWidth(width: number, handle?: HTMLElement): number {
  const px = Math.round(Math.max(MIN_WIDTH, Math.min(maxWidth(), width)));
  document.documentElement.style.setProperty("--sidebar-w", `${px}px`);
  handle?.setAttribute("aria-valuenow", String(px));
  return px;
}

function saveSidebarWidth(px: number | null): void {
  try {
    if (px === null) localStorage.removeItem(WIDTH_KEY);
    else localStorage.setItem(WIDTH_KEY, String(px));
  } catch {
    /* storage is a convenience */
  }
}

/**
 * Puts a grip on the sidebar's right edge. Dragging it sets the width
 * (180 px up to 45% of the window), remembered between runs; a
 * double-click goes back to the default. It is a focusable separator:
 * ← and → change the width by 16 px (Shift: 64 px), Home resets it.
 */
export function mountSidebarResizer(sidebar: HTMLElement): void {
  const handle = document.createElement("div");
  handle.className = "side-resizer";
  handle.setAttribute("role", "separator");
  handle.setAttribute("aria-orientation", "vertical");
  handle.setAttribute("aria-label", "Sidebar width");
  handle.setAttribute("aria-valuemin", String(MIN_WIDTH));
  handle.setAttribute("aria-valuemax", String(maxWidth()));
  handle.tabIndex = 0;
  handle.title = "Drag to resize the sidebar · double-click to reset";
  // On #body, not in the sidebar: the sidebar repaints its own children.
  (sidebar.parentElement ?? document.body).appendChild(handle);

  let saved = Number(localStorage.getItem(WIDTH_KEY) ?? "");
  if (saved) setSidebarWidth(saved, handle);
  else handle.setAttribute("aria-valuenow", String(DEFAULT_WIDTH));

  handle.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    handle.setPointerCapture(event.pointerId);
    const left = sidebar.getBoundingClientRect().left;
    document.body.classList.add("is-resizing-sidebar");
    const move = (next: PointerEvent) => {
      saved = setSidebarWidth(next.clientX - left, handle);
    };
    const up = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
      document.body.classList.remove("is-resizing-sidebar");
      saveSidebarWidth(saved);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
  });
  handle.addEventListener("dblclick", () => {
    saved = setSidebarWidth(DEFAULT_WIDTH, handle);
    document.documentElement.style.removeProperty("--sidebar-w");
    saveSidebarWidth(null);
  });
  handle.addEventListener("keydown", (event) => {
    const now = sidebar.getBoundingClientRect().width;
    const step = event.shiftKey ? 64 : 16;
    if (event.key === "ArrowLeft") saved = setSidebarWidth(now - step, handle);
    else if (event.key === "ArrowRight") saved = setSidebarWidth(now + step, handle);
    else if (event.key === "Home") {
      saved = setSidebarWidth(DEFAULT_WIDTH, handle);
      document.documentElement.style.removeProperty("--sidebar-w");
      saveSidebarWidth(null);
      event.preventDefault();
      return;
    } else return;
    event.preventDefault();
    saveSidebarWidth(saved);
  });
  // A narrower window may no longer fit the width chosen.
  window.addEventListener("resize", () => {
    handle.setAttribute("aria-valuemax", String(maxWidth()));
    if (saved) setSidebarWidth(saved, handle);
  });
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
    // Let go while this one was in flight: the last position still goes.
    if (wanted && done) void send();
    else if (wanted) frame ||= requestAnimationFrame(flush);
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
  // Desktop shortcuts and native drags can change maximisation without
  // a window-control click. Check once after the resize settles.
  let timer = 0;
  window.addEventListener("resize", () => {
    clearTimeout(timer);
    timer = window.setTimeout(async () => {
      const { maximized } = await rpc.windowResizeStart({});
      document.body.classList.toggle("window-maximized", maximized);
    }, 100);
  });

  for (const edge of RESIZE_EDGES) {
    const grip = document.createElement("div");
    grip.className = `win-grip win-grip--${edge}`;
    grip.setAttribute("aria-hidden", "true");
    grip.addEventListener("mousedown", (event) => startResize(edge, event));
    document.body.append(grip);
  }
}
