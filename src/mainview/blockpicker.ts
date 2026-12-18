/**
 * The block picker: what "+ Add a block", the "+" beside a block, "/" in
 * an empty line and a right-click on the page all open.
 *
 * - Blocks come in groups (Text, Lists and tables, Visuals, Planning,
 *   Linking, Layout); common variants are entries of their own
 *   (Heading 1–3, bulleted, numbered and to-do lists) so one choice
 *   makes the block you meant.
 * - Typing filters (by name, by words people use, and by the Markdown
 *   that would make it: "#", "-", "[]", "```", ">", "---").
 * - Hovering or arrowing onto an entry previews it beside the menu: a
 *   sample of the block, drawn exactly as the saved file draws it.
 * - From "/" in an empty paragraph, the new block takes the paragraph's
 *   place instead of going under it.
 *
 * To offer a new block kind, add one entry to `CHOICES`.
 */
import { baseBlock, code, divider, heading, list, newBlock, paragraph, quote } from "../shared/document";
import { addCard, addSubtask, boardBlock } from "../shared/kanban";
import { blockMarkup } from "../shared/blocks";
import { iconSvg } from "../shared/icons";
import { printCss } from "../shared/serialize";
import { rows } from "../shared/templatekit";
import type { Block } from "../shared/types";
import { h, type MenuEntry } from "./dom";
import { blocks, currentPage, state } from "./state";
import { hasUiIcon, uiIcon } from "./uiicons";

type Group = "Text" | "Lists and tables" | "Visuals" | "Planning" | "Linking" | "Layout";

interface Choice {
  label: string;
  group: Group;
  /** A Lucide id ("lucide:table") or an interface glyph ("heading-1"). */
  icon: string;
  /** One line under the label. */
  hint: string;
  /** Extra words the filter matches, Markdown triggers included. */
  keywords: string;
  /** Shown at the right, like a shortcut: the Markdown that makes it. */
  markdown?: string;
  /** The block to put down. */
  make: () => Block;
  /** A sample to preview; `make()` when absent. */
  sample?: () => Block;
  /** Some blocks are picked before they are put down (an embed's target). */
  special?: "embed";
}

const SAMPLE_TEXT =
  'Noter keeps notes as plain files you own. <b>Bold</b>, <i>italic</i>, <a href="#">links</a> and <code>code</code> all work inline.';

/** A small flowchart to start a Mermaid block from. */
const MERMAID_STARTER = `flowchart LR
  idea[Idea] --> draft[Draft]
  draft --> review{Review}
  review -- changes --> draft
  review -- approved --> done[Published]`;

/** A small sequence diagram to start a PlantUML block from. */
const PLANTUML_STARTER = `@startuml
actor User
participant "Web app" as Web
participant API
database DB

User -> Web : Place order
Web -> API : POST /orders
API -> DB : INSERT order
API --> Web : 201 Created
Web --> User : Confirmation
@enduml`;

/** A small model with a context and a container view, to start a C4 block from. */
const C4_STARTER = `workspace "Shop" {
  model {
    customer = person "Customer" "Buys things online"
    shop = softwareSystem "Shop" "Sells things online" {
      web = container "Web app" "The storefront" "React"
      api = container "API" "Orders and stock" "Java, Spring Boot"
      db = container "Database" "Orders and products" "PostgreSQL" "Database"
    }
    payments = softwareSystem "Payments" "Card payments" "External"

    customer -> web "Browses and buys" "HTTPS"
    web -> api "Calls" "JSON/HTTPS"
    api -> db "Reads and writes" "JDBC"
    api -> payments "Charges cards" "HTTPS"
  }
  views {
    systemContext shop {
      include *
      autoLayout
    }
    container shop {
      include *
      autoLayout lr
    }
  }
}`;

