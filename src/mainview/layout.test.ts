import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { backend } from "../../test/fakes/backend";
import { settle, until } from "../../test/app";

/*
 * The window's frame, without booting the app: the sidebar's show/hide
 * and width, the overlay variables, and the edge grips that resize the
 * frameless window through the back end (answered here by overrides).
 */

type Layout = typeof import("./layout");
let layout: Layout;
const root = document.documentElement;
const viewport = (width: number) => (window as unknown as { happyDOM: { setViewport(v: { width: number; height: number }): void } }).happyDOM.setViewport({ width, height: 800 });

let sidebar: HTMLElement;
let docHost: HTMLElement;
let handle: HTMLElement;

/** Makes localStorage throw while `run` runs, as a locked-down engine may. */
function withBrokenStorage(run: () => void): void {
  const proto = Object.getPrototypeOf(localStorage) as Storage;
  const saved = { get: proto.getItem, set: proto.setItem, remove: proto.removeItem };
  const fail = () => {
    throw new Error("storage is off");
  };
  proto.getItem = fail;
  proto.setItem = fail;
  proto.removeItem = fail;
  try {
    run();
  } finally {
    proto.getItem = saved.get;
    proto.setItem = saved.set;
    proto.removeItem = saved.remove;
  }
}

function pointer(type: string, init: PointerEventInit = {}): PointerEvent {
  return new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, button: 0, ...init });
}

beforeAll(async () => {
  document.body.innerHTML = `<div id="body"><aside id="sidebar"></aside><main id="doc"></main></div><div id="tabs"></div>`;
  sidebar = document.getElementById("sidebar")!;
  docHost = document.getElementById("doc")!;
  localStorage.setItem("noter.sidebarWidth", "300");
  layout = await import("./layout");
});

afterEach(() => {
  backend.reset();
  viewport(1280);
});

afterAll(() => {
  localStorage.clear();
});

describe("the sidebar", () => {
  test("restoreSidebar brings back a hidden sidebar, and a narrow tile collapses it", () => {
    localStorage.setItem("noter.sidebarHidden", "1");
    layout.restoreSidebar();
    expect(layout.sidebarHidden()).toBe(true);
    localStorage.setItem("noter.sidebarHidden", "");
    viewport(500); // into a narrow tile: the change listener collapses it
    expect(layout.sidebarHidden()).toBe(true);
    viewport(1280);
    expect(layout.sidebarHidden()).toBe(false);
  });

  test("restoreSidebar copes with storage that throws", () => {
    withBrokenStorage(() => {
      viewport(1000);
    });
    expect(layout.sidebarHidden()).toBe(false);
  });

  test("toggleSidebar flips it and remembers; forced values win", () => {
    layout.toggleSidebar(false);
    layout.toggleSidebar();
    expect(layout.sidebarHidden()).toBe(true);
    expect(localStorage.getItem("noter.sidebarHidden")).toBe("1");
    layout.toggleSidebar();
    expect(layout.sidebarHidden()).toBe(false);
    expect(localStorage.getItem("noter.sidebarHidden")).toBe("");
    layout.toggleSidebar(true);
    expect(layout.sidebarHidden()).toBe(true);
    layout.toggleSidebar(false);
  });

  test("in a narrow tile a toggle is temporary: nothing is remembered", () => {
    localStorage.setItem("noter.sidebarHidden", "");
    viewport(500);
    layout.toggleSidebar(false);
    expect(layout.sidebarHidden()).toBe(false);
    expect(localStorage.getItem("noter.sidebarHidden")).toBe("");
    viewport(1280);
  });

  test("toggleSidebar survives storage that throws", () => {
    withBrokenStorage(() => layout.toggleSidebar(true));
    expect(layout.sidebarHidden()).toBe(true);
    layout.toggleSidebar(false);
  });
});

