import {
  BASE_OP_LABEL,
  BASE_VIEWS,
  BASE_VIEW_LABEL,
  BUILTIN_FIELDS,
  OPS_FOR_TYPE,
  VALUELESS_OPS,
  fieldLabel,
  fieldType,
  isBuiltin,
  runBase,
  scopeRoot,
  type BaseColumn,
  type BaseResult,
  type BaseRow,
} from "../shared/bases";
import { baseBlock, findBlock, pageById } from "../shared/document";
import { iconSvg } from "../shared/icons";
import { coerce, propertyKeys, propertyOf } from "../shared/properties";
import type { BaseBlock, BaseFilter, BaseOp, BaseSort, DocPage, PropertyType } from "../shared/types";
import { h, menu, modal, select, type MenuEntry } from "./dom";
import { pickTarget } from "./embedview";
import { baseBoardView, prepareBaseBoard } from "./kanban";
import { goTo } from "./navigate";
import { wirePick } from "./itemactions";
import { activeNoteKey } from "./platform";
import { begin, commit, currentPage, edit, state } from "./state";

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
 */

/** The block as it is in the document now (undo swaps the objects under a view). */
function live(id: string): BaseBlock | null {
  const site = findBlock(state.doc, id);
  return site && site.block.kind === "base" ? site.block : null;
}

function change(id: string, mutate: (block: BaseBlock) => void): void {
  edit(() => {
    const block = live(id);
    if (block) mutate(block);
  }, "doc");
}

/** Every field one could filter, sort, group or show by: the built-ins and every property in the note. */
function allFields(): { key: string; type: PropertyType }[] {
  return [
    ...BUILTIN_FIELDS.map((key) => ({ key: key as string, type: fieldType([], key) })),
    ...propertyKeys(state.doc.pages),
  ];
}

const icon = (name: string, size = 13) => h("span.base__ico", { html: iconSvg(name, size), "aria-hidden": "true" });

/* ------------------------------------------------------------------ *
 * The view
 * ------------------------------------------------------------------ */

export function baseBlockView(block: BaseBlock): HTMLElement {
  const host = currentPage();
  const results = h("div.base__results");
  const count = h("span.base__count", { "aria-live": "polite" });

  const draw = () => {
    const result = runBase(state.doc, block, { hostPageId: host.id });
    count.textContent = `${result.matched} of ${result.inScope} page${result.inScope === 1 ? "" : "s"}`;
    results.replaceChildren(drawResult(block, result, host));
  };

  /* ---- title ---- */
  const title = h("input.base__name", {
    value: block.title,
    placeholder: "Untitled base",
    "aria-label": "Base name",
  }) as HTMLInputElement;
  title.addEventListener("change", () => change(block.id, (entry) => (entry.title = title.value)));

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
      else if (block.search) change(block.id, (entry) => (entry.search = ""));
    },
  });
  // One undo step per spell of typing, taken at the first keystroke so
  // a visit to the box that changes nothing leaves no step behind.
  let typing = false;
  search.addEventListener("input", () => {
    if (!typing) begin();
    typing = true;
    block.search = search.value;
    state.dirty = true;
    draw();
  });
  search.addEventListener("blur", () => {
    if (typing) commit("chrome");
    typing = false;
  });
  search.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      if (!search.value) return search.blur();
      if (!typing) begin();
      typing = true;
      search.value = "";
      block.search = "";
      draw();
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
          change(block.id, (entry) => {
            entry.view = view;
            if (view === "board") prepareBaseBoard(entry, host.id);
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

  const root = scopeRoot(state.doc, block, host.id);
  const scopeLabel =
    block.source.scope === "note"
      ? "Whole note"
      : !root
        ? "Under a missing page"
        : root.id === host.id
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
    tool(scopeLabel, "lucide:list-tree", false, (anchor) => scopeMenu(anchor, block), "Which pages the base looks at"),
    tool(filterCount ? `Filter · ${filterCount}` : "Filter", "lucide:filter", !!filterCount, () => editFilters(block), "Only show pages whose properties match"),
    tool(block.sort.length ? `Sort · ${block.sort.length}` : "Sort", "lucide:arrow-up-down", !!block.sort.length, () => editSort(block), "Order the pages"),
    tool(block.groupBy ? `Group: ${fieldLabel(block.groupBy)}` : "Group", "lucide:layout-grid", !!block.groupBy, (anchor) => groupMenu(anchor, block), "Group the pages by a property"),
    tool("Columns", "lucide:columns-3", !!block.columns.length, () => editColumns(block, host), "Which properties to show, in what order"),
  );

  draw();
  return h("div.base", { class: `base--${block.view}` }, toolbar, h("div.base__status", {}, count), results);
}