const CHOICES: Choice[] = [
  { label: "Text", group: "Text", icon: "lucide:type", hint: "A paragraph", keywords: "paragraph plain body", make: () => paragraph(), sample: () => paragraph(SAMPLE_TEXT) },
  { label: "Heading 1", group: "Text", icon: "heading-1", hint: "Big section heading", keywords: "title h1 #", markdown: "#", make: () => heading("", 1), sample: () => heading("Getting started", 1) },
  { label: "Heading 2", group: "Text", icon: "heading-2", hint: "Medium section heading", keywords: "subtitle h2 ##", markdown: "##", make: () => heading("", 2), sample: () => heading("Installation", 2) },
  { label: "Heading 3", group: "Text", icon: "heading-3", hint: "Small section heading", keywords: "h3 ###", markdown: "###", make: () => heading("", 3), sample: () => heading("On Linux", 3) },
  { label: "Quote", group: "Text", icon: "quote", hint: "A quotation, with who said it", keywords: "citation blockquote >", markdown: ">", make: () => quote(), sample: () => quote("Simplicity is prerequisite for reliability.", "Edsger W. Dijkstra") },
  {
    label: "Code",
    group: "Text",
    icon: "lucide:code",
    hint: "Highlighted code, multiple cursors",
    keywords: "snippet source bash python java dockerfile ```",
    markdown: "```",
    make: () => code(),
    sample: () => code('def greet(name: str) -> str:\n    """Say hello."""\n    return f"Hello, {name}!"\n\nprint(greet("Noter"))', "python"),
  },

  { label: "Bulleted list", group: "Lists and tables", icon: "lucide:list", hint: "A simple list", keywords: "bullet unordered ul -", markdown: "-", make: () => list("bullet"), sample: () => list("bullet", ["Write the context", "List the options", "Record the decision"]) },
  { label: "Numbered list", group: "Lists and tables", icon: "lucide:list-ordered", hint: "Steps in order", keywords: "ordered ol steps 1.", markdown: "1.", make: () => list("ordered"), sample: () => list("ordered", ["Clone the repository", "Run the installer", "Open a note"]) },
  {
    label: "To-do list",
    group: "Lists and tables",
    icon: "lucide:list-checks",
    hint: "Tasks you can tick",
    keywords: "todo checklist task checkbox []",
    markdown: "[]",
    make: () => list("todo"),
    sample: () => {
      const block = list("todo", ["Draft the HLD", "Review with the team", "Publish"]);
      block.items[0]!.done = true;
      return block;
    },
  },
  {
    label: "Table",
    group: "Lists and tables",
    icon: "lucide:table",
    hint: "Rows and columns",
    keywords: "grid spreadsheet matrix",
    make: () => newBlock("table"),
    sample: () => rows([["Service", "Owner", "Status"], ["Payments API", "Ana", "Live"], ["Web app", "Bo", "In review"], ["Search", "Cy", "Planned"]]),
  },

  { label: "Diagram", group: "Visuals", icon: "lucide:workflow", hint: "Boxes and arrows, opens the drawing studio", keywords: "flowchart architecture drawing c4 network", make: () => newBlock("diagram") },
  { label: "Sequence diagram", group: "Visuals", icon: "lucide:git-compare", hint: "Who talks to whom, in order", keywords: "uml messages interaction", make: () => newBlock("sequence") },
  {
    label: "Mermaid diagram",
    group: "Visuals",
    icon: "lucide:workflow",
    hint: "Flowchart, sequence, class, state or pie chart from text, drawn as you type",
    keywords: "mermaid flowchart flow chart sequence class state er gantt pie diagram as code text",
    markdown: "```mermaid",
    make: () => code(MERMAID_STARTER, "mermaid"),
  },
  {
    label: "PlantUML diagram",
    group: "Visuals",
    icon: "lucide:file-code",
    hint: "Diagram as code, drawn on this computer (needs Java)",
    keywords: "plantuml puml uml sequence class activity component diagram as code text",
    make: () => code(PLANTUML_STARTER, "plantuml"),
  },
  {
    label: "C4 model (Structurizr)",
    group: "Visuals",
    icon: "lucide:boxes",
    hint: "Context, container and component views from one model",
    keywords: "c4 structurizr dsl architecture hld lld context container component diagram as code",
    make: () => code(C4_STARTER, "structurizr"),
  },
  { label: "Drawing", group: "Visuals", icon: "lucide:pen-line", hint: "Freehand canvas: sketch, shapes, arrows, hand-drawn style", keywords: "canvas excalidraw sketch whiteboard draw drawing pen freehand doodle", make: () => newBlock("canvas") },
  { label: "Graph", group: "Visuals", icon: "lucide:share-2", hint: "The pages of the note and the links between them", keywords: "graph network map links tags tree mindmap", make: () => newBlock("graph") },
  { label: "Analytics", group: "Visuals", icon: "lucide:chart-column", hint: "Pages, words, links, activity and health, live", keywords: "analytics dashboard stats statistics metrics kpi chart activity heatmap health insights", make: () => newBlock("analytics") },
  { label: "Image", group: "Visuals", icon: "lucide:image", hint: "A picture from a file or the clipboard", keywords: "picture photo screenshot png", make: () => newBlock("image") },
  { label: "Timeline", group: "Visuals", icon: "lucide:milestone", hint: "Milestones along a line", keywords: "roadmap milestones history", make: () => newBlock("timeline") },

  { label: "Project plan", group: "Planning", icon: "lucide:calendar-clock", hint: "Gantt chart, opens the planner", keywords: "gantt schedule tasks ms project", make: () => newBlock("project") },
  {
    label: "Kanban board",
    group: "Planning",
    icon: "lucide:columns-3",
    hint: "Tasks in columns: drag to move, open for subtasks",
    keywords: "kanban board tasks todo sprint trello columns status dod",
    make: () => newBlock("board"),
    sample: () => {
      const board = boardBlock("Sprint");
      const [todo, doing, done] = board.columns;
      const card = addCard(board, todo!.id, "Write the release notes");
      card.deadline = "2026-12-24";
      addSubtask(card.subtasks, "Draft");
      addCard(board, doing!.id, "Review the API");
      addCard(board, done!.id, "Fix the login bug");
      return board;
    },
  },
  { label: "Base", group: "Planning", icon: "lucide:database", hint: "A table of pages by their properties", keywords: "database query dataview index adr log", make: () => baseBlock({ title: `${currentPage().title || "Pages"} — index` }) },

  { label: "Embed a page or block", group: "Linking", icon: "lucide:corner-down-right", hint: "Show another page or block here, kept in sync", keywords: "transclude reference ![[", markdown: "![[", make: () => newBlock("embed"), special: "embed" },
  { label: "Contents", group: "Linking", icon: "lucide:list-tree", hint: "A table of contents of the note", keywords: "toc index outline", make: () => newBlock("contents") },

  { label: "Divider", group: "Layout", icon: "lucide:minus", hint: "A line between sections", keywords: "separator rule hr ---", markdown: "---", make: () => divider() },
  { label: "Cover", group: "Layout", icon: "lucide:book-open", hint: "A title page for printing", keywords: "title page front", make: () => newBlock("cover") },
];

