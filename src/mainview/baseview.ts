import { bindSpell } from "./spell";
import {
  BASE_OP_LABEL,
  BASE_VIEWS,
  BASE_VIEW_LABEL,
  BUILTIN_FIELDS,
  OPS_FOR_TYPE,
  VALUELESS_OPS,
  fieldLabel,
  fieldType,
  hiddenText,
  isBuiltin,
  runBase,
  scopePages,
  scopeRoot,
  usesWords,
  type BaseColumn,
  type BaseResult,
  type BaseRow,
} from "../shared/bases";
import { baseBlock, findBlock } from "../shared/document";
import { iconSvg } from "../shared/icons";
import { DEFAULT_BOARD_FIELD } from "../shared/kanban";
import { coerce, propertyKeys, propertyOf } from "../shared/properties";
import type { BaseBlock, BaseFilter, BaseOp, BaseSort, PropertyType } from "../shared/types";
import { h, menu, modal, select, type MenuEntry } from "./dom";
import { pickTarget } from "./embedview";
import { baseBoardView, prepareBaseBoard, type BaseHome } from "./kanban";
import { goTo } from "./navigate";
import { wirePick } from "./itemactions";
import { activeNoteKey } from "./platform";
import { currentPage, edit, state } from "./state";
import { canChange, changeRows, followVault, openRow } from "./vaultrows";

/**
 * The base block's editor: a toolbar over a live table (or cards, or a
 * board) of pages.
 *
 * The block stores the query; `runBase` (shared/bases.ts) works out the
 * rows on every paint, so the view never holds results of its own. The
 * toolbar's popups edit a draft and apply it as one undo step; the
 * search box is the one live control (one undo step per spell of
 * typing, like a text field). Clicking a row opens that page; a
 * property cell can be edited in place with a double-click.
 *
 * Where the query is kept is the view's `BaseHome`: the block in the
 * note, or, for View › Database (plugins/database), the plugin. A base
 * over the vault reads its rows through vaultrows.ts and is drawn again
 * as they change; a page of a note that is not open is shown as it is in
 * its file and is not edited here.
 */

/** The block as it is in the document now (undo swaps the objects under a view). */
function live(id: string): BaseBlock | null {
  const site = findBlock(state.doc, id);
  return site && site.block.kind === "base" ? site.block : null;
}

/** A base block of the note in front. */
function blockHome(id: string, hostId: string): BaseHome {
  return {
    hostId,
    change: (mutate) =>
      edit(() => {
        const block = live(id);
        if (block) mutate(block);
      }, "doc"),
    typing(field, block, draw) {
      const spell = bindSpell(field, (value) => void (block.search = value), { during: draw, after: ["chrome"] });
      return () => spell.write(() => void (block.search = ""), draw);
    },
  };
}

/** Every field one could filter, sort, group or show by: the built-ins and every property in the note (or the vault). */
function allFields(block: BaseBlock): { key: string; type: PropertyType }[] {
  const vault = block.source.scope === "vault";
  return [
    ...BUILTIN_FIELDS.filter((key) => vault || key !== "note-name").map((key) => ({ key: key as string, type: fieldType([], key) })),
    ...propertyKeys(vault ? scopePages(state.doc, block) : state.doc.pages),
  ];
}

/** Rows drawn at once of a base over the vault; "Show more" adds as many again. */
const VAULT_ROWS = 200;

const icon = (name: string, size = 13) => h("span.base__ico", { html: iconSvg(name, size), "aria-hidden": "true" });

/* ------------------------------------------------------------------ *
 * The view
 * ------------------------------------------------------------------ */

export function baseBlockView(block: BaseBlock): HTMLElement {
  return baseView(block, blockHome(block.id, currentPage().id));
}