describe("the overlay frame", () => {
  test("follows the document area's edges", async () => {
    const saved = docHost.getBoundingClientRect;
    docHost.getBoundingClientRect = () => ({ left: 264.4, top: 70.6, bottom: 780, right: 1280, width: 1016, height: 710, x: 264, y: 70, toJSON() {} }) as DOMRect;
    layout.trackOverlayFrame(docHost);
    expect(root.style.getPropertyValue("--overlay-left")).toBe("264px");
    expect(root.style.getPropertyValue("--overlay-top")).toBe("71px");
    expect(root.style.getPropertyValue("--overlay-bottom")).toBe("20px");
    // The tab bar showing up moves it.
    docHost.getBoundingClientRect = () => ({ left: 264, top: 100, bottom: 790, right: 1280, width: 1016, height: 690, x: 264, y: 100, toJSON() {} }) as DOMRect;
    document.getElementById("tabs")!.append(document.createElement("button"));
    await settle();
    expect(root.style.getPropertyValue("--overlay-top")).toBe("100px");
    window.dispatchEvent(new Event("resize"));
    expect(root.style.getPropertyValue("--overlay-bottom")).toBe("10px");
    docHost.getBoundingClientRect = saved;
  });
});

describe("the sidebar's width", () => {
  test("mounting puts a separator on #body with the remembered width", () => {
    layout.mountSidebarResizer(sidebar);
    handle = document.querySelector<HTMLElement>(".side-resizer")!;
    expect(handle.parentElement?.id).toBe("body");
    expect(handle.getAttribute("role")).toBe("separator");
    expect(handle.getAttribute("aria-valuemin")).toBe("180");
    expect(handle.getAttribute("aria-valuemax")).toBe("560");
    expect(handle.getAttribute("aria-valuenow")).toBe("300");
    expect(root.style.getPropertyValue("--sidebar-w")).toBe("300px");
  });

  test("with nothing remembered it shows the default", () => {
    localStorage.removeItem("noter.sidebarWidth");
    const lone = document.createElement("aside");
    layout.mountSidebarResizer(lone); // no parent: the grip goes on <body>
    const grip = [...document.body.querySelectorAll<HTMLElement>(":scope > .side-resizer")].pop()!;
    expect(grip.getAttribute("aria-valuenow")).toBe("264");
    grip.remove();
  });

  test("dragging the grip sets the width, clamped, and remembers it", () => {
    sidebar.getBoundingClientRect = () => ({ left: 0, top: 0, right: 300, bottom: 800, width: 300, height: 800, x: 0, y: 0, toJSON() {} }) as DOMRect;
    // Only the main button drags.
    handle.dispatchEvent(pointer("pointerdown", { button: 2 }));
    expect(document.body.classList.contains("is-resizing-sidebar")).toBe(false);

    handle.dispatchEvent(pointer("pointerdown", { clientX: 300 }));
    expect(document.body.classList.contains("is-resizing-sidebar")).toBe(true);
    handle.dispatchEvent(pointer("pointermove", { clientX: 350 }));
    expect(root.style.getPropertyValue("--sidebar-w")).toBe("350px");
    handle.dispatchEvent(pointer("pointermove", { clientX: 50 }));
    expect(root.style.getPropertyValue("--sidebar-w")).toBe("180px");
    handle.dispatchEvent(pointer("pointermove", { clientX: 2000 }));
    expect(root.style.getPropertyValue("--sidebar-w")).toBe("560px");
    handle.dispatchEvent(pointer("pointermove", { clientX: 400 }));
    handle.dispatchEvent(pointer("pointerup", { clientX: 400 }));
    expect(document.body.classList.contains("is-resizing-sidebar")).toBe(false);
    expect(localStorage.getItem("noter.sidebarWidth")).toBe("400");
    expect(handle.getAttribute("aria-valuenow")).toBe("400");
    // Let go: moving no longer resizes.
    handle.dispatchEvent(pointer("pointermove", { clientX: 250 }));
    expect(root.style.getPropertyValue("--sidebar-w")).toBe("400px");
  });

  test("a cancelled drag still keeps what it reached", () => {
    handle.dispatchEvent(pointer("pointerdown", { clientX: 400 }));
    handle.dispatchEvent(pointer("pointermove", { clientX: 420 }));
    handle.dispatchEvent(pointer("pointercancel"));
    expect(localStorage.getItem("noter.sidebarWidth")).toBe("420");
  });

  test("← → step the width, Shift by more; Home resets; other keys pass", () => {
    sidebar.getBoundingClientRect = () => ({ left: 0, top: 0, right: 300, bottom: 800, width: 300, height: 800, x: 0, y: 0, toJSON() {} }) as DOMRect;
    const press = (key: string, shift = false) => {
      const event = new KeyboardEvent("keydown", { key, shiftKey: shift, bubbles: true, cancelable: true });
      handle.dispatchEvent(event);
      return event;
    };
    expect(press("ArrowLeft").defaultPrevented).toBe(true);
    expect(root.style.getPropertyValue("--sidebar-w")).toBe("284px");
    expect(localStorage.getItem("noter.sidebarWidth")).toBe("284");
    press("ArrowRight", true);
    expect(root.style.getPropertyValue("--sidebar-w")).toBe("364px");
    expect(press("a").defaultPrevented).toBe(false);
    expect(press("Home").defaultPrevented).toBe(true);
    expect(root.style.getPropertyValue("--sidebar-w")).toBe("");
    expect(handle.getAttribute("aria-valuenow")).toBe("264");
    expect(localStorage.getItem("noter.sidebarWidth")).toBeNull();
  });

  test("a double-click goes back to the default and forgets the width", () => {
    localStorage.setItem("noter.sidebarWidth", "400");
    handle.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(root.style.getPropertyValue("--sidebar-w")).toBe("");
    expect(localStorage.getItem("noter.sidebarWidth")).toBeNull();
  });

  test("a narrower window lowers the maximum and clamps the width chosen", () => {
    handle.dispatchEvent(pointer("pointerdown", { clientX: 300 }));
    handle.dispatchEvent(pointer("pointermove", { clientX: 500 }));
    handle.dispatchEvent(pointer("pointerup"));
    viewport(800);
    expect(handle.getAttribute("aria-valuemax")).toBe("360");
    expect(root.style.getPropertyValue("--sidebar-w")).toBe("360px");
  });

  test("storage that throws does not stop the width changing", () => {
    withBrokenStorage(() => {
      handle.dispatchEvent(pointer("pointerdown", { clientX: 300 }));
      handle.dispatchEvent(pointer("pointermove", { clientX: 320 }));
      handle.dispatchEvent(pointer("pointerup"));
    });
    expect(root.style.getPropertyValue("--sidebar-w")).toBe("320px");
  });
});

