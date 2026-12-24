/**
 * The template gallery: where a new note or a new page starts.
 *
 * One dialog serves both:
 *   - New note (Ctrl N): pick a template; the note opens in a new tab.
 *     "Use for every new note" makes it the default (Settings has it too).
 *   - New page (sidebar +, Ctrl Alt N): a name, and Blank — selected by
 *     default — or a template, whose pages land in the tree where asked.
 *
 * Templates come from the registry (`shared/notetemplates.ts`, plus any
 * a plugin added) and from ~/Noter/templates (saved by "Save as
 * template…"). The dialog is keyboard-first: type to filter, arrows to
 * move, Enter to create, Escape to back out. The right-hand side
 * previews the selected template: its pages, their headings and their
 * properties. Right-click a card for its menu (`cardMenu`): Create from
 * it, the default, and for a template saved on disk the shared actions
 * of its file (docs/PLATFORM.md, "Menus").
 *
 * "Apply template…" (`applyTemplateTo`, a shared action on pages) pours a
 * template into pages that exist: its blocks at the start or the end,
 * its properties merged in, one undo step.
 */
import { iconSvg } from "../shared/icons";
import {
  allTemplates,
  TEMPLATE_CATEGORIES,
  docFromTemplate,
  pagesFromSavedTemplate,
  templateName,
  type NoteTemplate,
} from "../shared/notetemplates";
import { plainText } from "../shared/richtext";
import type { DocPage, NoterDoc, UserTemplateInfo } from "../shared/types";
import { emptyDoc } from "../shared/document";
import { sameNote, type ItemRef } from "../shared/itemref";
import { applyTemplate, templateContent, type ApplyResult, type TemplatePlace } from "../shared/applytemplate";
import { registerAction } from "./actions";
import { quickPick } from "./commandpalette";
import { clear, h, menuAt, modal, toast, type MenuEntry } from "./dom";
import { platformMenu } from "./itemactions";
import { activeNoteKey } from "./platform";
import { edit, rpc, state } from "./state";
import { settings } from "./settings";

/** What was picked: a built-in template, or one saved on disk. */
export type TemplateChoice =
  | { kind: "builtin"; template: NoteTemplate }
  | { kind: "saved"; info: UserTemplateInfo; base?: NoteTemplate };

const BLANK = allTemplates().find((template) => template.id === "blank")!;

/** The built-in templates the gallery offers: all but those hidden in Settings. */
function builtins(): NoteTemplate[] {
  const hidden = new Set(settings().hiddenTemplates);
  return allTemplates().filter((template) => template.id === "blank" || !hidden.has(template.id));
}

/**
 * A built-in as the gallery offers it: its customised copy when there
 * is one (Settings › Templates › Customise), the built-in otherwise.
 */
function choiceFor(template: NoteTemplate, saved: UserTemplateInfo[]): TemplateChoice {
  const custom = saved.find((info) => info.overrides === template.id);
  return custom ? { kind: "saved", info: custom, base: template } : { kind: "builtin", template };
}

/** A setting's template (a built-in id or a saved template's path) as a choice. */
function choiceById(id: string, saved: UserTemplateInfo[]): TemplateChoice | null {
  const template = allTemplates().find((entry) => entry.id === id);
  if (template) return choiceFor(template, saved);
  const info = saved.find((entry) => entry.path === id);
  return info ? { kind: "saved", info } : null;
}

/** A choice's name, description and icon, whichever kind it is ("Blank page" when it makes a page). */
function describe(choice: TemplateChoice, mode: "note" | "page" = "note"): { name: string; description: string; icon: string; custom: boolean } {
  if (choice.kind === "builtin") {
    return { name: templateName(choice.template, mode), description: choice.template.description, icon: choice.template.icon, custom: false };
  }
  if (choice.base) {
    return { name: choice.base.name, description: choice.base.description, icon: choice.base.icon, custom: true };
  }
  return {
    name: choice.info.name,
    description: `Your template · ${choice.info.pages} page${choice.info.pages === 1 ? "" : "s"}`,
    icon: "lucide:bookmark",
    custom: false,
  };
}

/** The template "New note" uses without asking, from Settings. */
export async function defaultNoteChoice(): Promise<TemplateChoice> {
  const saved = (await rpc.listTemplates({})).templates;
  return choiceById(settings().defaultTemplate, saved) ?? { kind: "builtin", template: BLANK };
}