/** A base's toolbar and results, the query kept in `home`. */
export function baseView(block: BaseBlock, home: BaseHome): HTMLElement {
  const vault = block.source.scope === "vault";
  let limit = VAULT_ROWS;
  let drawn = "";
  const results = h("div.base__results");
  const count = h("span.base__count", { "aria-live": "polite" });

  const draw = () => {
    const result = runBase(state.doc, block, { hostPageId: home.hostId, ...(vault ? { limit } : {}) });
    // The same rows are left as they are, so a click on one is not lost (a board also shows what is on the pages).
    const shows = JSON.stringify([result.columns, result.matched, result.inScope, result.groups.map((group) => [group.label, group.count, group.rows.map((row) => [row.id, row.title, row.cells, canChange(row)])])]);
    if (block.view !== "board" && shows === drawn) return;
    drawn = shows;
    count.textContent = `${result.matched} of ${result.inScope} page${result.inScope === 1 ? "" : "s"}`;
    results.replaceChildren(drawResult(block, result, home));
    if (result.hidden) {
      const more = h("button.btn.btn--tiny", {
        text: "Show more",
        onClick: () => {
          limit += VAULT_ROWS;
          draw();
        },
      });
      results.append(h("div.base__more", {}, h("span", { text: hiddenText(result) }), more));
    }
  };

  /* ---- title ---- */
  const title = h("input.base__name", {
    value: block.title,
    placeholder: "Untitled base",
    "aria-label": "Base name",
  }) as HTMLInputElement;
  title.addEventListener("change", () => home.change((entry) => (entry.title = title.value)));

  /* ---- search: an icon that opens a box, as Obsidian's Bases toolbar has it ---- */
  const search = h("input.base__search", {
    type: "search",
    value: block.search,
    placeholder: "Search these pages…",
    "aria-label": "Search the base",
  }) as HTMLInputElement;
  const searchWrap = h("div.base__searchwrap", { class: block.search ? "base__searchwrap--open" : "" }, search);
  const searchButton = h("button.btn.btn--tiny.base__iconbtn", {
    title: "Search (filters the rows as you type)",
    "aria-label": "Search",
    "aria-expanded": block.search ? "true" : "false",
    class: block.search ? "btn--on" : "",
    html: iconSvg("lucide:search", 13),
    onClick: () => {
      const open = !searchWrap.classList.contains("base__searchwrap--open");
      searchWrap.classList.toggle("base__searchwrap--open", open);
      searchButton.setAttribute("aria-expanded", String(open));
      if (open) search.focus();
      else if (block.search) home.change((entry) => (entry.search = ""));
    },
  });
  const clearSearch = home.typing(search, block, draw);
  search.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      if (!search.value) return search.blur();
      search.value = "";
      clearSearch();
      search.blur();
    }
  });

  /* ---- view switch ---- */
  const views = h(
    "div.base__seg",
    { role: "group", "aria-label": "Layout" },
    ...BASE_VIEWS.map((view) =>
      h("button.btn.btn--tiny", {
        text: BASE_VIEW_LABEL[view],
        class: block.view === view ? "btn--on" : "",
        "aria-pressed": String(block.view === view),
        onClick: () =>
          home.change((entry) => {
            entry.view = view;
            if (view === "board") prepareBaseBoard(entry, home.hostId);
          }),
      }),
    ),
  );

  const filterCount = block.filters.filter((filter) => filter.key).length;
  const tool = (label: string, iconName: string, on: boolean, run: (anchor: HTMLElement) => void, hint: string) => {
    const button: HTMLElement = h(
      "button.btn.btn--tiny.base__tool",
      { class: on ? "btn--on" : "", title: hint, onClick: () => run(button) },
      icon(iconName),
      label,
    );
    return button;
  };

  const root = scopeRoot(state.doc, block, home.hostId);
  const scopeLabel =
    vault
      ? "Every note"
      : block.source.scope === "note"
      ? "Whole note"
      : !root
        ? "Under a missing page"
        : root.id === home.hostId
          ? "Under this page"
          : `Under “${root.title || "Untitled page"}”`;

  const toolbar = h(
    "div.base__bar",
    { role: "toolbar", "aria-label": "Base" },
    icon("lucide:database", 14),
    title,
    h("span.base__spacer"),
    searchButton,
    searchWrap,
    views,
    // A base that is not on a page has no page to look under.
    home.hostId ? tool(scopeLabel, "lucide:list-tree", false, (anchor) => scopeMenu(anchor, block, home), "Which pages the base looks at") : null,
    tool(filterCount ? `Filter · ${filterCount}` : "Filter", "lucide:filter", !!filterCount, () => editFilters(block, home), "Only show pages whose properties match"),
    tool(block.sort.length ? `Sort · ${block.sort.length}` : "Sort", "lucide:arrow-up-down", !!block.sort.length, () => editSort(block, home), "Order the pages"),
    tool(block.groupBy ? `Group: ${fieldLabel(block.groupBy)}` : "Group", "lucide:layout-grid", !!block.groupBy, (anchor) => groupMenu(anchor, block, home), "Group the pages by a property"),
    tool("Columns", "lucide:columns-3", !!block.columns.length, () => editColumns(block, home), "Which properties to show, in what order"),
  );

  draw();
  const view = h("div.base", { class: `base--${block.view}` }, toolbar, h("div.base__status", {}, count), results);
  if (vault) followVault(view, usesWords(block), draw);
  return view;
}

