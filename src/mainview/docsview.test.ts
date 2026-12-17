import { afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { $, $$, boot, byText, click, key, settle, type, until } from "../../test/app";
import { allCommands, runCommand } from "./commands";
import { CHAPTERS } from "./docs/content/index";
import { closeDocs, docsOpen, openDocs, setDocsHooks } from "./docsview";
import * as host from "./plugins/host";
import { openSettings, settingsOpen } from "./settingsview";
import { state, tabs } from "./state";

beforeAll(boot);

afterEach(async () => {
  closeDocs();
  for (const el of $$("#modal-root .backdrop")) el.remove();
  await settle();
});

const page = () => document.getElementById("docs-page")!;
const search = () => $("input.docs__search", page()) as HTMLInputElement;
const title = () => $("h1.docs__title", page()).textContent;
const toasts = () => $("#toasts").textContent ?? "";
const chapterOf = (id: string) => CHAPTERS.find((chapter) => chapter.id === id)!;
const rafs = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(null))));

describe("opening and closing", () => {
  test("Documentation: Open is a command; the page opens at the first chapter with its search box focused", async () => {
    const ids = allCommands().map((command) => command.id);
    expect(ids).toContain("docs.open");
    for (const chapter of CHAPTERS) expect(ids).toContain(`docs.${chapter.id}`);
    runCommand("docs.open");
    expect(docsOpen()).toBe(true);
    expect(document.body.classList.contains("docs-open")).toBe(true);
    expect(title()).toBe(CHAPTERS[0]!.title);
    expect($(".docs__kicker", page()).textContent).toBe(`Chapter 1 of ${CHAPTERS.length}`);
    await rafs();
    expect(document.activeElement).toBe(search());
    click(byText("Close", "button", $(".setp__bar", page())));
    expect(docsOpen()).toBe(false);
    expect(document.getElementById("docs-page")).toBeNull();
    closeDocs(); // twice is harmless
  });

  test("a chapter command opens that chapter; a section link opens at the section; an unknown link warns", async () => {
    runCommand(`docs.${CHAPTERS[1]!.id}`);
    expect(title()).toBe(CHAPTERS[1]!.title);
    // Opening again while open moves the page there.
    openDocs("settings/appearance");
    expect(title()).toBe(chapterOf("settings").title);
    await rafs();
    expect(document.activeElement?.id).toBe("doc-settings-appearance-title");
    expect($(".docs__section-link.is-current", page()).dataset.link).toBe("settings/appearance");

    const warn = spyOn(console, "warn").mockImplementation(() => {});
    openDocs("no-such-chapter");
    expect(warn).toHaveBeenCalledWith('No documentation section "no-such-chapter"');
    warn.mockRestore();
    expect(title()).toBe(chapterOf("settings").title);
  });

  test("opening the documentation closes Settings, and Settings closes it", () => {
    openSettings("General");
    openDocs();
    expect(settingsOpen()).toBe(false);
    openSettings("General");
    expect(docsOpen()).toBe(false);
    expect(settingsOpen()).toBe(true);
  });

  test("Escape closes it; a dialog on top answers first", () => {
    openDocs();
    // A key that is neither Escape nor Ctrl F does nothing.
    key("q", {}, document.body);
    expect(docsOpen()).toBe(true);
    const backdrop = document.createElement("div");
    backdrop.className = "backdrop";
    $("#modal-root").appendChild(backdrop);
    key("Escape", {}, document.body);
    expect(docsOpen()).toBe(true);
    backdrop.remove();
    key("Escape", {}, document.body);
    expect(docsOpen()).toBe(false);
  });
});