const GROUPS: Group[] = ["Text", "Lists and tables", "Visuals", "Planning", "Linking", "Layout"];

function icon(name: string): string {
  return hasUiIcon(name) ? uiIcon(name, 15) : iconSvg(name, 15);
}

/* ------------------------------------------------------------------ *
 * Previews
 * ------------------------------------------------------------------ */

let css: string | null = null;

/** The sample drawn on a scrap of paper, in a shadow root so its CSS stays put. */
function preview(choice: Choice): () => HTMLElement {
  return () => {
    const box = h("div.bp-preview", {});
    let markup = "";
    try {
      markup = blockMarkup((choice.sample ?? choice.make)(), "portrait", { doc: state.doc, host: currentPage(), trail: [] });
    } catch {
      markup = "";
    }
    const visible = markup.replace(/<[^>]*>/g, "").trim().length > 0 || /<(svg|img|hr|table)\b/i.test(markup);
    if (visible) {
      const paper = h("div.bp-preview__paper", {});
      const root = paper.attachShadow({ mode: "open" });
      css ??= printCss(state.doc.print);
      root.innerHTML = `<style>${css}
        :host { display: block; --paper: #ffffff; --ink: #1f2937; --ink-dim: #5a6a80; --ink-line: #e2e8f0; color-scheme: light; }
        .bp { padding: 2px 4px; font-size: 13px; line-height: 1.5; color: #1f2937; max-height: 240px; overflow: hidden; }
        .bp svg { max-width: 100%; height: auto; }
        .bp h1, .bp h2, .bp h3, .bp h4 { margin: 0.2em 0; }
        .bp p, .bp ul, .bp ol, .bp table, .bp blockquote, .bp pre { margin: 0.3em 0; }
      </style><div class="bp">${markup}</div>`;
      box.appendChild(paper);
    }
    box.appendChild(h("div.bp-preview__caption", {}, h("b", { text: choice.label }), ` — ${choice.hint}`));
    return box;
  };
}

/* ------------------------------------------------------------------ *
 * Entries
 * ------------------------------------------------------------------ */

export interface PickerTarget {
  /** The block the new one goes under; null for the end of the page. */
  afterId: string | null;
  /** An empty paragraph the new block replaces ("/" typed in it). */
  replaceId?: string | null;
  /** What to do once it is down: focus it, open the studio or planner. */
  opened: (block: Block) => void;
  /** Embeds ask for their target first. */
  embed: (afterId: string | null) => void;
}

export function blockPickerEntries(target: PickerTarget): MenuEntry[] {
  const entries: MenuEntry[] = [];
  for (const group of GROUPS) {
    entries.push({ group });
    for (const choice of CHOICES.filter((entry) => entry.group === group)) {
      entries.push({
        label: choice.label,
        hint: choice.hint,
        icon: icon(choice.icon),
        keywords: choice.keywords,
        shortcut: choice.markdown,
        preview: preview(choice),
        run: () => {
          if (choice.special === "embed") {
            target.embed(target.afterId);
            return;
          }
          const block = choice.make();
          blocks.place(block, target.afterId, target.replaceId ?? null);
          target.opened(block);
        },
      });
    }
  }
  return entries;
}
