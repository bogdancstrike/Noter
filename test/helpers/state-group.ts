/**
 * Helpers for the tests of state.ts, splitview.ts, dnd.ts, drafts.ts,
 * session.ts, workspace.ts and navigate.ts (one group, one owner).
 */
import { emptyDoc, newPage, paragraph } from "../../src/shared/document";
import type { Block, DocPage, NoterDoc } from "../../src/shared/types";

/** Makes sure toasts have somewhere to go (index.html's #toasts and #modal-root). */
export function ensureHosts(): void {
  for (const id of ["toasts", "modal-root"]) {
    if (!document.getElementById(id)) {
      const el = document.createElement("div");
      el.id = id;
      document.body.appendChild(el);
    }
  }
}

/** The texts of every toast on screen, oldest first. */
export function toasts(): string[] {
  return [...document.querySelectorAll("#toasts .toast")].map((el) => el.textContent ?? "");
}

export function lastToast(): string {
  return toasts().at(-1) ?? "";
}

export function clearToasts(): void {
  document.getElementById("toasts")?.replaceChildren();
}

/** A page with the given blocks (a paragraph when none) at `level`. */
export function page(title: string, blocks?: Block[], level = 0): DocPage {
  return newPage(title, blocks ?? [paragraph(title)], "content", level);
}

/** A note holding these pages (or the default one). */
export function doc(pages?: DocPage[], title = "Test note"): NoterDoc {
  const made = emptyDoc(title);
  if (pages) made.pages = pages;
  return made;
}

/** A rectangle like getBoundingClientRect's. */
export function rect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
    toJSON: () => ({}),
  } as DOMRect;
}

/** Gives `el` a fixed box (happy-dom lays nothing out). */
export function place(el: Element, box: DOMRect): void {
  (el as HTMLElement).getBoundingClientRect = () => box;
}

/** A DataTransfer stand-in that records what is set on it. */
export function dataTransfer(initial: Record<string, string> = {}): DataTransfer & { data: Map<string, string>; image: unknown } {
  const data = new Map(Object.entries(initial));
  const stub = {
    data,
    image: null as unknown,
    dropEffect: "none",
    effectAllowed: "all",
    files: [] as unknown as FileList,
    items: [] as unknown as DataTransferItemList,
    get types() {
      return [...data.keys()];
    },
    setData: (type: string, value: string) => void data.set(type, value),
    getData: (type: string) => data.get(type) ?? "",
    clearData: (type?: string) => (type ? data.delete(type) : data.clear()),
    setDragImage(image: unknown) {
      stub.image = image;
    },
  };
  return stub as unknown as DataTransfer & { data: Map<string, string>; image: unknown };
}

/** A drag event of `type` with a stub DataTransfer and a pointer position. */
export function dragEvent(
  type: string,
  init: { x?: number; y?: number; ctrl?: boolean; alt?: boolean; shift?: boolean; data?: DataTransfer | null; related?: EventTarget | null } = {},
): DragEvent {
  const event = new Event(type, { bubbles: true, cancelable: true }) as DragEvent;
  Object.defineProperties(event, {
    clientX: { value: init.x ?? 0 },
    clientY: { value: init.y ?? 0 },
    ctrlKey: { value: !!init.ctrl },
    altKey: { value: !!init.alt },
    shiftKey: { value: !!init.shift },
    metaKey: { value: false },
    dataTransfer: { value: init.data === undefined ? dataTransfer() : init.data },
    relatedTarget: { value: init.related ?? null },
  });
  return event;
}
