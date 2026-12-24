import { h } from "./bridge";

/** The tooltip that follows the pointer over the chart. */

let tipEl: HTMLElement | null = null;

export function tip(event: MouseEvent, text: string): void {
  tipEl ??= document.body.appendChild(h("div.pl-tip", {}));
  tipEl.textContent = text;
  tipEl.hidden = false;
  const x = Math.min(event.clientX + 14, window.innerWidth - tipEl.offsetWidth - 8);
  const y = event.clientY + 18 + tipEl.offsetHeight > window.innerHeight ? event.clientY - tipEl.offsetHeight - 10 : event.clientY + 18;
  tipEl.style.left = `${x}px`;
  tipEl.style.top = `${y}px`;
}

export function hideTip(): void {
  if (tipEl) tipEl.hidden = true;
}