/** The pages a choice makes, ready to go into a note. */
export async function pagesFor(choice: TemplateChoice, into: NoterDoc | null): Promise<{ title: string; pages: DocPage[] } | null> {
  const now = new Date();
  if (choice.kind === "builtin") return choice.template.build({ now, into });
  const result = await rpc.readTemplate({ path: choice.info.path });
  if (!result.doc) {
    toast(result.message || "That template could not be read", "error");
    return null;
  }
  return { title: result.doc.title, pages: pagesFromSavedTemplate(result.doc, now) };
}

/** A whole note from a choice. */
export async function docFor(choice: TemplateChoice): Promise<NoterDoc | null> {
  if (choice.kind === "builtin") return docFromTemplate(choice.template, { now: new Date() });
  const made = await pagesFor(choice, null);
  if (!made) return null;
  const doc = emptyDoc(made.title);
  doc.pages = made.pages;
  return doc;
}

/* ------------------------------------------------------------------ *
 * Preview
 * ------------------------------------------------------------------ */

function previewOf(pages: DocPage[]): HTMLElement {
  const box = h("div.tg__preview-body", {});
  for (const page of pages.slice(0, 14)) {
    const head = h(
      "div.tg__pv-page",
      { style: { "--level": String(page.level) } },
      h("span.tg__pv-icon", { html: iconSvg(page.folderKind ? "lucide:folder" : "lucide:file-text", 13), "aria-hidden": "true" }),
      h("span.tg__pv-title", { text: page.title }),
      page.folderKind ? h("span.chip", { text: page.folderKind }) : null,
    );
    box.appendChild(head);
    if (page.properties.length) {
      box.appendChild(
        h(
          "div.tg__pv-props",
          { style: { "--level": String(page.level) } },
          ...page.properties.slice(0, 6).map((property) => h("span.chip.chip--quiet", { text: property.key })),
        ),
      );
    }
    const headings = page.blocks.filter((block) => block.kind === "heading").slice(0, 8);
    if (headings.length) {
      box.appendChild(
        h(
          "ul.tg__pv-headings",
          { style: { "--level": String(page.level) } },
          ...headings.map((block) => h("li", { text: block.kind === "heading" ? plainText(block.html) : "" })),
        ),
      );
    }
  }
  if (pages.length > 14) box.appendChild(h("div.tg__pv-more", { text: `and ${pages.length - 14} more pages` }));
  return box;
}

/* ------------------------------------------------------------------ *
 * The dialog
 * ------------------------------------------------------------------ */

export interface GalleryOptions {
  mode: "note" | "page";
  /** Dialog title. */
  title: string;
  /** For pages: the name field's starting value. */
  defaultName?: string;
  /** Pre-selects a template by id (default: Blank). */
  selectedId?: string;
  /** Called with the choice and, for pages, the name typed. */
  onChoose: (choice: TemplateChoice, name: string, makeDefault: boolean) => void;
}

/** A template saved on disk, as a ref (its file); null for a built-in. */
export function templateRef(choice: TemplateChoice): ItemRef | null {
  return choice.kind === "saved" ? { kind: "note", note: { path: choice.info.path, noteId: "" } } : null;
}

/** Runs `before` ahead of every entry (and every entry of its submenus): the gallery closes before a shared action runs. */
function closingFirst(entries: MenuEntry[], before: () => void): MenuEntry[] {
  return entries.map((entry) => ({
    ...entry,
    ...(entry.run
      ? {
          run: () => {
            before();
            entry.run!();
          },
        }
      : {}),
    ...(entry.submenu ? { submenu: () => closingFirst(entry.submenu!(), before) } : {}),
  }));
}

/**
 * A card's right-click menu: Create from it first (in Open's place),
 * the shared actions of a saved template's file, then "Use for every
 * new …", then Remove for a template of yours.
 */
export function cardMenu(
  choice: TemplateChoice,
  mode: GalleryOptions["mode"],
  run: { create: () => void; makeDefault: () => void; remove: () => void; close: () => void },
): MenuEntry[] {
  const ref = templateRef(choice);
  const yours = choice.kind === "saved" && !choice.base;
  const entries = platformMenu(ref ? [ref] : [], "templates", {
    verbs: { open: { label: mode === "note" ? "Create a note from it" : "Create a page from it", icon: iconSvg("lucide:plus", 14), shortcut: "Enter", run: run.create } },
    own: [{ label: mode === "note" ? "Use for every new note" : "Use for every new page", icon: iconSvg("lucide:star", 14), run: run.makeDefault }],
    danger: yours ? [{ label: "Remove this template", icon: iconSvg("lucide:trash-2", 14), className: "danger", run: run.remove }] : [],
    // A file the gallery reads: moving or trashing it is Remove's job.
    exclude: ["core.move-files"],
  });
  // The shared actions leave the gallery (they open, export, graph); its own entries act inside it.
  const own = new Set([run.create, run.makeDefault, run.remove]);
  return entries.map((entry) => (entry.run && own.has(entry.run) ? entry : closingFirst([entry], run.close)[0]!));
}

