import { embeddedMarkup } from "../shared/blocks";
import { blockLabel as blockName, embedBlock, findBlock, pageById } from "../shared/document";
import { blockLabel, embedTitle, pageTrail, resolveEmbed } from "../shared/embeds";
import { clipOfBlocks } from "../shared/clip";
import { iconSvg } from "../shared/icons";
import { levelOf } from "../shared/pagetree";
import type { Block, DocPage, EmbedBlock } from "../shared/types";
import { h, modal, toast } from "./dom";
import { followHref, goTo } from "./navigate";
import { blocks as blockOps, clipboard, currentPage, edit, state } from "./state";

/**
 * The embed block's editor view, and the pickers that point an embed
 * at something.
 *
 * What an embed shows is drawn with the same markup the saved file
 * prints (`embeddedMarkup` in blocks.ts) inside a container that is not
 * editable. The alternative — the editor's own block views with editing
 * switched off — would mean every view knowing about a read-only mode,
 * and each one wires `contenteditable` fields whose blur writes back
 * into the model; one missed switch and typing into an embed would edit
 * the original from the wrong page. The printed markup is a pure string
 * from the model, sanitised, has nothing to wire, already draws every
 * kind (diagrams, plans and sequences as their SVG), and already handles
 * nested embeds and loops. So the embed is exactly what will print.
 * Editing happens at the source: the header, or a double-click, goes
 * there.
 */

/* ------------------------------------------------------------------ *
 * The view
 * ------------------------------------------------------------------ */

export function embedBlockView(block: EmbedBlock): HTMLElement {
  const host = currentPage();
  const found = resolveEmbed(state.doc, block, pageTrail(host));
  const title = embedTitle(state.doc, block);

  const pickAnother = h("button.btn.btn--tiny", {
    text: block.pageId ? "Pick another…" : "Pick a page or block…",
    onClick: () => repoint(block),
  });

  const head = h(
    "div.embed__head",
    {},
    found.status === "ok"
      ? h(
          "button.embed__link",
          {
            title: "Go to the original (double-click the content does the same)",
            onClick: () => goTo(found.page.id, found.block?.id ?? null),
          },
          h("span.embed__icon", { html: iconSvg("lucide:corner-down-right", 13), "aria-hidden": "true" }),
          h("span.embed__title", { text: title }),
        )
      : h(
          "span.embed__link.embed__link--off",
          {},
          h("span.embed__icon", { html: iconSvg("lucide:corner-down-right", 13), "aria-hidden": "true" }),
          h("span.embed__title", { text: title }),
        ),
    h("div.embed__actions", {}, pickAnother),
  );

  if (found.status !== "ok") {
    const message =
      found.status === "unset"
        ? "This embed does not show anything yet."
        : found.status === "loop"
          ? "This embed embeds itself — showing it would show it again, forever."
          : found.status === "too-deep"
            ? "Embedded too many levels deep to show here."
            : found.status === "missing-page"
              ? "The page this embed showed has been deleted."
              : "The block this embed showed has been deleted.";
    return h(
      "div.embed.embed--broken",
      { role: "group", "aria-label": `Embed: ${title}` },
      head,
      h(
        "div.embed__broken",
        {},
        h("p", { text: message }),
        h(
          "div.embed__fix",
          {},
          h("button.btn.btn--tiny.btn--primary", { text: block.pageId ? "Pick another…" : "Pick…", onClick: () => repoint(block) }),
          found.status === "missing-block"
            ? h("button.btn.btn--tiny", {
                text: "Embed the whole page instead",
                onClick: () =>
                  edit(() => {
                    block.blockId = null;
                  }, "doc"),
              })
            : null,
          h("button.btn.btn--tiny.btn--danger", { text: "Remove", onClick: () => blockOps.remove(block.id) }),
        ),
      ),
    );
  }

  const body = h("div.embed__body.rt", {
    html: embeddedMarkup(state.doc, found, host.orientation),
    title: `Embedded from “${found.page.title || "Untitled page"}” — double-click to edit it there`,
  });
  body.addEventListener("click", (event) => {
    const anchor = (event.target as HTMLElement).closest("a");
    if (!anchor) return;
    // Nothing in an embed may navigate the app's own window away.
    event.preventDefault();
    followHref(anchor.getAttribute("href"));
  });
  body.addEventListener("dblclick", () => goTo(found.page.id, found.block?.id ?? null));

  return h(
    "div.embed",
    { class: found.block ? "embed--block" : "embed--page", role: "group", "aria-label": `Embed: ${title}` },
    head,
    body,
  );
}

/* ------------------------------------------------------------------ *
 * Pickers
 * ------------------------------------------------------------------ */

interface PickOptions {
  /** Offer a second step: the whole page or one of its blocks. */
  blocks: boolean;
  /** A page not to offer (the one the embed would land on, for "embed elsewhere"). */
  exclude?: string | null;
  hint?: string;
}

/**
 * A modal that picks a page and, optionally, one block of it. Typing
 * filters; arrows move; Enter picks.
 */
