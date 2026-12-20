/**
 * The Bun side's RPC handlers (bun/index.ts), called the way the view
 * calls them, against the scratch home test/preload.ts sets up. Native
 * dialogs answer from the queues in test/fakes/electrobun-bun.ts; the
 * window records what it was asked to do.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { projectBlock, projectDoc } from "../plugins/planner/planblock";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { realBun } from "../../test/fakes/backend";
import { dialogs, windowCalls, windowState, type CapturedRPC } from "../../test/fakes/electrobun-bun";
import { emptyDoc, newPage, paragraph } from "../shared/document";import { BUILTIN_PRESETS } from "../shared/exportpresets";
import { toHtml } from "../shared/serialize";
import type { NoterDoc } from "../shared/types";

let rpc: CapturedRPC;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let call: Record<string, (params?: any) => any>;
let scratch: string;

beforeAll(async () => {
  rpc = await realBun();
  call = rpc.handlers.requests as never;
  scratch = mkdtempSync(join(tmpdir(), "noter-index-"));
});
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
afterEach(() => dialogs.reset());

function dir(name: string): string {
  const path = join(scratch, name);
  mkdirSync(path, { recursive: true });
  return path;
}

function noteDoc(title: string, text = "hello"): NoterDoc {
  const doc = emptyDoc(title);
  doc.pages = [newPage("First page", [paragraph(text)])];
  return doc;
}

function writeNote(path: string, doc: NoterDoc = noteDoc("Saved")): string {
  writeFileSync(path, toHtml(doc), "utf8");
  return path;
}

const lastTitle = () => [...windowCalls].reverse().find((entry) => entry.method === "setTitle")?.args[0];

describe("the window it opens", () => {
  test("is most of the main screen, centred; the app's own title bar, under the system's frame on Linux", () => {
    const made = windowCalls.find((entry) => entry.method === "constructor")!.args[0] as {
      frame: { width: number; height: number; x: number; y: number };
      titleBarStyle: string;
      title: string;
    };
    // 80% of 1920 is 1536; 85% of 1080 is 918.
    expect(made.frame).toEqual({ width: 1536, height: 918, x: 192, y: 81 });
    // On Linux the system draws the frame (moving and resizing under Wayland); elsewhere the app's bar is the frame.
    expect(made.titleBarStyle).toBe(process.platform === "linux" && !process.env.NOTER_FRAME && !process.env.NOTER_E2E ? "default" : "hidden");
    expect(made.title).toBe("Noter");
  });
});

describe("open", () => {
  test("a note by path opens with its title in the window bar and is remembered", async () => {
    const path = writeNote(join(dir("open"), "plan.noter.html"), noteDoc("The plan"));
    const result = await call.openFile({ path });
    expect(result).toMatchObject({ cancelled: false, path, message: "Opened plan.noter.html" });
    expect(result.doc.title).toBe("The plan");
    expect(lastTitle()).toBe("Noter  plan.noter.html");
    expect(call.fileInfo().recent).toContain(path);
  });

  test("the panel picks the file; a cancelled panel opens nothing", async () => {
    const path = writeNote(join(dir("panel"), "picked.noter.html"));
    dialogs.open.push([path]);
    expect((await call.openFile({})).path).toBe(path);
    const options = dialogs.calls[0]!.options as { allowsMultipleSelection: boolean; canChooseFiles: boolean };
    expect(options).toMatchObject({ allowsMultipleSelection: false, canChooseFiles: true });
    expect(await call.openFile({})).toEqual({ cancelled: true, path: null, doc: null, message: "" });
  });

  test("a file that is not a note says why", async () => {
    const path = join(dir("bad"), "missing.noter.html");
    const result = await call.openFile({ path });
    expect(result.cancelled).toBe(true);
    expect(result.doc).toBeNull();
    expect(result.message).not.toBe("");
  });

  test("Markdown opens as a new note with no path, so saving never writes over it", async () => {
    const path = join(dir("md"), "readme.md");
    writeFileSync(path, "# Read me\n\nSome text.\n");
    const result = await call.openFile({ path });
    expect(result.cancelled).toBe(false);
    expect(result.path).toBeNull();
    expect(JSON.stringify(result.doc)).toContain("Some text.");
  });

  test("MS Project XML keeps its path and format; a CSV plan does not keep its path", async () => {
    const folder = dir("plans");
    const xml = (await call.saveFileAs({ doc: projectDoc(projectBlock().project), directory: folder, filename: "roadmap", format: "mspdi" })).path;
    expect(xml).toBe(join(folder, "roadmap.xml"));
    const opened = await call.openFile({ path: xml });
    expect(opened).toMatchObject({ cancelled: false, path: xml, format: "mspdi" });
    expect(opened.doc.pages[0].blocks.some((block: { kind: string }) => block.kind === "project")).toBe(true);

    const csv = join(folder, "tasks.csv");
    writeFileSync(csv, "Name,Start,Finish\nDesign,2026-01-05,2026-01-09\nBuild,2026-01-12,2026-01-23\n");
    const fromCsv = await call.openProject({ path: csv });
    expect(fromCsv).toMatchObject({ cancelled: false, path: null, format: "mspdi", message: "Opened tasks.csv. Saving writes MS Project XML beside it." });
    const fromXml = await call.openProject({ path: xml });
    expect(fromXml.message).toBe("Opened roadmap.xml");
  });

  test("Open takes several files, opens each in its own tab and names the ones that failed", async () => {
    const folder = dir("many");
    const a = writeNote(join(folder, "a.noter.html"), noteDoc("Alpha"));
    const b = writeNote(join(folder, "b.noter.html"), noteDoc("Beta"));
    const broken = join(folder, "broken.mpp");
    writeFileSync(broken, "not a plan");
    const result = await call.openFiles({ paths: [a, b, join(folder, "gone.noter.html"), broken] });
    expect(result.opened.map((entry: { doc: NoterDoc }) => entry.doc.title)).toEqual(["Alpha", "Beta"]);
    expect(result.message).toStartWith("Opened 2 notes · could not read gone.noter.html, broken.mpp (");
    expect(lastTitle()).toBe("Noter  b.noter.html");

    const one = await call.openFiles({ paths: [a] });
    expect(one.message).toBe("Opened Alpha");

    const none = await call.openFiles({ paths: [join(folder, "nope.noter.html")] });
    expect(none).toMatchObject({ cancelled: false, opened: [], message: "Could not read nope.noter.html" });
  });

  test("Open with no paths asks with a multi-select panel", async () => {
    const a = writeNote(join(dir("multi"), "a.noter.html"), noteDoc("Alpha"));
    dialogs.open.push([a, ""]);
    const result = await call.openFiles({});
    expect(result.opened).toHaveLength(1);
    expect((dialogs.calls[0]!.options as { allowsMultipleSelection: boolean }).allowsMultipleSelection).toBe(true);
    expect(await call.openFiles({ paths: [] })).toEqual({ cancelled: true, opened: [], message: "" });
  });

  test("Import reads a web page as a new note and leaves the source alone", async () => {
    const path = join(dir("import"), "page.html");
    writeFileSync(path, "<html><head><title>A page</title></head><body><h1>A page</h1><p>Body text</p></body></html>");
    const result = await call.importFile({ path });
    expect(result).toMatchObject({ cancelled: false, path: null, message: "Imported page.html. Save it to keep it." });
    expect(JSON.stringify(result.doc)).toContain("Body text");
    expect(lastTitle()).toBe("Noter");

    expect(await call.importFile({})).toEqual({ cancelled: true, path: null, doc: null, message: "" });
    const failed = await call.importFile({ path: join(scratch, "no-such.html") });
    expect(failed.cancelled).toBe(true);
    expect(failed.message).not.toBe("");
  });

  test("a plan dropped on the window arrives as bytes", async () => {
    const csv = "Name,Start,Finish\nDesign,2026-01-05,2026-01-09\n";
    const result = await call.openProject({ bytes: Buffer.from(csv).toString("base64"), name: "dropped.csv" });
    expect(result).toMatchObject({ cancelled: false, path: null, format: "mspdi", message: "Opened dropped.csv. Saving writes MS Project XML." });
    expect(result.doc.pages[0].blocks[0].kind).toBe("project");

    const unnamed = await call.openProject({ bytes: Buffer.from("garbage").toString("base64") });
    expect(unnamed.cancelled).toBe(true);
    expect(unnamed.message).not.toBe("");
  });

  test("Open project asks with a plans-only panel", async () => {
    expect(await call.openProject({})).toEqual({ cancelled: true, path: null, doc: null, message: "" });
    expect(String((dialogs.calls[0]!.options as { allowedFileTypes: string }).allowedFileTypes)).toContain("csv");
  });

  test("the sample opens untitled and marks the install as seen", () => {
    const result = call.openSample();
    expect(result).toMatchObject({ cancelled: false, path: null, message: "Sample note loaded. Save it to keep your changes." });
    expect(result.doc.pages.length).toBeGreaterThan(0);
    expect(call.fileInfo().firstRun).toBe(false);
  });

  test("with no sample bundled, or an unreadable one, the sample says so", () => {
    const here = process.cwd();
    const empty = dir("nosample/a/b");
    try {
      process.chdir(empty);
      expect(call.openSample()).toEqual({ cancelled: true, path: null, doc: null, message: "No sample is bundled." });
      mkdirSync(join(empty, "examples"));
      writeFileSync(join(empty, "examples", "sample.noter.html"), "not a note at all");
      const broken = call.openSample();
      expect(broken.cancelled).toBe(true);
      expect(broken.message).not.toBe("");
    } finally {
      process.chdir(here);
    }
  });

  test("the recent list can be cleared", async () => {
    const path = writeNote(join(dir("recent"), "r.noter.html"));
    await call.openFile({ path });
    expect(call.clearRecent()).toEqual({ ok: true });
    expect(call.fileInfo().recent).toEqual([]);
  });
});

describe("save", () => {
  test("an unsaved note goes through Save as", () => {
    expect(call.saveFile({ doc: noteDoc("x"), path: null })).toEqual({ cancelled: true, path: null, message: "", needsSaveAs: true });
  });

  test("Save writes the note where it lives, or as MS Project XML", () => {
    const folder = dir("save");
    const path = join(folder, "n.noter.html");
    const saved = call.saveFile({ doc: noteDoc("Note"), path });
    expect(saved).toEqual({ cancelled: false, path, message: "Saved n.noter.html" });
    expect(readFileSync(path, "utf8")).toContain("Note");
    expect(lastTitle()).toBe("Noter  n.noter.html");

    const xml = join(folder, "p.xml");
    expect(call.saveFile({ doc: projectDoc(projectBlock().project), path: xml, format: "mspdi" }).path).toBe(xml);
    expect(readFileSync(xml, "utf8")).toContain("<Project");

    const failed = call.saveFile({ doc: noteDoc("No plan"), path: join(folder, "q.xml"), format: "mspdi" });
    expect(failed.cancelled).toBe(true);
    expect(failed.message).toContain("no project plan");
  });

  test("Save as names the file after the note, or after what was typed", async () => {
    const folder = dir("saveas");
    const byTitle = await call.saveFileAs({ doc: noteDoc("Weekly"), directory: folder });
    expect(byTitle.path).toBe(join(folder, "Weekly.noter.html"));
    const typed = await call.saveFileAs({ doc: noteDoc("Weekly"), directory: folder, filename: "  other  " });
    expect(typed.message).toBe("Saved other.noter.html");
    const untitled = await call.saveFileAs({ doc: { ...noteDoc(""), title: "" }, directory: folder });
    expect(untitled.path).toBe(join(folder, "note.noter.html"));
  });

  test("Save as asks for a folder; cancelling saves nothing; a failure says why", async () => {
    const folder = dir("saveas-panel");
    dialogs.open.push([folder]);
    expect((await call.saveFileAs({ doc: noteDoc("Pick") })).path).toBe(join(folder, "Pick.noter.html"));
    expect((dialogs.calls[0]!.options as { canChooseDirectory: boolean }).canChooseDirectory).toBe(true);
    expect(await call.saveFileAs({ doc: noteDoc("Pick") })).toEqual({ cancelled: true, path: null, message: "" });
    expect(await call.pickFolder()).toEqual({ path: null });

    const blocker = join(folder, "file-not-folder");
    writeFileSync(blocker, "x");
    const failed = await call.saveFileAs({ doc: noteDoc("Bad"), directory: blocker });
    expect(failed.cancelled).toBe(true);
    expect(failed.message).not.toBe("");
  });
});

describe("export", () => {
  test("a note exports under its title with the format's suffix", async () => {
    const folder = dir("export");
    const html = await call.exportFile({ doc: noteDoc("Report"), format: "html", directory: folder });
    expect(html).toEqual({ cancelled: false, path: null, message: "Exported Report.noter.html" });
    const json = await call.exportFile({ doc: noteDoc("Report"), format: "json", directory: folder, filename: "data.noter.json" });
    expect(json.message).toBe("Exported data.noter.json");
    expect(JSON.parse(readFileSync(join(folder, "data.noter.json"), "utf8")).title).toBe("Report");
    const svg = await call.exportFile({ doc: noteDoc(""), format: "svg", directory: folder });
    expect(svg.message).toBe("Exported note.svg");
    const csv = await call.exportFile({ doc: projectDoc(projectBlock().project), format: "csv", directory: folder, filename: "plan" });
    expect(csv.message).toBe("Exported plan.csv");
  });

  test("a preset sent by the view is checked before it is used", async () => {
    const folder = dir("export-preset");
    const preset = { ...structuredClone(BUILTIN_PRESETS[0]!), accent: "not a colour" };
    const result = await call.exportFile({ doc: noteDoc("Themed"), format: "html", directory: folder, preset, project: "Apollo" });
    expect(result.message).toBe("Exported Themed.noter.html");
    expect(readFileSync(join(folder, "Themed.noter.html"), "utf8")).not.toContain("not a colour");
  });

  test("export asks for a folder; a cancel or a failure writes nothing", async () => {
    expect(await call.exportFile({ doc: noteDoc("x"), format: "html" })).toEqual({ cancelled: true, path: null, message: "" });
    const blocker = join(dir("export-bad"), "file");
    writeFileSync(blocker, "x");
    const failed = await call.exportFile({ doc: noteDoc("x"), format: "html", directory: blocker });
    expect(failed.cancelled).toBe(true);
    expect(failed.message).not.toBe("");
  });

  test("picked shapes export as a picture with their Markdown beside it, under the same name", async () => {
    const folder = dir("image-md");
    const result = await call.exportImage({ data: "<svg/>", format: "svg", directory: folder, filename: "Two shapes", markdown: "# Two shapes\n" });
    expect(result.message).toBe("Exported Two shapes.svg and Two shapes.md");
    expect(readFileSync(join(folder, "Two shapes.md"), "utf8")).toBe("# Two shapes\n");
    expect(existsSync(join(folder, "Two shapes.svg"))).toBe(true);
  });

  test("a picture exports as SVG (with an XML prolog), PNG or HTML", async () => {
    const folder = dir("image");
    expect(await call.exportImage({ data: "<svg/>", format: "svg", directory: folder })).toMatchObject({ message: "Exported plan.svg" });
    expect(readFileSync(join(folder, "plan.svg"), "utf8")).toStartWith('<?xml version="1.0" encoding="UTF-8"?>\n<svg/>');
    await call.exportImage({ data: '<?xml version="1.0"?><svg/>', format: "svg", directory: folder, filename: "kept.svg" });
    expect(readFileSync(join(folder, "kept.svg"), "utf8")).toBe('<?xml version="1.0"?><svg/>');

    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString("base64");
    expect((await call.exportImage({ data: `data:image/png;base64,${png}`, format: "png", directory: folder, filename: "chart" })).message).toBe("Exported chart.png");
    expect([...readFileSync(join(folder, "chart.png"))]).toEqual([0x89, 0x50, 0x4e, 0x47]);
    expect(await call.exportImage({ data: "nonsense", format: "png", directory: folder })).toEqual({
      cancelled: true,
      path: null,
      message: "The picture could not be drawn.",
    });

    await call.exportImage({ data: "<p>hi</p>", format: "html", directory: folder, filename: "page.html" });
    expect(readFileSync(join(folder, "page.html"), "utf8")).toBe("<p>hi</p>");
  });

  test("a picture export asks for a folder; a failure says why", async () => {
    expect(await call.exportImage({ data: "<svg/>", format: "svg" })).toEqual({ cancelled: true, path: null, message: "" });
    const failed = await call.exportImage({ data: "<svg/>", format: "svg", directory: join(scratch, "no", "such", "folder") });
    expect(failed.cancelled).toBe(true);
    expect(failed.message).not.toBe("");
  });
});

describe("files from the desktop", () => {
  test("the open queue is taken once, keeping only files that exist", () => {
    const path = writeNote(join(dir("queue"), "q.noter.html"));
    mkdirSync(join(homedir(), "Noter"), { recursive: true });
    writeFileSync(join(homedir(), "Noter", "open.queue"), `${path}\n${join(scratch, "gone.noter.html")}\n`);
    expect(call.takeOpenRequests().paths).toEqual([path]);
    expect(call.takeOpenRequests().paths).toEqual([]);
  });

  test("a file queued while the app runs reaches the view and brings the window forward", async () => {
    const path = writeNote(join(dir("watch"), "w.noter.html"));
    const before = rpc.sent.length;
    writeFileSync(join(homedir(), "Noter", "open.queue"), `${path}\n`);
    const deadline = Date.now() + 2000;
    while (rpc.sent.length === before && Date.now() < deadline) await Bun.sleep(20);
    expect(rpc.sent.slice(before)).toContainEqual({ name: "openPaths", payload: { paths: [path] } });
    expect(windowCalls.some((entry) => entry.method === "activate")).toBe(true);

    // A desktop that will not raise the window does not stop the file.
    const { win } = await import("./index");
    const activate = win.activate;
    win.activate = () => {
      throw new Error("no");
    };
    try {
      const again = rpc.sent.length;
      writeFileSync(join(homedir(), "Noter", "open.queue"), `${path}\n`);
      const until = Date.now() + 2000;
      while (rpc.sent.length === again && Date.now() < until) await Bun.sleep(20);
      expect(rpc.sent.length).toBe(again + 1);
    } finally {
      win.activate = activate;
    }
  });
});

describe("tools and prompts", () => {
  test("an empty PlantUML diagram draws nothing and asks for nothing", async () => {
    expect(await call.renderPlantUml({ source: "  ", dark: false })).toEqual({ svg: null, message: "" });
  });

  test("project tools report what is installed", () => {
    const tools = call.projectTools();
    expect(typeof tools.java).toBe("boolean");
    expect(typeof tools.uv).toBe("boolean");
    expect(typeof tools.reader).toBe("boolean");
  });

  test("unsaved changes: Save, Discard or Cancel", async () => {
    dialogs.message.push(0, 1, 2);
    expect(await call.confirmDiscard({ action: "closing" })).toEqual({ choice: "save" });
    expect(await call.confirmDiscard({ action: "closing", detail: "plan.noter.html" })).toEqual({ choice: "discard" });
    expect(await call.confirmDiscard({ action: "quitting" })).toEqual({ choice: "cancel" });
    const [first, second] = dialogs.calls.map((entry) => entry.options as { message: string; detail: string; buttons: string[] });
    expect(first).toMatchObject({ message: "Save this note before closing?", detail: "This note has never been saved.", buttons: ["Save", "Discard", "Cancel"] });
    expect(second!.detail).toBe("plan.noter.html");
  });

  test("a picture is read into the note; the panel is filtered to pictures", async () => {
    const path = join(dir("pics"), "dot.png");
    writeFileSync(path, new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    const added = await call.pickImage({ path });
    expect(added).toMatchObject({ cancelled: false, name: "dot.png", message: "Added dot.png" });
    expect(added.src).toStartWith("data:image/png;base64,");

    expect(await call.pickImage({})).toEqual({ cancelled: true, src: "", name: "", message: "" });
    expect(String((dialogs.calls[0]!.options as { allowedFileTypes: string }).allowedFileTypes)).toContain("png");
    const failed = await call.pickImage({ path: join(scratch, "nothing.png") });
    expect(failed.cancelled).toBe(true);
    expect(failed.message).not.toBe("");
  });

  test("folders: the picked one, a listing, the home folder", async () => {
    const folder = dir("listing");
    writeNote(join(folder, "x.noter.html"));
    dialogs.open.push([folder]);
    expect(await call.pickFolder()).toEqual({ path: folder });
    const listing = call.listDirectory({ path: folder });
    expect(JSON.stringify(listing)).toContain("x.noter.html");
    // The Noter folder, made on first use, is where every panel starts.
    expect(call.homeDirectory()).toEqual({ path: join(homedir(), "Noter") });
  });

  test("reveal opens the folder with the desktop's opener, and says when it cannot", () => {
    const spawn = Bun.spawn;
    const platform = process.platform;
    const ran: string[][] = [];
    try {
      (Bun as { spawn: unknown }).spawn = (command: string[]) => {
        ran.push(command);
        return {};
      };
      expect(call.reveal({ path: "/some/folder" })).toEqual({ ok: true });
      expect(ran[0]).toEqual(["xdg-open", "/some/folder"]);
      (Bun as { spawn: unknown }).spawn = () => {
        throw new Error("no opener");
      };
      expect(call.reveal({ path: "/some/folder" })).toEqual({ ok: false });
      (Bun as { spawn: unknown }).spawn = (command: string[]) => {
        ran.push(command);
        return {};
      };
      for (const platform of ["darwin", "win32"]) {
        Object.defineProperty(process, "platform", { value: platform, configurable: true });
        call.reveal({ path: "/some/folder" });
      }
      expect(ran.slice(1)).toEqual([["open", "/some/folder"], ["explorer", "\\some\\folder"]]);
    } finally {
      Object.defineProperty(process, "platform", { value: platform, configurable: true });
      (Bun as { spawn: unknown }).spawn = spawn;
    }
  });
});

describe("the window", () => {
  test("setTitle falls back to the app's name", () => {
    expect(call.setTitle({ title: "Hello" })).toEqual({ ok: true });
    expect(lastTitle()).toBe("Hello");
    call.setTitle({ title: "" });
    expect(lastTitle()).toBe("Noter");
  });

  test("minimise, maximise and restore", () => {
    windowState.maximized = false;
    expect(call.windowControl({ action: "minimize" })).toEqual({ maximized: false });
    expect(windowCalls.at(-1)!.method).toBe("minimize");
    expect(call.windowControl({ action: "toggleMaximize" })).toEqual({ maximized: true });
    expect(windowCalls.at(-1)!.method).toBe("maximize");
    expect(call.windowControl({ action: "toggleMaximize" })).toEqual({ maximized: false });
    expect(windowCalls.at(-1)!.method).toBe("unmaximize");
  });

  test("when the desktop cannot say, the app's own record of maximised counts", () => {
    windowState.maximizedThrows = true;
    try {
      expect(call.windowControl({ action: "toggleMaximize" })).toEqual({ maximized: true });
      expect(call.windowResizeStart()).toMatchObject({ maximized: true });
      expect(call.windowSetFrame({ x: 0, y: 0, width: 10, height: 10 })).toEqual({ ok: false });
      expect(call.windowControl({ action: "toggleMaximize" })).toEqual({ maximized: false });
    } finally {
      windowState.maximizedThrows = false;
      windowState.maximized = false;
    }
  });

  test("resizing from an edge: the frame, never smaller than the minimum, not while maximised", () => {
    windowState.maximized = false;
    expect(call.windowResizeStart()).toEqual({ ...windowState.frame, maximized: false });
    expect(call.windowSetFrame({ x: 10.4, y: 20.6, width: 50, height: 60 })).toEqual({ ok: true });
    const set = windowCalls.at(-1)!;
    expect(set.method).toBe("setFrame");
    expect(set.args[0]).toBe(10);
    expect(set.args[1]).toBe(21);
    expect(set.args[2] as number).toBeGreaterThan(50);
    expect(set.args[3] as number).toBeGreaterThan(60);
    windowState.maximized = true;
    expect(call.windowSetFrame({ x: 0, y: 0, width: 900, height: 700 })).toEqual({ ok: false });
    windowState.maximized = false;
  });

  test("the interface zoom is kept between 70% and 160%", async () => {
    expect(call.setPageZoom({ zoom: 3 })).toEqual({ ok: true });
    expect(windowCalls.at(-1)).toEqual({ method: "setPageZoom", args: [1.6] });
    call.setPageZoom({ zoom: 0.1 });
    expect(windowCalls.at(-1)).toEqual({ method: "setPageZoom", args: [0.7] });
    const { win } = await import("./index");
    const original = win.setPageZoom;
    win.setPageZoom = () => {
      throw new Error("unsupported");
    };
    try {
      expect(call.setPageZoom({ zoom: 1 })).toEqual({ ok: false });
    } finally {
      win.setPageZoom = original;
    }
  });

  test("a webview that cannot zoom (Electrobun on Linux) is reported, not taken for done", () => {
    windowState.zoomWorks = false;
    windowState.zoom = 1;
    try {
      expect(call.setPageZoom({ zoom: 1.1 })).toEqual({ ok: false });
      expect(call.setPageZoom({ zoom: 1 })).toEqual({ ok: true });
    } finally {
      windowState.zoomWorks = true;
    }
  });

  test("closing the window ends the process shortly after", async () => {
    const exit = process.exit;
    const codes: (number | undefined)[] = [];
    process.exit = ((code?: number) => {
      codes.push(code);
    }) as typeof process.exit;
    try {
      expect(call.windowControl({ action: "close" })).toMatchObject({ maximized: expect.any(Boolean) });
      expect(windowCalls.at(-1)!.method).toBe("close");
      await Bun.sleep(100);
      expect(codes).toEqual([0]);
    } finally {
      process.exit = exit;
    }
  });
});

describe("settings, templates, drafts and the session", () => {
  test("settings come with the desktop's scheme; a change is kept", () => {
    const { settings, system } = call.settings();
    expect(system).toBe("light");
    expect(settings.theme).toBe("system");
    expect(call.updateSettings({ theme: "dark" }).settings.theme).toBe("dark");
    expect(call.settings().settings.theme).toBe("dark");
    call.updateSettings({ theme: "system" });
  });

  test("a template is saved, listed, read and removed", () => {
    const saved = call.saveTemplate({ doc: noteDoc("Draft"), name: "Weekly review" });
    expect(saved.message).toBe('Saved the template "Weekly review"');
    const listed = call.listTemplates();
    expect(listed.folder).toBe(join(homedir(), "Noter", "templates"));
    expect(listed.templates.map((entry: { name: string }) => entry.name)).toContain("Weekly review");
    expect(call.readTemplate({ path: saved.path })).toMatchObject({ doc: { title: "Weekly review" }, message: "" });
    expect(call.deleteTemplate({ path: saved.path })).toEqual({ ok: true, message: "Template removed" });
    expect(existsSync(saved.path)).toBe(false);
  });

  test("templates outside the templates folder are refused", () => {
    const outside = writeNote(join(dir("tpl"), "t.noter.html"));
    expect(call.readTemplate({ path: outside })).toEqual({ doc: null, message: "That file is not in the templates folder." });
    expect(call.deleteTemplate({ path: outside })).toEqual({ ok: false, message: "That file is not in the templates folder." });
    expect(existsSync(outside)).toBe(true);
    const failed = call.saveTemplate({ doc: null, name: "Broken" });
    expect(failed.path).toBeNull();
    expect(failed.message).not.toBe("");
  });

  test("drafts are written, listed and discarded; a draft without a key is refused", () => {
    const error = console.error;
    const logged: string[] = [];
    console.error = (message: string) => void logged.push(message);
    try {
      expect(call.saveDraft({ key: "draft1", path: null, format: "noter", doc: noteDoc("Unsaved") })).toEqual({ ok: true });
      expect(call.listDrafts().drafts.map((draft: { key: string }) => draft.key)).toEqual(["draft1"]);
      expect(call.discardDraft({ key: "draft1" })).toEqual({ ok: true });
      expect(call.listDrafts().drafts).toEqual([]);
      expect(call.saveDraft({ key: "///", path: null, format: "noter", doc: noteDoc("x") })).toEqual({ ok: false });
      expect(logged[0]).toBe("Could not write a draft: A draft needs a key.");
      expect(call.discardDraft({ key: "" })).toEqual({ ok: false });
    } finally {
      console.error = error;
    }
  });

  test("the session is saved and loaded; one that cannot be written is reported", () => {
    const error = console.error;
    const logged: string[] = [];
    console.error = (message: string) => void logged.push(message);
    try {
      expect(call.saveSession({ session: { tabs: [], active: 0 } })).toEqual({ ok: true });
      expect(call.loadSession()).not.toBeUndefined();
      const sessionFile = join(homedir(), "Noter", "session.json");
      rmSync(sessionFile, { force: true });
      mkdirSync(`${sessionFile}.tmp`, { recursive: true });
      writeFileSync(join(`${sessionFile}.tmp`, "x"), "");
      expect(call.saveSession({ session: { tabs: [], active: 0 } })).toEqual({ ok: false });
      expect(logged[0]).toStartWith("Could not write the session: ");
      rmSync(`${sessionFile}.tmp`, { recursive: true, force: true });
    } finally {
      console.error = error;
    }
  });

  test("user plugins are listed from ~/Noter/plugins", () => {
    mkdirSync(join(homedir(), "Noter", "plugins", "hello"), { recursive: true });
    writeFileSync(join(homedir(), "Noter", "plugins", "hello", "plugin.js"), "export default {}");
    const { plugins } = call.listPlugins();
    expect(plugins).toContainEqual({ id: "hello", path: join(homedir(), "Noter", "plugins", "hello", "plugin.js"), source: "export default {}" });
  });
});

describe("Find in Notes and the view's log", () => {
  test("searchLibrary finds words in notes saved under ~/Noter (after a background refresh)", async () => {
    writeNote(join(homedir(), "Noter", "searchable.noter.html"), noteDoc("Searchable", "the zebracorn grazes"));
    const result = await call.searchLibrary({ query: "zebracorn", options: {}, exclude: [] });
    expect(result.matchCount).toBe(1);
    expect(result.rows[0].path).toBe(join(homedir(), "Noter", "searchable.noter.html"));
  });

  test("the view's log lines are printed with a prefix", () => {
    const log = console.log;
    const lines: string[] = [];
    console.log = (line: string) => void lines.push(line);
    try {
      rpc.handlers.messages!.logToBun!({ msg: "hello" } as never);
    } finally {
      console.log = log;
    }
    expect(lines).toEqual(["[view] hello"]);
  });
});