export function templateGallery(options: GalleryOptions): void {
  let saved: UserTemplateInfo[] = [];
  let query = "";
  let category: string = "All";
  const preferred = options.selectedId ?? (options.mode === "page" ? settings().defaultPageTemplate : settings().defaultTemplate);
  let selected: TemplateChoice = { kind: "builtin", template: allTemplates().find((entry) => entry.id === preferred) ?? BLANK };

  modal(
    options.title,
    (close) => {
      const search = h("input.tg__search", {
        type: "search",
        placeholder: "Search templates — ADR, HLD, test case, meeting…",
        "aria-label": "Search templates",
      }) as HTMLInputElement;
      const name = h("input.tg__name", {
        type: "text",
        value: options.defaultName ?? "",
        placeholder: "Page name (the template's own when empty)",
        "aria-label": "Page name",
      }) as HTMLInputElement;
      const makeDefault = h("input", { type: "checkbox", id: "tg-default" }) as HTMLInputElement;
      const categories = h("nav.tg__cats", { role: "tablist", "aria-label": "Categories" });
      const grid = h("div.tg__grid", { role: "listbox", "aria-label": "Templates", tabindex: "0" });
      const preview = h("aside.tg__preview", { "aria-live": "polite" });
      const create = h("button.btn.btn--primary", { text: options.mode === "note" ? "Create note" : "Create page" });

      const choices = (): TemplateChoice[] => {
        const words = query.toLowerCase().split(/\s+/).filter(Boolean);
        const matches = (text: string) => words.every((word) => text.includes(word));
        const fromBuiltins = builtins()
          .filter((template) => category === "All" || template.category === category)
          .filter((template) =>
            matches(`${template.name} ${template.description} ${template.category} ${(template.keywords ?? []).join(" ")}`.toLowerCase()),
          )
          .map((template) => choiceFor(template, saved));
        const fromSaved =
          category === "All" || category === "Yours"
            ? saved
                .filter((info) => !info.overrides && matches(info.name.toLowerCase()))
                .map((info): TemplateChoice => ({ kind: "saved", info }))
            : [];
        const found = [...fromBuiltins, ...fromSaved];
        if (!words.length) return found;
        // Typing a name finds that template first: a name that starts with
        // the words, then one that has them, then the rest (description,
        // category, keywords), each in the gallery's order.
        const phrase = words.join(" ");
        const rank = (choice: TemplateChoice) => {
          const name = (choice.kind === "builtin" ? choice.template.name : choice.info.name).toLowerCase();
          return name.startsWith(phrase) ? 0 : matches(name) ? 1 : 2;
        };
        return found.map((choice, at) => ({ choice, at, rank: rank(choice) })).sort((a, b) => a.rank - b.rank || a.at - b.at).map((entry) => entry.choice);
      };

      // A customised built-in keeps the built-in's key, so it stays selected.
      const keyOf = (choice: TemplateChoice) =>
        choice.kind === "builtin" ? choice.template.id : choice.base?.id ?? choice.info.path;

      let previews = 0;
      const paintPreview = async () => {
        const asked = (previews += 1);
        clear(preview);
        const about = describe(selected, options.mode);
        preview.append(
          h("div.tg__preview-head", {}, about.name, about.custom ? h("span.chip", { text: "customised" }) : null),
          h("div.tg__preview-desc", { text: about.description }),
        );
        const made = await pagesFor(selected, state.doc);
        // A template of one's own is read from disk: another may have been picked meanwhile.
        if (made && asked === previews) preview.appendChild(previewOf(made.pages));
      };

      const paintGrid = () => {
        clear(grid);
        const list = choices();
        if (!list.some((choice) => keyOf(choice) === keyOf(selected)) && list[0]) selected = list[0];
        for (const choice of list) {
          const on = keyOf(choice) === keyOf(selected);
          const card = h(
            "div.tg__card",
            {
              role: "option",
              id: `tg-${keyOf(choice).replace(/[^\w-]/g, "_")}`,
              "aria-selected": on ? "true" : "false",
              class: on ? "is-on" : "",
              onClick: () => {
                selected = choice;
                paintGrid();
                void paintPreview();
              },
              onDblclick: () => finish(),
              onContextmenu: (event: MouseEvent) => {
                event.preventDefault();
                selected = choice;
                paintGrid();
                void paintPreview();
                menuAt(
                  event.clientX,
                  event.clientY,
                  cardMenu(choice, options.mode, {
                    create: () => finish(),
                    makeDefault: () => {
                      makeDefault.checked = true;
                      finish();
                    },
                    remove: () => void removeSaved(choice),
                    close,
                  }),
                );
              },
            },
            h("span.tg__card-icon", { html: iconSvg(describe(choice, options.mode).icon, 20), "aria-hidden": "true" }),
            h(
              "span.tg__card-text",
              {},
              h("span.tg__card-name", {}, describe(choice, options.mode).name, describe(choice, options.mode).custom ? h("span.tg__custom", { text: "customised", title: "Changed in Settings › Templates" }) : null),
              h("span.tg__card-desc", { text: choice.kind === "saved" && !choice.base ? "Saved by you" : describe(choice, options.mode).description }),
            ),
            choice.kind === "saved" && !choice.base
              ? h("button.tg__card-del", {
                  title: "Remove this template",
                  "aria-label": `Remove the template ${choice.info.name}`,
                  html: iconSvg("lucide:trash-2", 13),
                  onClick: (event: MouseEvent) => {
                    event.stopPropagation();
                    void removeSaved(choice);
                  },
                })
              : null,
          );
          grid.appendChild(card);
          if (on) grid.setAttribute("aria-activedescendant", card.id);
        }
        if (!list.length) grid.appendChild(h("div.tg__empty", { text: "No template matches. Try fewer words." }));
        grid.querySelector(".is-on")?.scrollIntoView({ block: "nearest" });
      };

      const removeSaved = async (choice: TemplateChoice) => {
        if (choice.kind !== "saved") return;
        const result = await rpc.deleteTemplate({ path: choice.info.path });
        toast(result.message, result.ok ? "ok" : "error");
        saved = saved.filter((info) => info.path !== choice.info.path);
        paintGrid();
      };

      const paintCategories = () => {
        clear(categories);
        for (const entry of ["All", ...TEMPLATE_CATEGORIES, ...(saved.some((info) => !info.overrides) ? ["Yours"] : [])]) {
          categories.appendChild(
            h("button.tg__cat", {
              text: entry,
              role: "tab",
              "aria-selected": entry === category ? "true" : "false",
              class: entry === category ? "is-on" : "",
              onClick: () => {
                category = entry;
                paintCategories();
                paintGrid();
                void paintPreview();
              },
            }),
          );
        }
      };

      /** Arrow keys walk the cards in reading order; Enter creates. */
      const step = (delta: number) => {
        const list = choices();
        const at = list.findIndex((choice) => keyOf(choice) === keyOf(selected));
        const next = list[Math.max(0, Math.min(list.length - 1, at + delta))];
        if (!next) return;
        selected = next;
        paintGrid();
        void paintPreview();
      };
      const columns = () => {
        const first = grid.querySelector<HTMLElement>(".tg__card");
        return first ? Math.max(1, Math.round(grid.clientWidth / first.offsetWidth)) : 1;
      };
      const onKey = (event: KeyboardEvent) => {
        if (event.key === "ArrowDown") step(columns());
        else if (event.key === "ArrowUp") step(-columns());
        else if (event.key === "ArrowRight" && event.target !== search && event.target !== name) step(1);
        else if (event.key === "ArrowLeft" && event.target !== search && event.target !== name) step(-1);
        else if (event.key === "Enter") finish();
        else return;
        event.preventDefault();
      };
      search.addEventListener("keydown", onKey);
      name.addEventListener("keydown", onKey);
      grid.addEventListener("keydown", onKey);
      search.addEventListener("input", () => {
        query = search.value;
        // What is typed picks the best match, as each key narrows it: a card
        // picked at "decision" (Decision log) does not stay picked once
        // "decision record" names another (Architecture decision record).
        if (query.trim()) selected = choices()[0] ?? selected;
        paintGrid();
        void paintPreview();
      });

      const finish = () => {
        close();
        options.onChoose(selected, name.value.trim(), makeDefault.checked);
      };
      create.addEventListener("click", finish);

      paintCategories();
      paintGrid();
      void paintPreview();
      void rpc.listTemplates({}).then((result) => {
        saved = result.templates;
        // The setting may name a customised built-in or a saved template.
        const wanted = choiceById(preferred, saved);
        if (wanted && keyOf(wanted) === keyOf(selected)) selected = wanted;
        else if (wanted && selected.kind === "builtin" && selected.template.id === "blank" && preferred !== "blank") selected = wanted;
        paintCategories();
        paintGrid();
        void paintPreview();
      });

      // A page is named first: Enter in the name field makes a blank page at once.
      setTimeout(() => (options.mode === "page" ? name : search).focus(), 30);

      return [
        h(
          "div.modal__body.tg",
          {},
          options.mode === "page" ? h("div.field.tg__name-field", {}, h("label", { text: "Name" }), name) : null,
          search,
          categories,
          h("div.tg__main", {}, grid, preview),
        ),
        h(
          "div.modal__foot",
          {},
          options.mode === "note"
            ? h("label.tg__default", {}, makeDefault, h("span", { text: "Use for every new note" }))
            : h("span.tg__tip", { text: "Enter creates · arrows choose · Esc cancels" }),
          h("span.spacer"),
          h("button.btn.btn--quiet", { text: "Cancel", onClick: () => close() }),
          create,
        ),
      ];
    },
    undefined,
    { className: "modal--gallery" },
  );
}

