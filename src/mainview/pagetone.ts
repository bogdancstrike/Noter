/**
 * Drawings on the dark page (U20). `personalize.ts` marks the page as
 * <html data-page="dark"> when it is drawn dark (Page colour on screen:
 * Follow theme, in the dark theme); "Always white" and the light theme
 * leave it "white". Diagrams, sequence diagrams and canvas pictures on
 * the page are then shown in their dark-page colours (`darkSvg`); what
 * prints, exports and saves is never touched, since only the copy put on
 * screen is turned.
 */
import { darkSvg } from "../shared/darksvg";

export function pageIsDark(): boolean {
  return document.documentElement.dataset.page === "dark";
}

/** The dark page's colour, as personalize.ts set it. */
function paper(): string {
  return getComputedStyle(document.documentElement).getPropertyValue("--paper").trim() || "#1d2026";
}

/** An SVG (or markup with SVGs) as it should show on the page now. */
export function onScreen(svg: string): string {
  return pageIsDark() ? darkSvg(svg, paper()) : svg;
}

/** Calls `listener` whenever the page turns dark or white. */
export function onPageTone(listener: () => void): void {
  let tone = document.documentElement.dataset.page;
  new MutationObserver(() => {
    if (document.documentElement.dataset.page === tone) return;
    tone = document.documentElement.dataset.page;
    listener();
  }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-page"] });
}