export function pickTarget(
  title: string,
  options: PickOptions,
  onPick: (pageId: string, blockId: string | null) => void,
): void {
  modal(title, (close) => {
    const body = h("div.modal__body.epick");
    const foot = h("div.modal__foot");

    const choose = (pageId: string, blockId: string | null) => {
      close();
      onPick(pageId, blockId);
    };

    /** A keyboard-walkable list of buttons. */
    const listOf = (rows: HTMLElement[]) => {
      const list = h("div.epick__list", { role: "listbox" }, ...rows);
      list.addEventListener("keydown", (event) => {
        const items = [...list.querySelectorAll<HTMLElement>("button")];
        const at = items.indexOf(document.activeElement as HTMLElement);
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          const next = items[Math.max(0, Math.min(items.length - 1, at + (event.key === "ArrowDown" ? 1 : -1)))];
          next?.focus();
        }
      });
      return list;
    };

    const showPages = (query = "") => {
      body.replaceChildren();
      const input = h("input.epick__search", {
        type: "search",
        placeholder: "Find a page…",
        value: query,
        "aria-label": "Find a page",
      }) as HTMLInputElement;
      const listHost = h("div");
      const fill = () => {
        const words = input.value.toLowerCase().split(/\s+/).filter(Boolean);
        const shown = state.doc.pages.filter(
          (page) =>
            page.id !== options.exclude && words.every((word) => (page.title || "untitled page").toLowerCase().includes(word)),
        );
        const rows = shown.map((page) =>
          h(
            "button.epick__row",
            {
              role: "option",
              style: { paddingLeft: `${10 + (words.length ? 0 : levelOf(page) * 16)}px` },
              onClick: () => (options.blocks ? showBlocks(page, input.value) : choose(page.id, null)),
            },
            h("span.epick__icon", { html: iconSvg("lucide:file-text", 13), "aria-hidden": "true" }),
            h("span.epick__label", { text: page.title || "Untitled page" }),
            page.id === state.pageId ? h("span.epick__note", { text: "this page" }) : null,
          ),
        );
        listHost.replaceChildren(rows.length ? listOf(rows) : h("p.epick__none", { text: "No page has that in its title." }));
      };
      input.addEventListener("input", fill);
      input.addEventListener("keydown", (event) => {
        if (event.key === "ArrowDown") {
          event.preventDefault();
          listHost.querySelector<HTMLElement>("button")?.focus();
        } else if (event.key === "Enter") {
          event.preventDefault();
          listHost.querySelector<HTMLElement>("button")?.click();
        }
      });
      fill();
      if (options.hint) body.appendChild(h("p.epick__hint", { text: options.hint }));
      body.append(input, listHost);
      foot.replaceChildren(h("button.btn", { text: "Cancel", onClick: close }));
      requestAnimationFrame(() => input.focus());
    };

    const showBlocks = (page: DocPage, query: string) => {
      body.replaceChildren();
      const rows = [
        h(
          "button.epick__row.epick__row--whole",
          { role: "option", onClick: () => choose(page.id, null) },
          h("span.epick__icon", { html: iconSvg("lucide:file-text", 13), "aria-hidden": "true" }),
          h("span.epick__label", { text: `The whole page — ${page.title || "Untitled page"}` }),
        ),
        ...page.blocks.map((block: Block) =>
          h(
            "button.epick__row",
            {
              role: "option",
              class: block.kind === "heading" ? `epick__row--h${block.level}` : "",
              onClick: () => choose(page.id, block.id),
            },
            h("span.epick__kind", { text: blockName(block) }),
            h("span.epick__label", { text: blockLabel(block, 90) }),
          ),
        ),
      ];
      const list = listOf(rows);
      body.append(h("p.epick__hint", { text: `Embed all of “${page.title || "Untitled page"}”, or one block of it.` }), list);
      foot.replaceChildren(
        h("button.btn", { text: "← Back", onClick: () => showPages(query) }),
        h("button.btn", { text: "Cancel", onClick: close }),
      );
      requestAnimationFrame(() => list.querySelector<HTMLElement>("button")?.focus());
    };

    showPages();
    return [body, foot];
  });
}

/** Points an embed somewhere else. */
export function repoint(block: EmbedBlock): void {
  pickTarget("Embed a page or block", { blocks: true }, (pageId, blockId) =>
    edit(() => {
      block.pageId = pageId;
      block.blockId = blockId;
    }, "doc", "sidebar"),
  );
}

/** Insert › Embed a page or block…: picks first, then puts the embed below `afterId`. */
export function insertEmbed(afterId: string | null): void {
  pickTarget("Embed a page or block", { blocks: true }, (pageId, blockId) => {
    const page = currentPage();
    const block = embedBlock(pageId, blockId);
    const at = afterId ? page.blocks.findIndex((entry) => entry.id === afterId) : -1;
    edit(() => {
      if (at === -1) page.blocks.push(block);
      else page.blocks.splice(at + 1, 0, block);
    }, "doc", "sidebar");
    state.blockId = block.id;
  });
}

/** Block menu › Embed this block on another page…: adds an embed of it at the end of the page picked. */
export function embedElsewhere(blockId: string): void {
  const site = findBlock(state.doc, blockId);
  if (!site) return;
  pickTarget(
    "Embed this block on another page",
    { blocks: false, exclude: site.page.id, hint: "The embed is added at the end of the page you pick." },
    (pageId) => {
      const target = pageById(state.doc, pageId);
      if (!target) return;
      const block = embedBlock(site.page.id, blockId);
      edit(() => {
        target.blocks.push(block);
      }, "doc", "sidebar");
      toast(`Embedded on “${target.title || "Untitled page"}”`, "ok");
    },
  );
}

/**
 * Block menu › Copy link to block: holds an embed of the block on the
 * app's clipboard, so pasting it on any page (Ctrl+V, or Paste below)
 * makes an embed there. Pasting copies the block with a fresh id and
 * the same target (see `copyBlocks`).
 */
export function copyBlockLink(blockId: string): void {
  const site = findBlock(state.doc, blockId);
  if (!site) return;
  clipboard.hold(clipOfBlocks([embedBlock(site.page.id, blockId)]));
  toast("Link copied — paste it on any page to embed this block", "ok");
}

/** Page menu › Copy link to page, for the same reason. */
export function copyPageLink(pageId: string): void {
  clipboard.hold(clipOfBlocks([embedBlock(pageId, null)]));
  toast("Link copied — paste it on any page to embed this page", "ok");
}