/* ------------------------------------------------------------------ *
 * Results
 * ------------------------------------------------------------------ */

function drawResult(block: BaseBlock, result: BaseResult, host: DocPage): HTMLElement {
  // A board shows its columns even with no pages yet, so the first card can be added on it.
  if (block.view === "board" && block.groupBy) return baseBoardView(block, result, host.id);
  if (!result.inScope) {
    const under = block.source.scope === "subtree";
    return h(
      "div.base__empty",
      {},
      h("p", {
        text: under
          ? "There are no pages under this one yet. Add sub-pages with properties, or look at the whole note."
          : "This note has no pages to show.",
      }),
      under
        ? h("button.btn.btn--tiny", {
            text: "Look at the whole note",
            onClick: () => change(block.id, (entry) => (entry.source = { scope: "note", pageId: null })),
          })
        : null,
    );
  }
  if (!result.matched) {
    return h("div.base__empty", {}, h("p", { text: "No pages match the filters and search." }));
  }
  switch (block.view) {
    case "cards":
      return h("div.base__groups", {}, ...result.groups.map((group) => withGroupHead(block, group, cards(result.columns, group.rows))));
    case "board":
      return board(block);
    default:
      return table(block, result);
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
      h("span.base__groupn", { text: String(group.rows.length) }),
    ),
    body,
  );
}