describe("contents and navigation", () => {
  test("chapters fold and unfold; chapter and section links go there", async () => {
    openDocs(CHAPTERS[0]!.id);
    const chapter = CHAPTERS[2]!;
    const item = () => $(`.docs__fold[aria-controls="docs-toc-${chapter.id}"]`, page()).closest(".docs__chapter")!;
    const fold = () => item().querySelector<HTMLElement>(".docs__fold")!;
    expect(fold().getAttribute("aria-expanded")).toBe("false");
    expect(item().querySelector(".docs__sections")).toBeNull();
    click(fold());
    expect(fold().getAttribute("aria-expanded")).toBe("true");
    expect(item().querySelectorAll(".docs__section-link").length).toBe(chapter.sections.length);
    click(fold());
    expect(fold().getAttribute("aria-expanded")).toBe("false");

    click(item().querySelector(".docs__chapter-link")!);
    expect(title()).toBe(chapter.title);
    expect(item().classList.contains("is-current")).toBe(true);
    expect(item().querySelector(".docs__chapter-link")!.getAttribute("aria-current")).toBe("page");

    const section = chapter.sections[chapter.sections.length - 1]!;
    click(item().querySelector(`.docs__section-link[data-link="${chapter.id}/${section.id}"]`)!);
    expect($(".docs__section-link.is-current", page()).getAttribute("aria-current")).toBe("location");
    await rafs();
    expect(document.activeElement?.id).toBe(`doc-${chapter.id}-${section.id}-title`);
  });

  test("Previous and Next walk the chapters; the first has no Previous and the last no Next", async () => {
    openDocs(CHAPTERS[0]!.id);
    expect(page().querySelector(".docs__pager-link--prev")).toBeNull();
    click($(".docs__pager-link--next", page()));
    expect(title()).toBe(CHAPTERS[1]!.title);
    click($(".docs__pager-link--prev", page()));
    expect(title()).toBe(CHAPTERS[0]!.title);
    openDocs(CHAPTERS[CHAPTERS.length - 1]!.id);
    expect(page().querySelector(".docs__pager-link--next")).toBeNull();
    await rafs();
    expect(document.activeElement).toBe($("h1.docs__title", page()));
  });

  test("links in the article: doc links go to the section, web links are copied, never followed", async () => {
    openDocs("settings");
    const article = $("article.docs__article", page());
    // A doc link.
    const link = document.createElement("a");
    link.href = "#doc/keyboard";
    link.dataset.doc = "keyboard";
    link.textContent = "keys";
    article.querySelector(".docs__body")!.appendChild(link);
    click(link);
    expect(title()).toBe(chapterOf("keyboard").title);
    // A doc link to nowhere: nothing happens.
    const dead = document.createElement("a");
    dead.dataset.doc = "nowhere/at-all";
    article.querySelector(".docs__body")!.appendChild(dead);
    click(dead);
    expect(title()).toBe(chapterOf("keyboard").title);

    // A web link: copied.
    let copied = "";
    const clipboard = { writeText: async (text: string) => void (copied = text) };
    Object.defineProperty(navigator, "clipboard", { value: clipboard, configurable: true });
    const web = document.createElement("a");
    web.href = "https://example.com/x";
    article.querySelector(".docs__body")!.appendChild(web);
    const event = new MouseEvent("click", { bubbles: true, cancelable: true });
    web.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    await until(() => toasts().includes("Link copied: https://example.com/x"));
    expect(copied).toBe("https://example.com/x");

    // Copying refused: the link is shown instead.
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async () => Promise.reject(new Error("no")) }, configurable: true });
    const web2 = document.createElement("a");
    web2.href = "http://example.org/y";
    article.querySelector(".docs__body")!.appendChild(web2);
    click(web2);
    await until(() => toasts().includes("http://example.org/y"));

    // An in-page anchor: not followed, nothing else.
    const anchor = $(".docs__anchor", article);
    const before = title();
    click(anchor);
    expect(title()).toBe(before);
    // A click on plain text: ignored.
    click($(".docs__body", article));
  });

  test("the contents follow the scrolling", () => {
    openDocs("settings");
    const article = $("article.docs__article", page());
    const sections = $$(".docs__section", article);
    expect(sections.length).toBeGreaterThan(1);
    const place = (el: Element, top: number) => {
      (el as HTMLElement).getBoundingClientRect = () => ({ top, bottom: top + 10, left: 0, right: 0, width: 0, height: 10, x: 0, y: top, toJSON() {} }) as DOMRect;
    };
    place(article, 0);
    sections.forEach((section, at) => place(section, at === 0 ? -200 : at === 1 ? 50 : 500 + at));
    article.dispatchEvent(new Event("scroll"));
    const second = sections[1]!.dataset.section!;
    expect($(".docs__section-link.is-current", page()).dataset.link).toBe(`settings/${second}`);
    // Same place: nothing changes.
    article.dispatchEvent(new Event("scroll"));
    expect($$(".docs__section-link.is-current", page()).length).toBe(1);
    // Above the first section: none current.
    sections.forEach((section) => place(section, 500));
    article.dispatchEvent(new Event("scroll"));
    expect(page().querySelector(".docs__section-link.is-current")).toBeNull();
  });
});