/**
 * A base over the vault that is no block of a note, drawn in `el`
 * (`api.vault.showBase`). `change` is given the query after each change,
 * to be kept; `leave` is called before a page is gone to.
 */
export function showBase(el: HTMLElement, base: BaseBlock, options: { change(base: BaseBlock): void; leave?(): void }): void {
  let current: BaseBlock = { ...structuredClone(base), source: { scope: "vault", pageId: null } };
  const kept = () => options.change(structuredClone(current));
  const home: BaseHome = {
    hostId: null,
    change(mutate) {
      current = structuredClone(current);
      mutate(current);
      kept();
      draw();
    },
    typing(field, block, redraw) {
      const write = (value: string) => {
        block.search = value;
        redraw();
        kept();
      };
      field.addEventListener("input", () => write(field.value));
      return () => write("");
    },
    ...(options.leave ? { leave: options.leave } : {}),
  };
  const draw = () => el.replaceChildren(baseView(current, home));
  draw();
}

/* ------------------------------------------------------------------ *
 * Results
 * ------------------------------------------------------------------ */

function drawResult(block: BaseBlock, result: BaseResult, home: BaseHome): HTMLElement {
  // A board shows its columns even with no pages yet, so the first card can be added on it.
  if (block.view === "board" && block.groupBy && !isBuiltin(block.groupBy)) return baseBoardView(block, result, home);
  if (!result.inScope) {
    const under = block.source.scope === "subtree";
    return h(
      "div.base__empty",
      {},
      h("p", {
        text: under
          ? "There are no pages under this one yet. Add sub-pages with properties, or look at the whole note."
          : block.source.scope === "vault"
            ? "No pages yet. Notes saved in the vault show up here."
            : "This note has no pages to show.",
      }),
      under
        ? h("button.btn.btn--tiny", {
            text: "Look at the whole note",
            onClick: () => home.change((entry) => (entry.source = { scope: "note", pageId: null })),
          })
        : null,
    );
  }
  if (!result.matched) {
    return h("div.base__empty", {}, h("p", { text: "No pages match the filters and search." }));
  }
  switch (block.view) {
    case "cards":
      return h("div.base__groups", {}, ...result.groups.map((group) => withGroupHead(block, group, cards(result.columns, group.rows, home))));
    case "board":
      return board(block, home);
    default:
      return table(block, result, home);
  }
}

function withGroupHead(block: BaseBlock, group: BaseResult["groups"][number], body: HTMLElement): HTMLElement {
  if (!block.groupBy) return body;
  return h(
    "section.base__group",
    { "aria-label": `${fieldLabel(block.groupBy)}: ${group.label}` },
    h(
      "h4.base__grouphead",
      {},
      h("span.base__groupkey", { text: `${fieldLabel(block.groupBy)}: ` }),
      h("strong", { text: group.label }),
      h("span.base__groupn", { text: String(group.count) }),
    ),
    body,
  );
}

