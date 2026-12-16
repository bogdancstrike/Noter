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