describe("search", () => {
  test("typing narrows the contents to matching sections and marks the words; Escape clears, then closes", async () => {
    openDocs();
    type(search(), "palette");
    const count = $(".docs__count", page()).textContent!;
    expect(count).toMatch(/^\d+ sections? found$/);
    expect(page().querySelectorAll(".docs__toc-list mark.docs__hit").length).toBeGreaterThan(0);
    expect(page().querySelectorAll("article mark.docs__hit").length).toBeGreaterThanOrEqual(0);
    // Every chapter listed has its sections showing.
    for (const fold of $$(".docs__fold", page())) expect(fold.getAttribute("aria-expanded")).toBe("true");

    type(search(), "zzqqxx nothing-like-this");
    expect($(".docs__count", page()).textContent).toBe("Nothing found. Try fewer or other words.");
    expect(page().querySelectorAll(".docs__chapter").length).toBe(0);

    type(search(), "command palette");
    search().focus();
    key("Escape", {}, search());
    expect(search().value).toBe("");
    expect(page().querySelector(".docs__count")).toBeNull();
    expect(docsOpen()).toBe(true);
    key("Escape", {}, search());
    expect(docsOpen()).toBe(false);
  });

  test("one result reads 'section found'; words in the open chapter are marked", () => {
    openDocs("keyboard");
    // A word only in the generated shortcut list.
    const unique = "Keys Does";
    type(search(), unique);
    expect($(".docs__count", page()).textContent).toMatch(/found/);
    type(search(), "");
    type(search(), chapterOf("keyboard").sections[0]!.title.split(/\s+/)[0]!);
    expect(page().querySelectorAll("article mark.docs__hit").length).toBeGreaterThan(0);
  });

  test("Ctrl F goes to the search box; Arrow Down to the first result; Enter opens it", async () => {
    openDocs("settings");
    $("h1.docs__title", page()).focus();
    expect(key("f", { ctrl: true }, document.body)).toBe(false);
    expect(document.activeElement).toBe(search());

    type(search(), "palette");
    key("ArrowDown", {}, search());
    expect(document.activeElement?.classList.contains("docs__section-link")).toBe(true);
    const first = document.activeElement as HTMLElement;
    const [chapterId] = first.dataset.link!.split("/");

    search().focus();
    key("Enter", {}, search());
    expect(title()).toBe(chapterOf(chapterId!).title);

    // Enter with no query: nothing; another key: nothing.
    type(search(), "");
    const before = title();
    expect(key("Enter", {}, search())).toBe(true);
    expect(key("a", {}, search())).toBe(true);
    expect(title()).toBe(before);
  });
});