function table(block: BaseBlock, result: BaseResult, home: BaseHome): HTMLElement {
  const sortOf = (key: string) => block.sort.find((entry) => entry.key.toLowerCase() === key.toLowerCase());
  const header = h(
    "tr",
    {},
    ...result.columns.map((column) => {
      const sort = sortOf(column.key);
      const th = h(
        "th",
        {
          scope: "col",
          "aria-sort": sort ? (sort.dir === "asc" ? "ascending" : "descending") : "none",
        },
        h(
          "button.base__th",
          {
            title: "Sort by this column (again for descending, a third time to stop)",
            onClick: () =>
              home.change((entry) => {
                const now = entry.sort[0]?.key.toLowerCase() === column.key.toLowerCase() ? entry.sort[0]!.dir : null;
                entry.sort = now === "asc" ? [{ key: column.key, dir: "desc" }] : now === "desc" ? [] : [{ key: column.key, dir: "asc" }];
              }),
          },
          column.label,
          sort ? h("span.base__arrow", { text: sort.dir === "asc" ? " ↑" : " ↓" }) : null,
        ),
      );
      return th;
    }),
  );
  const bodies = result.groups.map((group) => {
    const rows = group.rows.map((row) => tableRow(result.columns, row, home));
    const tbody = h("tbody", {}, ...rows);
    if (block.groupBy) {
      tbody.prepend(
        h(
          "tr.base__grouprow",
          {},
          h(
            "th",
            { colSpan: String(result.columns.length), scope: "rowgroup" },
            h("span.base__groupkey", { text: `${fieldLabel(block.groupBy)}: ` }),
            h("strong", { text: group.label }),
            h("span.base__groupn", { text: String(group.count) }),
          ),
        ),
      );
    }
    return tbody;
  });
  return h("div.base__scroll", {}, h("table.base__table", {}, h("thead", {}, header), ...bodies));
}

/**
 * A row's page: a click opens it; Ctrl or Shift click picks it into the
 * one Selection, and right-click offers the shared actions (Open to the
 * side, Show in graph, Export, Copy link…), as in the explorer.
 */
function pageButton(tag: string, row: BaseRow, home: BaseHome): HTMLElement {
  const button = h(tag, { text: row.title, title: "Open this page (Ctrl click to select it)" });
  const note = row.from?.note ?? activeNoteKey();
  wirePick(button, { kind: "page", note, pageId: row.pageId }, "base", () => {
    home.leave?.();
    if (row.from) void openRow(row);
    else goTo(row.pageId);
  });
  return button;
}

/** The note a row is from, where no column says it. */
function noteOf(row: BaseRow, columns: BaseColumn[]): HTMLElement | null {
  return row.from && !columns.some((column) => column.key === "note-name") ? h("span.base__note", { text: row.from.title }) : null;
}

function tableRow(columns: BaseColumn[], row: BaseRow, home: BaseHome): HTMLElement {
  return h(
    "tr",
    {},
    ...columns.map((column, index) => {
      if (column.key === "title") return h("td.base__titlecell", {}, pageButton("button.base__open", row, home), noteOf(row, columns));
      const cell = h("td", { text: row.cells[index] ?? "" });
      if (isBuiltin(column.key)) return cell;
      if (!canChange(row)) {
        cell.title = `\u201c${row.from!.title}\u201d is not open, so this is shown as it is in its file. Open the note to change it.`;
        return cell;
      }
      cell.classList.add("base__editable");
      cell.title = "Double-click to edit";
      if (column.type === "checkbox") {
        cell.addEventListener("dblclick", () => setProperty(row, column, propertyOf(row.page, column.key)?.value !== true));
      } else {
        cell.addEventListener("dblclick", () => editCell(cell, row, column));
      }
      return cell;
    }),
  );
}

/** Writes one property of one page, creating it with the column's type if the page has none. */
function setProperty(row: BaseRow, column: BaseColumn, raw: unknown): void {
  changeRows([row], (page) => {
    const property = propertyOf(page, column.key);
    if (property) property.value = coerce(raw, property.type);
    else page.properties.push({ key: column.key, type: column.type, value: coerce(raw, column.type) });
  });
}

function editCell(cell: HTMLElement, row: BaseRow, column: BaseColumn): void {
  const property = propertyOf(row.page, column.key);
  const type = property?.type ?? column.type;
  const input = h("input.base__cellinput", {
    type: type === "number" ? "number" : type === "date" ? "date" : "text",
    value: row.cells[columnIndexOf(cell)] ?? "",
    "aria-label": `${column.label} of ${row.title}`,
    placeholder: type === "list" ? "a, b, c" : "",
  }) as HTMLInputElement;
  if (type === "date" && property && typeof property.value === "string") input.value = property.value;
  const before = input.value;
  let done = false;
  const finish = (save: boolean) => {
    if (done) return;
    done = true;
    // Out of the cell first, as it was: a base over the vault is not drawn again under a field, nor when nothing changed.
    const value = input.value;
    cell.replaceChildren(document.createTextNode(row.cells[columnIndexOf(cell)] ?? ""));
    // Left as it was: reading it again could change it ("Smith, John" in a list) and would be an undo step.
    if (save && value !== before) setProperty(row, column, value);
  };
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") finish(true);
    else if (event.key === "Escape") {
      event.stopPropagation();
      finish(false);
    }
  });
  input.addEventListener("blur", () => finish(true));
  cell.replaceChildren(input);
  input.focus();
  input.select?.();
}