function table(block: BaseBlock, result: BaseResult): HTMLElement {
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
              change(block.id, (entry) => {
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
    const rows = group.rows.map((row) => tableRow(result.columns, row));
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
            h("span.base__groupn", { text: String(group.rows.length) }),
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
function pageButton(tag: string, pageId: string, title: string): HTMLElement {
  const button = h(tag, { text: title, title: "Open this page (Ctrl click to select it)" });
  wirePick(button, { kind: "page", note: activeNoteKey(), pageId }, "base", () => goTo(pageId));
  return button;
}

function tableRow(columns: BaseColumn[], row: BaseRow): HTMLElement {
  return h(
    "tr",
    {},
    ...columns.map((column, index) => {
      if (column.key === "title") {
        return h(
          "td.base__titlecell",
          {},
          pageButton("button.base__open", row.pageId, row.title),
        );
      }
      const cell = h("td", { text: row.cells[index] ?? "" });
      if (!isBuiltin(column.key)) {
        cell.classList.add("base__editable");
        cell.title = "Double-click to edit";
        if (column.type === "checkbox") {
          cell.addEventListener("dblclick", () => setProperty(row.pageId, column, propertyOf(row.page, column.key)?.value !== true));
        } else {
          cell.addEventListener("dblclick", () => editCell(cell, row, column));
        }
      }
      return cell;
    }),
  );
}

/** Writes one property of one page, creating it with the column's type if the page has none. */
function setProperty(pageId: string, column: BaseColumn, raw: unknown): void {
  edit((doc) => {
    const page = pageById(doc, pageId);
    if (!page) return;
    const property = propertyOf(page, column.key);
    if (property) property.value = coerce(raw, property.type);
    else page.properties.push({ key: column.key, type: column.type, value: coerce(raw, column.type) });
  }, "doc");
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
  let done = false;
  const finish = (save: boolean) => {
    if (done) return;
    done = true;
    if (save) setProperty(row.pageId, column, input.value);
    else cell.replaceChildren(document.createTextNode(row.cells[columnIndexOf(cell)] ?? ""));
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

function cards(columns: BaseColumn[], rows: BaseRow[]): HTMLElement {
  const fields = columns.filter((column) => column.key !== "title");
  return h(
    "ul.base__cards",
    {},
    ...rows.map((row) =>
      h(
        "li.base__card",
        {},
        pageButton("button.base__open.base__cardtitle", row.pageId, row.title),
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
 * off): offers some. With one, `drawResult` hands the base to the kanban
 * board (mainview/kanban.ts) before it gets here.
 */
function board(block: BaseBlock): HTMLElement {
  return h(
    "div.base__empty",
    {},
    h("p", { text: "A board has a column per value of a property. Pick one to group by." }),
    h(
      "div.base__fix",
      {},
      ...groupChoices(block).slice(0, 8).map((choice) =>
        h("button.btn.btn--tiny", { text: fieldLabel(choice.key), onClick: () => change(block.id, (entry) => (entry.groupBy = choice.key)) }),
      ),
    ),
  );
}

/* ------------------------------------------------------------------ *
 * Toolbar popups
 * ------------------------------------------------------------------ */

function scopeMenu(anchor: HTMLElement, block: BaseBlock): void {
  menu(anchor, [
    {
      label: "Pages under this page",
      className: block.source.scope === "subtree" && !block.source.pageId ? "on" : "",
      run: () => change(block.id, (entry) => (entry.source = { scope: "subtree", pageId: null })),
    },
    {
      label: "Pages under another page…",
      className: block.source.scope === "subtree" && block.source.pageId ? "on" : "",
      run: () =>
        pickTarget("Look at the pages under…", { blocks: false }, (pageId) =>
          change(block.id, (entry) => (entry.source = { scope: "subtree", pageId })),
        ),
    },
    {
      label: "Every page of the note",
      className: block.source.scope === "note" ? "on" : "",
      run: () => change(block.id, (entry) => (entry.source = { scope: "note", pageId: null })),
    },
  ]);
}

function groupChoices(block: BaseBlock): { key: string; type: PropertyType }[] {
  void block;
  return allFields().filter((field) => field.key !== "title" && field.key !== "path");
}

function groupMenu(anchor: HTMLElement, block: BaseBlock): void {
  const entries: MenuEntry[] = [
    { label: "No grouping", className: block.groupBy ? "" : "on", run: () => change(block.id, (entry) => (entry.groupBy = null)) },
    { separator: true },
    ...groupChoices(block).map((field) => ({
      label: fieldLabel(field.key),
      className: block.groupBy?.toLowerCase() === field.key.toLowerCase() ? "on" : "",
      run: () => change(block.id, (entry) => (entry.groupBy = field.key)),
    })),
  ];
  menu(anchor, entries);
}

function fieldSelect(value: string, onChange: (key: string) => void, label: string): HTMLSelectElement {
  const fields = allFields();
  const options = fields.map((field) => ({ value: field.key, label: fieldLabel(field.key) }));
  if (value && !fields.some((field) => field.key.toLowerCase() === value.toLowerCase())) options.push({ value, label: value });
  if (!value) options.unshift({ value: "", label: "Pick a field…" });
  const el = select(options, value, onChange);
  el.setAttribute("aria-label", label);
  return el;
}

function typeOf(key: string): PropertyType {
  return allFields().find((field) => field.key.toLowerCase() === key.toLowerCase())?.type ?? "text";
}

/** The filter editor: a draft list applied as one undo step. */
function editFilters(block: BaseBlock): void {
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
          const type = typeOf(filter.key);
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
              filter.key,
              (key) => {
                filter.key = key;
                const ops = OPS_FOR_TYPE[typeOf(key)];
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
            change(block.id, (entry) => {
              entry.filters = draft.filter((filter) => filter.key);
              entry.match = match;
            });
          },
        }),
      ),
    ];
  });
}

function editSort(block: BaseBlock): void {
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
            fieldSelect(entry.key, (key) => (entry.key = key), "Field"),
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
            change(block.id, (entry) => (entry.sort = draft.filter((sort) => sort.key)));
          },
        }),
      ),
    ];
  });
}

function editColumns(block: BaseBlock, host: DocPage): void {
  const shown = runBase(state.doc, block, { hostPageId: host.id }).columns.map((column) => column.key);
  const draft = [...shown];
  modal("Columns", (close) => {
    const list = h("div.bcol");
    const render = () => {
      const others = allFields().filter((field) => !draft.some((key) => key.toLowerCase() === field.key.toLowerCase()));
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
            change(block.id, (entry) => (entry.columns = []));
          },
        }),
        h("button.btn", { text: "Cancel", onClick: close }),
        h("button.btn.btn--primary", {
          text: "Apply",
          onClick: () => {
            close();
            change(block.id, (entry) => (entry.columns = [...draft]));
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