describe("the window's edge grips", () => {
  let frames: { x: number; y: number; width: number; height: number }[];
  let start: { x: number; y: number; width: number; height: number; maximized: boolean };

  beforeAll(() => {
    layout.mountResizeGrips();
  });

  function stub(): void {
    frames = [];
    start = { x: 100, y: 50, width: 1000, height: 700, maximized: false };
    backend.on("windowResizeStart", () => start);
    backend.on("windowSetFrame", (frame) => {
      frames.push(frame);
      return { ok: true };
    });
  }

  const grip = (edge: string) => document.querySelector<HTMLElement>(`.win-grip--${edge}`)!;
  const mouse = (type: string, init: MouseEventInit) => new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, ...init });

  test("eight grips, one per edge and corner, hidden from screen readers", () => {
    const grips = [...document.querySelectorAll<HTMLElement>(".win-grip")];
    expect(grips.map((el) => el.className.replace("win-grip win-grip--", ""))).toEqual(["n", "s", "e", "w", "ne", "nw", "se", "sw"]);
    expect(grips.every((el) => el.getAttribute("aria-hidden") === "true")).toBe(true);
  });

  test("dragging the south-east corner resizes the window, ending where the pointer did", async () => {
    stub();
    grip("se").dispatchEvent(mouse("mousedown", { screenX: 1100, screenY: 750 }));
    expect(document.body.classList.contains("window-resizing")).toBe(true);
    expect(root.style.getPropertyValue("--resize-cursor")).toBe("nwse-resize");
    // Before the start frame is known, moves are ignored.
    window.dispatchEvent(mouse("mousemove", { screenX: 1110, screenY: 760 }));
    await until(() => backend.callsTo("windowResizeStart").length);
    await settle();
    window.dispatchEvent(mouse("mousemove", { screenX: 1150, screenY: 800 }));
    window.dispatchEvent(mouse("mousemove", { screenX: 1160, screenY: 810 }));
    await until(() => frames.length);
    window.dispatchEvent(mouse("mousemove", { screenX: 1200, screenY: 820 }));
    await until(() => frames.length >= 2);
    window.dispatchEvent(mouse("mouseup", { screenX: 1220, screenY: 830 }));
    await until(() => frames.some((f) => f.width === 1120));
    expect(document.body.classList.contains("window-resizing")).toBe(false);
    expect(frames[0]).toEqual({ x: 100, y: 50, width: 1060, height: 760 });
    expect(frames[frames.length - 1]).toEqual({ x: 100, y: 50, width: 1120, height: 780 });
    // Let go: no more frames.
    const count = frames.length;
    window.dispatchEvent(mouse("mousemove", { screenX: 1300, screenY: 900 }));
    await settle(5);
    expect(frames.length).toBe(count);
  });

  test("moves while a frame is in flight are sent once it lands, the latest only", async () => {
    stub();
    let release: () => void = () => {};
    backend.on("windowSetFrame", (frame) => {
      frames.push(frame);
      return new Promise((resolve) => (release = () => resolve({ ok: true })));
    });
    grip("w").dispatchEvent(mouse("mousedown", { screenX: 100, screenY: 300 }));
    await until(() => backend.callsTo("windowResizeStart").length);
    await settle();
    window.dispatchEvent(mouse("mousemove", { screenX: 90, screenY: 300 }));
    await until(() => frames.length === 1);
    window.dispatchEvent(mouse("mousemove", { screenX: 80, screenY: 300 }));
    window.dispatchEvent(mouse("mousemove", { screenX: 70, screenY: 300 }));
    await settle();
    expect(frames.length).toBe(1);
    release();
    await until(() => frames.length === 2);
    expect(frames[1]).toEqual({ x: 70, y: 50, width: 1030, height: 700 });
    release();
    window.dispatchEvent(mouse("mouseup", { screenX: 70, screenY: 300 }));
    await until(() => frames.length === 3);
    release();
    await settle();
  });

  test("a frame still in flight at mouse-up sends the last position once it lands", async () => {
    stub();
    let release: () => void = () => {};
    backend.on("windowSetFrame", (frame) => {
      frames.push(frame);
      return new Promise((resolve) => (release = () => resolve({ ok: true })));
    });
    grip("n").dispatchEvent(mouse("mousedown", { screenX: 500, screenY: 50 }));
    await until(() => backend.callsTo("windowResizeStart").length);
    await settle();
    window.dispatchEvent(mouse("mousemove", { screenX: 500, screenY: 40 }));
    await until(() => frames.length === 1);
    window.dispatchEvent(mouse("mouseup", { screenX: 500, screenY: 30 }));
    await settle();
    expect(frames.length).toBe(1); // still sending: the last position waits for it
    release();
    await until(() => frames.length === 2);
    expect(frames[1]).toEqual({ x: 100, y: 30, width: 1000, height: 720 });
    release();
  });

  test("only the main button, and not on a maximised window", async () => {
    stub();
    grip("e").dispatchEvent(mouse("mousedown", { button: 1, screenX: 0, screenY: 0 }));
    document.body.classList.add("window-maximized");
    grip("e").dispatchEvent(mouse("mousedown", { screenX: 0, screenY: 0 }));
    document.body.classList.remove("window-maximized");
    await settle();
    expect(backend.callsTo("windowResizeStart").length).toBe(0);
    expect(document.body.classList.contains("window-resizing")).toBe(false);
  });

  test("a window the desktop maximised has nothing to drag", async () => {
    stub();
    start.maximized = true;
    grip("s").dispatchEvent(mouse("mousedown", { screenX: 500, screenY: 750 }));
    await until(() => backend.callsTo("windowResizeStart").length);
    await settle();
    expect(document.body.classList.contains("window-resizing")).toBe(false);
    window.dispatchEvent(mouse("mousemove", { screenX: 500, screenY: 800 }));
    await settle(5);
    expect(frames.length).toBe(0);
  });

  test("letting go before the back end answers drops the drag", async () => {
    stub();
    let answer: (value: unknown) => void = () => {};
    backend.on("windowResizeStart", () => new Promise((resolve) => (answer = resolve)));
    grip("ne").dispatchEvent(mouse("mousedown", { screenX: 1100, screenY: 50 }));
    window.dispatchEvent(mouse("mouseup", { screenX: 1150, screenY: 20 }));
    expect(document.body.classList.contains("window-resizing")).toBe(false);
    await until(() => backend.callsTo("windowResizeStart").length);
    answer(start);
    await settle(5);
    expect(frames.length).toBe(0);
  });

  test("after the window resizes, it asks once whether it is maximised", async () => {
    stub();
    start.maximized = true;
    window.dispatchEvent(new Event("resize"));
    window.dispatchEvent(new Event("resize"));
    await until(() => document.body.classList.contains("window-maximized"), 1000);
    expect(backend.callsTo("windowResizeStart").length).toBe(1);
    start.maximized = false;
    window.dispatchEvent(new Event("resize"));
    await until(() => !document.body.classList.contains("window-maximized"), 1000);
  });
});