function columnIndexOf(cell: HTMLElement): number {
  return [...(cell.parentElement?.children ?? [])].indexOf(cell);
}

function cards(columns: BaseColumn[], rows: BaseRow[], home: BaseHome): HTMLElement {
  const fields = columns.filter((column) => column.key !== "title");
  return h(
    "ul.base__cards",
    {},
    ...rows.map((row) =>
      h(
        "li.base__card",
        {},
        pageButton("button.base__open.base__cardtitle", row, home),
        noteOf(row, columns),
        h(
          "dl.base__cardfields",
          {},
          ...fields.flatMap((column) => {
            const value = row.cells[columns.indexOf(column)] ?? "";
            return value ? [h("dt", { text: column.label }), h("dd", { text: value })] : [];
          }),
        ),
      ),
    ),
  );
}

/**
 * A board with no property to make columns of (its grouping was taken
 * off, or is a field every page has, like its level): offers some. With one, `drawResult` hands the base to the kanban
 * board (mainview/kanban.ts) before it gets here.
 */
function board(block: BaseBlock, home: BaseHome): HTMLElement {
  const properties = groupChoices(block);
  const boardChoices = properties.length ? properties : [{ key: DEFAULT_BOARD_FIELD }];
  return h(
    "div.base__empty",
    {},
    h("p", { text: "A board has a column per value of a property. Pick one to group by." }),
    h(
      "div.base__fix",
      {},
      ...boardChoices.slice(0, 8).map((choice) =>
        h("button.btn.btn--tiny", { text: fieldLabel(choice.key), onClick: () => home.change((entry) => (entry.groupBy = choice.key)) }),
      ),
    ),
  );
}

/* ------------------------------------------------------------------ *
 * Toolbar popups
 * ------------------------------------------------------------------ */

function scopeMenu(anchor: HTMLElement, block: BaseBlock, home: BaseHome): void {
  menu(anchor, [
    {
      label: "Pages under this page",
      className: block.source.scope === "subtree" && !block.source.pageId ? "on" : "",
      run: () => home.change((entry) => (entry.source = { scope: "subtree", pageId: null })),
    },
    {
      label: "Pages under another page…",
      className: block.source.scope === "subtree" && block.source.pageId ? "on" : "",
      run: () =>
        pickTarget("Look at the pages under…", { blocks: false }, (pageId) =>
          home.change((entry) => (entry.source = { scope: "subtree", pageId })),
        ),
    },
    {
      label: "Every page of the note",
      className: block.source.scope === "note" ? "on" : "",
      run: () => home.change((entry) => (entry.source = { scope: "note", pageId: null })),
    },
    {
      label: "Every page of the vault",
      className: block.source.scope === "vault" ? "on" : "",
      run: () => home.change((entry) => (entry.source = { scope: "vault", pageId: null })),
    },
  ]);
}

function groupChoices(block: BaseBlock): { key: string; type: PropertyType }[] {
  // A card dragged to another column takes its value: nothing can give a page another level or number of words.
  if (block.view === "board") return allFields(block).filter((field) => !isBuiltin(field.key));
  return allFields(block).filter((field) => field.key !== "title" && field.key !== "path");
}

function groupMenu(anchor: HTMLElement, block: BaseBlock, home: BaseHome): void {
  const entries: MenuEntry[] = [
    { label: "No grouping", className: block.groupBy ? "" : "on", run: () => home.change((entry) => (entry.groupBy = null)) },
    { separator: true },
    ...groupChoices(block).map((field) => ({
      label: fieldLabel(field.key),
      className: block.groupBy?.toLowerCase() === field.key.toLowerCase() ? "on" : "",
      run: () => home.change((entry) => (entry.groupBy = field.key)),
    })),
  ];
  menu(anchor, entries);
}