/* ------------------------------------------------------------------ *
 * Apply template… (to pages that exist)
 * ------------------------------------------------------------------ */

/** Every template the gallery would offer, in its order: the built-ins (customised copies in their place), then yours. */
async function everyChoice(): Promise<TemplateChoice[]> {
  const saved = (await rpc.listTemplates({}).catch(() => ({ templates: [] as UserTemplateInfo[] }))).templates;
  return [
    ...builtins().filter((template) => template.id !== "blank").map((template) => choiceFor(template, saved)),
    ...saved.filter((info) => !info.overrides).map((info): TemplateChoice => ({ kind: "saved", info })),
  ];
}

/**
 * Applies a template to pages of the note in front (`shared/applytemplate.ts`):
 * its blocks at the start or the end, its properties merged in, all of
 * it one undo step. Asks which template, then where.
 */
export async function applyTemplateTo(pageIds: readonly string[]): Promise<void> {
  const targets = pageIds.filter((id) => state.doc.pages.some((page) => page.id === id));
  if (!targets.length) return;
  const choices = await everyChoice();
  const picked = await quickPick(
    targets.length === 1 ? "Apply a template to the page" : `Apply a template to ${targets.length} pages`,
    choices.map((choice, at) => {
      const about = describe(choice, "page");
      return { value: String(at), label: about.name, hint: about.description, icon: about.icon };
    }),
    { placeholder: "Apply which template…" },
  );
  if (picked === null) return;
  const choice = choices[Number(picked)]!;
  const place = await quickPick(
    "Where its content goes",
    [
      { value: "end", label: "At the end", hint: "After what the page has", icon: "lucide:arrow-down" },
      { value: "start", label: "At the start", hint: "Before what the page has", icon: "lucide:arrow-up" },
    ],
    { placeholder: "Where…" },
  );
  if (place === null) return;
  const made = await pagesFor(choice, state.doc);
  const content = made ? templateContent(made.pages) : null;
  if (!content) return;
  const name = describe(choice, "page").name;
  let total: ApplyResult = { blocks: 0, properties: 0 };
  // One edit: one undo step for every page.
  edit((doc) => {
    for (const id of targets) {
      const page = doc.pages.find((entry) => entry.id === id);
      if (!page) continue;
      const result = applyTemplate(page, content, place as TemplatePlace);
      total = { blocks: total.blocks + result.blocks, properties: total.properties + result.properties };
    }
  }, "doc");
  const what = [total.blocks ? `${total.blocks} block${total.blocks === 1 ? "" : "s"}` : "", total.properties ? `${total.properties} propert${total.properties === 1 ? "y" : "ies"}` : ""].filter(Boolean).join(" and ");
  toast(`Applied “${name}” to ${targets.length === 1 ? "the page" : `${targets.length} pages`}${what ? `: ${what}` : ""}. Ctrl Z undoes it.`, "ok");
}

let templateActionsInstalled = false;

/** Once, from `installPlatform`: "Apply template…" on pages of the note in front, one or many. */
export function installTemplateActions(): void {
  if (templateActionsInstalled) return;
  templateActionsInstalled = true;
  registerAction({
    id: "page.apply-template",
    group: "create",
    icon: "lucide:stamp",
    title: "Apply template…",
    hint: (ctx) => (ctx.selection.length > 1 ? "Its content and properties, into each page" : "Its content and properties, into this page"),
    keywords: "template apply insert merge properties layout restyle",
    appliesTo: (ctx) => ctx.selection.length > 0 && ctx.selection.every((ref) => ref.kind === "page" && sameNote(ref.note, activeNoteKey())),
    run: (ctx) => applyTemplateTo(ctx.selection.flatMap((ref) => (ref.kind === "page" ? [ref.pageId] : []))),
  });
}