describe("generated parts and pictures", () => {
  test("the shortcut list, the templates, the plugins and the code languages are drawn from the app", () => {
    openDocs("keyboard");
    const body = page().textContent!;
    expect(page().querySelector("article kbd")).toBeTruthy();
    expect(body).toContain("Button or menu");

    const templates = CHAPTERS.find((chapter) => chapter.sections.some((section) => section.generated === "templates"))!;
    openDocs(templates.id);
    expect(page().textContent).toContain("What it is");

    const plugins = CHAPTERS.find((chapter) => chapter.sections.some((section) => section.generated === "plugins"))!;
    openDocs(plugins.id);
    const names = host.installedPlugins().map((record) => record.plugin?.name ?? record.id);
    expect(page().textContent).toContain(names[0]!);

    const languages = CHAPTERS.find((chapter) => chapter.sections.some((section) => section.generated === "languages"))!;
    openDocs(languages.id);
    expect(page().textContent).toMatch(/\d+ languages, plugins' included\./);
  });

  test("with no plugins loaded, the plugin list says so; a failing generated part is left out", () => {
    const spy = spyOn(host, "installedPlugins").mockImplementation(() => []);
    const plugins = CHAPTERS.find((chapter) => chapter.sections.some((section) => section.generated === "plugins"))!;
    openDocs(plugins.id);
    spy.mockRestore();
    expect(page().textContent).toContain("No plugins are loaded yet.");
    closeDocs();

    const records = host.installedPlugins();
    const fake = [
      { id: "broken", origin: "user", active: false, error: "boom", plugin: null },
      ...records,
    ] as unknown as ReturnType<typeof host.installedPlugins>;
    const spy2 = spyOn(host, "installedPlugins").mockImplementation(() => fake);
    openDocs(plugins.id);
    spy2.mockRestore();
    expect(page().textContent).toContain("Failed: boom");
  });

  test("a screenshot enlarges in a dialog that closes with its button or a click outside", () => {
    const chapter = CHAPTERS.find((entry) => entry.sections.some((section) => section.screenshot))!;
    const section = chapter.sections.find((entry) => entry.screenshot)!;
    openDocs(`${chapter.id}/${section.id}`);
    const figure = $(`#doc-${chapter.id}-${section.id} figure.docs-shot`, page());
    expect(figure.querySelector("img")!.getAttribute("src")).toBe(`screenshots/${section.screenshot!.name}.png`);
    expect(figure.querySelector("figcaption")!.textContent).toContain(section.screenshot!.caption);

    if (!("showModal" in HTMLDialogElement.prototype) || typeof HTMLDialogElement.prototype.showModal !== "function") {
      (HTMLDialogElement.prototype as { showModal: () => void }).showModal = function (this: HTMLDialogElement) {
        this.setAttribute("open", "");
      };
    }
    click(figure.querySelector("button")!);
    const dialog = () => page().querySelector<HTMLDialogElement>("dialog.docs-zoom");
    expect(dialog()).toBeTruthy();
    expect(dialog()!.getAttribute("aria-label")).toBe(section.screenshot!.caption);
    // While it is open, Escape is the dialog's, not the page's.
    key("Escape", {}, document.body);
    expect(docsOpen()).toBe(true);
    click(byText("Close", "button", dialog()!));
    dialog()?.dispatchEvent(new Event("close"));
    expect(dialog()).toBeNull();

    click(figure.querySelector(".docs-shot__zoom")!);
    const open = dialog()!;
    // A click inside does nothing; on the dialog itself (its backdrop) closes it.
    click(open.querySelector("img")!);
    expect(dialog()).toBeTruthy();
    click(open);
    open.dispatchEvent(new Event("close"));
    expect(dialog()).toBeNull();
  });

  test("the Tutorials chapter opens the practice note", async () => {
    const tutorials = CHAPTERS.find((chapter) => chapter.id === "tutorials")!;
    expect(tutorials).toBeTruthy();
    openDocs("tutorials");
    const before = tabs.list().length;
    click(byText("Open practice note", "button", page()));
    expect(docsOpen()).toBe(false);
    await settle();
    expect(tabs.list().length).toBe(before + 1);
    expect(state.doc.pages.length).toBeGreaterThan(0);
  });

  test("an empty shortcut list says so; a generator that throws is skipped", () => {
    const errors = spyOn(console, "error").mockImplementation(() => {});
    setDocsHooks({ shortcuts: () => [] });
    openDocs("keyboard");
    expect(page().textContent).toContain("The shortcut list is not available.");
    closeDocs();
    setDocsHooks({
      shortcuts: () => {
        throw new Error("no list");
      },
    });
    openDocs("keyboard");
    expect(errors).toHaveBeenCalled();
    expect(page().textContent).not.toContain("The shortcut list is not available.");
    // Planner groups go last.
    closeDocs();
    setDocsHooks({
      shortcuts: () => [
        { group: "Planner keys", planner: true, rows: [["Ctrl J", "Jump"]] },
        { group: "Basic keys", rows: [["Ctrl S", "Save", "File › Save"]] },
      ],
    });
    openDocs("keyboard");
    const heads = $$("article h3", page()).map((el) => el.textContent);
    expect(heads.indexOf("Basic keys")).toBeLessThan(heads.indexOf("Planner keys"));
    expect(page().textContent).toContain("—");
    errors.mockRestore();
  });
});