type Fields = ReturnType<typeof allFields>;

function fieldSelect(fields: Fields, value: string, onChange: (key: string) => void, label: string): HTMLSelectElement {
  const options = fields.map((field) => ({ value: field.key, label: fieldLabel(field.key) }));
  if (value && !fields.some((field) => field.key.toLowerCase() === value.toLowerCase())) options.push({ value, label: value });
  if (!value) options.unshift({ value: "", label: "Pick a field…" });
  const el = select(options, value, onChange);
  el.setAttribute("aria-label", label);
  return el;
}

function typeOf(fields: Fields, key: string): PropertyType {
  return fields.find((field) => field.key.toLowerCase() === key.toLowerCase())?.type ?? "text";
}

/** The filter editor: a draft list applied as one undo step. */
function editFilters(block: BaseBlock, home: BaseHome): void {
  const fields = allFields(block);
  const draft: BaseFilter[] = block.filters.map((filter) => ({ ...filter }));
  let match = block.match;
  modal("Filter the pages", (close) => {
    const list = h("div.bfil");
    const render = () => {
      list.replaceChildren(
        h(
          "div.bfil__match",
          {},
          h("span", { text: "Show pages that match" }),
          select(
            [
              { value: "all", label: "all of these" },
              { value: "any", label: "any of these" },
            ],
            match,
            (value) => (match = value as "all" | "any"),
          ),
        ),
        ...draft.map((filter, index) => {
          const type = typeOf(fields, filter.key);
          const ops = OPS_FOR_TYPE[type].includes(filter.op) ? OPS_FOR_TYPE[type] : [...OPS_FOR_TYPE[type], filter.op];
          const value = h("input.bfil__value", {
            value: filter.value,
            type: type === "date" ? "text" : type === "number" ? "number" : "text",
            placeholder: type === "date" ? "YYYY-MM-DD or today" : "value",
            "aria-label": "Value",
            disabled: VALUELESS_OPS.includes(filter.op),
          }) as HTMLInputElement;
          value.addEventListener("input", () => (filter.value = value.value));
          const op = select(
            ops.map((entry) => ({ value: entry, label: BASE_OP_LABEL[entry] })),
            filter.op,
            (next) => {
              filter.op = next as BaseOp;
              render();
            },
          );
          op.setAttribute("aria-label", "Condition");
          return h(
            "div.bfil__row",
            {},
            fieldSelect(
              fields,
              filter.key,
              (key) => {
                filter.key = key;
                const ops = OPS_FOR_TYPE[typeOf(fields, key)];
                if (!ops.includes(filter.op)) filter.op = ops[0]!;
                render();
              },
              "Field",
            ),
            op,
            value,
            h("button.btn.btn--tiny.btn--quiet", {
              text: "×",
              title: "Remove this filter",
              "aria-label": "Remove this filter",
              onClick: () => {
                draft.splice(index, 1);
                render();
              },
            }),
          );
        }),
        h("button.btn.btn--tiny", {
          text: "+ Add a filter",
          onClick: () => {
            draft.push({ key: "", op: "is", value: "" });
            render();
          },
        }),
      );
    };
    render();
    return [
      h("div.modal__body", {}, list),
      h(
        "div.modal__foot",
        {},
        h("button.btn", { text: "Clear all", onClick: () => { draft.length = 0; render(); } }),
        h("button.btn", { text: "Cancel", onClick: close }),
        h("button.btn.btn--primary", {
          text: "Apply",
          onClick: () => {
            close();
            home.change((entry) => {
              entry.filters = draft.filter((filter) => filter.key);
              entry.match = match;
            });
          },
        }),
      ),
    ];
  });
}

function editSort(block: BaseBlock, home: BaseHome): void {
  const fields = allFields(block);
  const draft: BaseSort[] = block.sort.map((entry) => ({ ...entry }));
  modal("Sort the pages", (close) => {
    const list = h("div.bfil");
    const render = () => {
      list.replaceChildren(
        ...draft.map((entry, index) =>
          h(
            "div.bfil__row",
            {},
            h("span.bfil__lead", { text: index ? "then by" : "Sort by" }),
            fieldSelect(fields, entry.key, (key) => (entry.key = key), "Field"),
            select(
              [
                { value: "asc", label: "Ascending" },
                { value: "desc", label: "Descending" },
              ],
              entry.dir,
              (dir) => (entry.dir = dir as "asc" | "desc"),
            ),
            h("button.btn.btn--tiny.btn--quiet", {
              text: "×",
              "aria-label": "Remove this sort",
              onClick: () => {
                draft.splice(index, 1);
                render();
              },
            }),
          ),
        ),
        h("p.bfil__hint", { text: "Empty values always go last. With no sort, pages keep their order in the note." }),
        h("button.btn.btn--tiny", {
          text: "+ Add a sort",
          onClick: () => {
            draft.push({ key: "", dir: "asc" });
            render();
          },
        }),
      );
    };
    render();
    return [
      h("div.modal__body", {}, list),
      h(
        "div.modal__foot",
        {},
        h("button.btn", { text: "Cancel", onClick: close }),
        h("button.btn.btn--primary", {
          text: "Apply",
          onClick: () => {
            close();
            home.change((entry) => (entry.sort = draft.filter((sort) => sort.key)));
          },
        }),
      ),
    ];
  });
}

function editColumns(block: BaseBlock, home: BaseHome): void {
  const fields = allFields(block);
  const shown = runBase(state.doc, block, { hostPageId: home.hostId, limit: 0 }).columns.map((column) => column.key);
  const draft = [...shown];
  modal("Columns", (close) => {
    const list = h("div.bcol");
    const render = () => {
      const others = fields.filter((field) => !draft.some((key) => key.toLowerCase() === field.key.toLowerCase()));
      list.replaceChildren(
        h("p.bfil__hint", { text: "Shown, in this order:" }),
        h(
          "ol.bcol__list",
          {},
          ...draft.map((key, index) =>
            h(
              "li.bcol__row",
              {},
              h("span.bcol__name", { text: fieldLabel(key) }),
              h("button.btn.btn--tiny.btn--quiet", {
                text: "↑",
                "aria-label": `Move ${fieldLabel(key)} up`,
                disabled: index === 0,
                onClick: () => {
                  draft.splice(index - 1, 0, draft.splice(index, 1)[0]!);
                  render();
                },
              }),
              h("button.btn.btn--tiny.btn--quiet", {
                text: "↓",
                "aria-label": `Move ${fieldLabel(key)} down`,
                disabled: index === draft.length - 1,
                onClick: () => {
                  draft.splice(index + 1, 0, draft.splice(index, 1)[0]!);
                  render();
                },
              }),
              h("button.btn.btn--tiny.btn--quiet", {
                text: "Hide",
                onClick: () => {
                  draft.splice(index, 1);
                  render();
                },
              }),
            ),
          ),
        ),
        ...(others.length ? [h("p.bfil__hint", { text: "Hidden:" })] : []),
        h(
          "div.bcol__others",
          {},
          ...others.map((field) =>
            h("button.btn.btn--tiny", {
              text: `+ ${fieldLabel(field.key)}`,
              onClick: () => {
                draft.push(field.key);
                render();
              },
            }),
          ),
        ),
      );
    };
    render();
    return [
      h("div.modal__body", {}, list),
      h(
        "div.modal__foot",
        {},
        h("button.btn", {
          text: "Show every property",
          title: "Forget this list: the title and every property in scope, as they come",
          onClick: () => {
            close();
            home.change((entry) => (entry.columns = []));
          },
        }),
        h("button.btn", { text: "Cancel", onClick: close }),
        h("button.btn.btn--primary", {
          text: "Apply",
          onClick: () => {
            close();
            home.change((entry) => (entry.columns = [...draft]));
          },
        }),
      ),
    ];
  });
}

/* ------------------------------------------------------------------ *
 * Inserting one
 * ------------------------------------------------------------------ */

/** Insert › Base: a table of the pages under this one, every property shown. */
export function insertBase(afterId: string | null): string {
  const page = currentPage();
  const block = baseBlock({ title: `${page.title || "Pages"} — index` });
  const at = afterId ? page.blocks.findIndex((entry) => entry.id === afterId) : -1;
  edit(() => {
    if (at === -1) page.blocks.push(block);
    else page.blocks.splice(at + 1, 0, block);
  }, "doc", "sidebar");
  state.blockId = block.id;
  return block.id;
}
