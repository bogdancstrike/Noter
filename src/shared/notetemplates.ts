/**
 * Note templates: ready-made notes to start from — meeting notes, an
 * architecture decision record, a daily journal page, a design doc, a
 * whole project workspace with modules.
 *
 * Not to be confused with `mainview/templates.ts`, which holds starter
 * *diagrams* for the studio; these make whole notes (or pages to add to
 * the note in front).
 *
 * Adding a template
 * -----------------
 * Append a `NoteTemplate` to `NOTE_TEMPLATES`: an id, a name and a line
 * saying what it is for, an icon (a `lucide:` id that exists in
 * `shared/icons.ts`), a category, and `build`, which returns the pages.
 * Build pages with the ordinary factories in `document.ts` — `heading`,
 * `paragraph`, `list`, `rows` below for a filled table — so a template
 * is always a well-formed note. The test in `notetemplates.test.ts`
 * builds every template and round-trips it through a save, so a broken
 * one fails there rather than in someone's hands.
 *
 * Templates people save themselves live as ordinary notes under
 * ~/Noter/templates (see native/src/rpc/wp2/templates.rs); `fillPlaceholders`
 * gives them the same `{{date}}`-style fields the built-in ones get.
 */
import { baseBlock, copyBlocks, divider, emptyDoc, heading, list, paragraph, quote } from "./document";
import { addCard, addSubtask, boardBlock, DEFAULT_COLUMNS } from "./kanban";
import type { DocPage, NoterDoc } from "./types";
import { newId } from "./diagram";
import { decisionLogPages } from "./bases";
import { ARCHITECTURE_TEMPLATES, adrPage } from "./archtemplates";
import {
  clock,
  facts,
  hint,
  isoDate,
  longDate,
  nextNumber,
  page,
  props,
  rows,
  tag,
  todo,
  type NoteTemplate,
  type TemplateContext,
} from "./templatekit";

/* ------------------------------------------------------------------ *
 * The template contract and the kit (see templatekit.ts)
 * ------------------------------------------------------------------ */

export {
  TEMPLATE_CATEGORIES,
  isoDate,
  longDate,
  nextNumber,
  rows,
  tag,
  type NoteTemplate,
  type TemplateCategory,
  type TemplateContext,
  type TemplateResult,
} from "./templatekit";

/* ------------------------------------------------------------------ *
 * Page builders, shared between a template and the project workspace
 * ------------------------------------------------------------------ */

function meetingPage(now: Date, title = "Meeting notes", level = 0): DocPage {
  return page(
    title,
    [
      facts([
        ["Date", longDate(now)],
        ["Time", clock(now)],
        ["Attendees", ""],
        ["Facilitator", ""],
      ]),
      heading("Agenda", 2),
      list("ordered", ["", ""]),
      heading("Notes", 2),
      paragraph(""),
      heading("Decisions", 2),
      list("bullet", [""]),
      heading("Action items", 2),
      rows([["Action", "Owner", "Due"], ["", "", ""], ["", "", ""]]),
    ],
    level,
  );
}

function designDocPage(now: Date, level = 0): DocPage {
  return page(
    "Design: Title",
    [
      facts([
        ["Author", ""],
        ["Status", tag("Draft", "grey")],
        ["Reviewers", ""],
        ["Last updated", isoDate(now)],
      ]),
      heading("Summary", 2),
      paragraph("One paragraph a busy reader can stop after."),
      heading("Motivation", 2),
      paragraph("Why now? What problem does this solve, and for whom?"),
      heading("Goals", 2),
      list("bullet", [""]),
      heading("Non-goals", 2),
      list("bullet", [""]),
      heading("Proposal", 2),
      paragraph(""),
      heading("Alternatives considered", 2),
      rows([["Alternative", "Why not"], ["", ""]]),
      heading("Risks and mitigations", 2),
      rows([["Risk", "Likelihood", "Impact", "Mitigation"], ["", "", "", ""]]),
      heading("Rollout plan", 2),
      list("ordered", [""]),
      heading("Open questions", 2),
      todo([""]),
    ],
    level,
  );
}

/* ------------------------------------------------------------------ *
 * The templates
 * ------------------------------------------------------------------ */

export const NOTE_TEMPLATES: NoteTemplate[] = [
  {
    id: "blank",
    name: "Blank note",
    description: "An empty page and nothing else.",
    icon: "lucide:file",
    category: "Basics",
    build: () => ({ title: "Untitled note", pages: [page("Page 1", [paragraph()])] }),
  },
  // ADR, HLD, LLD, BRD, DoD, test plan and test case, API spec, runbook …
  ...ARCHITECTURE_TEMPLATES,
  {
    id: "meeting",
    name: "Meeting notes",
    description: "Attendees, agenda, notes, decisions and a table of action items.",
    icon: "lucide:users",
    category: "Meetings",
    keywords: ["minutes", "agenda", "actions"],
    build: ({ now }) => ({ title: `Meeting ${isoDate(now)}`, pages: [meetingPage(now)] }),
  },
  {
    id: "daily-standup",
    name: "Daily stand-up",
    description: "The team's daily: yesterday, today and blockers for each person, then follow-ups.",
    icon: "lucide:calendar-clock",
    category: "Meetings",
    keywords: ["daily", "standup", "stand-up", "scrum", "sync", "blockers"],
    build: ({ now }) => ({ title: `Daily ${isoDate(now)}`, pages: [standupPage(now)] }),
  },
  {
    id: "one-on-one",
    name: "1:1 meeting",
    description: "A running page for one-on-ones: check-in, topics, feedback, follow-ups.",
    icon: "lucide:messages-square",
    category: "Meetings",
    keywords: ["one on one", "manager", "check-in"],
    build: ({ now }) => ({
      title: "1:1",
      pages: [
        page(`1:1 — ${isoDate(now)}`, [
          facts([["With", ""], ["Date", longDate(now)]]),
          heading("Check-in", 2),
          paragraph("How are things, on a scale of one to ten, and why?"),
          heading("Their topics", 2),
          list("bullet", [""]),
          heading("My topics", 2),
          list("bullet", [""]),
          heading("Feedback", 2),
          paragraph(""),
          heading("Follow-ups", 2),
          todo(["", ""]),
        ]),
      ],
    }),
  },
  {
    id: "retro",
    name: "Retrospective",
    description: "What went well, what did not, and what the team will change.",
    icon: "lucide:refresh-ccw",
    category: "Meetings",
    keywords: ["sprint", "agile", "retro"],
    build: ({ now }) => ({
      title: `Retrospective ${isoDate(now)}`,
      pages: [
        page("Retrospective", [
          facts([["Sprint / period", ""], ["Date", longDate(now)], ["Participants", ""]]),
          heading("What went well", 2),
          list("bullet", [""]),
          heading("What could be better", 2),
          list("bullet", [""]),
          heading("Puzzles and questions", 2),
          list("bullet", [""]),
          heading("Actions", 2),
          rows([["Action", "Owner", "By"], ["", "", ""]]),
        ]),
      ],
    }),
  },
  {
    id: "design-doc",
    name: "Design doc / RFC",
    description: "Summary, motivation, goals and non-goals, proposal, alternatives, risks, rollout.",
    icon: "lucide:file-code",
    category: "Engineering",
    keywords: ["rfc", "proposal", "spec", "technical design"],
    build: ({ now }) => ({ title: "Design doc", pages: [designDocPage(now)] }),
  },
  {
    id: "postmortem",
    name: "Incident postmortem",
    description: "A blameless write-up: impact, timeline, root cause, what helped, follow-up actions.",
    icon: "lucide:siren",
    category: "Engineering",
    keywords: ["incident", "outage", "rca", "post-mortem", "blameless"],
    build: ({ now }) => ({
      title: `Postmortem ${isoDate(now)}`,
      pages: [
        page("Incident postmortem", [
          facts([
            ["Incident", ""],
            ["Severity", tag("SEV-2", "orange")],
            ["Date", isoDate(now)],
            ["Authors", ""],
            ["Status", tag("Draft", "grey")],
          ]),
          quote("This is a blameless postmortem: it is about how the system and the process allowed this, not about who."),
          heading("Summary", 2),
          paragraph(""),
          heading("Impact", 2),
          rows([["Measure", "Value"], ["Users affected", ""], ["Duration", ""], ["Revenue / SLA impact", ""]]),
          heading("Timeline", 2),
          rows([["Time (UTC)", "Event"], ["", "Detected"], ["", "Mitigated"], ["", "Resolved"]]),
          heading("Root cause", 2),
          paragraph(""),
          heading("What went well", 2),
          list("bullet", [""]),
          heading("What went poorly", 2),
          list("bullet", [""]),
          heading("Where we got lucky", 2),
          list("bullet", [""]),
          heading("Action items", 2),
          rows([["Action", "Type", "Owner", "Ticket"], ["", tag("Prevent", "blue"), "", ""], ["", tag("Detect", "violet"), "", ""]]),
        ]),
      ],
    }),
  },
  {
    id: "bug-report",
    name: "Bug report",
    description: "Steps to reproduce, expected and actual behaviour, environment, notes.",
    icon: "lucide:bug",
    category: "Engineering",
    keywords: ["issue", "defect", "repro"],
    build: ({ now }) => ({
      title: "Bug report",
      pages: [
        page("Bug: short description", [
          facts([["Reported", isoDate(now)], ["Severity", tag("Medium", "amber")], ["Version", ""], ["Environment", ""]]),
          heading("Steps to reproduce", 2),
          list("ordered", ["", "", ""]),
          heading("Expected", 2),
          paragraph(""),
          heading("Actual", 2),
          paragraph(""),
          heading("Logs", 2),
          { kind: "code", id: newId("c"), text: "", language: "text" },
          heading("Notes", 2),
          paragraph(""),
        ]),
      ],
    }),
  },
  {
    id: "project-brief",
    name: "Project brief",
    description: "A one-pager: problem, goals, scope, stakeholders, milestones, risks.",
    icon: "lucide:briefcase",
    category: "Planning",
    keywords: ["one-pager", "charter", "proposal"],
    build: ({ now }) => ({
      title: "Project brief",
      pages: [
        page("Project brief", [
          facts([["Owner", ""], ["Status", tag("Planning", "blue")], ["Start", isoDate(now)], ["Target", ""]]),
          heading("Problem", 2),
          paragraph(""),
          heading("Goals and success measures", 2),
          rows([["Goal", "Measure", "Target"], ["", "", ""]]),
          heading("Scope", 2),
          rows([["In scope", "Out of scope"], ["", ""]]),
          heading("Stakeholders", 2),
          rows([["Name", "Role", "Interest"], ["", "", ""]]),
          heading("Milestones", 2),
          rows([["Milestone", "Date", "Done"], ["", "", ""], ["", "", ""]]),
          heading("Risks", 2),
          list("bullet", [""]),
        ]),
      ],
    }),
  },
  {
    id: "project-workspace",
    name: "Project workspace",
    description: "A whole project: an overview with modules for requirements, architecture (with ADR-001), meetings and tasks.",
    icon: "lucide:folder-tree",
    category: "Planning",
    keywords: ["workspace", "modules", "structure", "tree", "software project"],
    build: ({ now }) => ({
      title: "New project",
      pages: [
        page("New project", [
          paragraph("What this project is, in a sentence or two. The pages below are its modules: open the arrow beside this page in the sidebar to see them."),
          facts([["Owner", ""], ["Status", tag("Active", "green")], ["Started", isoDate(now)]]),
          heading("Links", 2),
          list("bullet", ["Repository: ", "Tracker: "]),
        ]),
        page("Requirements", [heading("Scope", 2), paragraph(""), heading("Open questions", 2), todo([""])], 1),
        page("User stories", [rows([["As a …", "I want …", "So that …"], ["", "", ""], ["", "", ""]])], 2),
        page("Architecture", [paragraph("Decisions are recorded as ADRs, one page each, under this module."), heading("Overview", 2), paragraph("")], 1),
        adrPage("ADR-001", now, 2),
        page("Meetings", [paragraph("One page per meeting, newest last.")], 1),
        meetingPage(now, `Kick-off ${isoDate(now)}`, 2),
        page("Tasks", [heading("Now", 2), todo([""]), heading("Next", 2), todo([""]), heading("Later", 2), todo([""])], 1),
      ],
    }),
  },
  {
    id: "kanban",
    name: "Kanban board",
    description: "A board of tasks in TO DO, IN PROGRESS and DONE: drag cards between columns, open one for subtasks, comments and pictures.",
    icon: "lucide:columns-3",
    category: "Planning",
    keywords: ["kanban", "board", "tasks", "sprint", "trello", "todo"],
    build: () => ({ title: "Board", pages: [page("Board", [kanbanStarter()])] }),
  },
  {
    id: "decision-log",
    name: "Decision log",
    description: "An ADR index: a base of the decision records under it, grouped by status, newest first. Starts with two records.",
    icon: "lucide:database",
    category: "Architecture",
    keywords: ["adr", "decision", "log", "index", "register", "base", "architecture"],
    build: ({ now }) => ({
      title: "Decision log",
      pages: decisionLogPages([adrPage("ADR-001", now), adrPage("ADR-002", now)], isoDate(now)),
    }),
  },
  {
    id: "dod-tracker",
    name: "DoD tracker",
    description: "Work items as pages, each with its Definition of Done as a checklist, on a board by status.",
    icon: "lucide:list-checks",
    category: "Planning",
    keywords: ["definition of done", "dod", "kanban", "board", "stories", "status", "checklist"],
    build: () => ({ title: "DoD tracker", pages: dodTrackerPages() }),
  },
  {
    id: "weekly-review",
    name: "Weekly review",
    description: "Wins, lessons, next week's priorities and a clean inbox.",
    icon: "lucide:calendar-check",
    category: "Personal",
    keywords: ["week", "planning", "gtd", "review"],
    build: ({ now }) => ({
      title: `Week of ${isoDate(now)}`,
      pages: [
        page(`Week of ${isoDate(now)}`, [
          heading("Wins", 2),
          list("bullet", [""]),
          heading("Lessons", 2),
          list("bullet", [""]),
          heading("Next week's priorities", 2),
          list("ordered", ["", "", ""]),
          heading("Housekeeping", 2),
          todo(["Inbox to zero", "Review the calendar", "Update the task list"]),
        ]),
      ],
    }),
  },
  {
    id: "daily",
    name: "Daily note",
    description: "Today's focus, a running log and loose notes. View › Today's daily note files one under Journal for you.",
    icon: "lucide:notebook-pen",
    category: "Personal",
    keywords: ["journal", "diary", "today", "log"],
    build: ({ now }) => ({ title: isoDate(now), pages: [dailyPage(now)] }),
  },
  {
    id: "reading",
    name: "Reading notes",
    description: "A book or article: the source, the big idea, quotes and what to do with it.",
    icon: "lucide:book-open",
    category: "Personal",
    keywords: ["book", "article", "summary", "literature"],
    build: () => ({
      title: "Reading notes",
      pages: [
        page("Title — Author", [
          facts([["Source", ""], ["Read", ""], ["Rating", "★★★☆☆"]]),
          heading("The big idea", 2),
          paragraph(""),
          heading("Key points", 2),
          list("bullet", [""]),
          heading("Quotes", 2),
          quote("", ""),
          heading("What I will do with it", 2),
          todo([""]),
        ]),
      ],
    }),
  },
];

/** A board block with a card to show what a card holds. */
function kanbanStarter() {
  const board = boardBlock("Tasks");
  const [todo, doing, done] = board.columns;
  const first = addCard(board, todo!.id, "Plan the next release");
  first.labels = ["planning"];
  const scope = addSubtask(first.subtasks, "Agree the scope");
  addSubtask(first.subtasks, "List the stories", { parent: scope.id });
  addSubtask(first.subtasks, "Set the date");
  addCard(board, doing!.id, "Click a card to open it");
  addCard(board, done!.id, "Drag a card to another column");
  return board;
}

/** The Definition of Done every work item starts with. */
const DEFINITION_OF_DONE = [
  "Acceptance criteria met",
  "Code reviewed",
  "Tests written and passing",
  "Documentation updated",
  "Deployed to staging",
];

/**
 * A DoD tracker: an index page whose base shows the items under it as a
 * board by `status`, and the items, each with the Definition of Done as
 * its to-do list (the subtasks a card on the board counts).
 */
function dodTrackerPages(): DocPage[] {
  const index = page("DoD tracker", [
    paragraph(
      "Every work item is a page under this one, with a <b>status</b> property and its Definition of Done as a checklist. " +
        "Drag a card to change its status; open it to tick the checklist.",
    ),
    baseBlock({
      title: "Work items",
      source: { scope: "subtree", pageId: null },
      view: "board",
      groupBy: "status",
      columns: ["title", "status", "deadline"],
      boardColumns: [...DEFAULT_COLUMNS],
    }),
  ]);
  const item = (title: string, status: string, done: number) => {
    const checklist = list("todo", DEFINITION_OF_DONE);
    checklist.items.forEach((entry, at) => (entry.done = at < done));
    const entry = page(title, [heading("Definition of Done", 2), checklist, heading("Notes", 2), paragraph("")], 1);
    entry.properties = props(["status", "text", status], ["deadline", "date", ""]);
    return entry;
  };
  return [index, item("Sign-up form", "TO DO", 0), item("Password reset", "IN PROGRESS", 2), item("Audit log", "DONE", 5)];
}

/** A daily note's page; also what "Today's daily note" adds. */
export function dailyPage(now: Date, level = 0): DocPage {
  return page(
    isoDate(now),
    [
      paragraph(`<span class="c-grey">${longDate(now)}</span>`),
      heading("Focus", 2),
      todo(["", "", ""]),
      heading("Log", 2),
      list("bullet", [`${clock(now)} — `]),
      heading("Notes", 2),
      paragraph(""),
      divider(),
      heading("Tomorrow", 2),
      todo([""]),
    ],
    level,
  );
}

/** A daily stand-up's page: one row per person, then blockers and follow-ups. */
export function standupPage(now: Date, level = 0): DocPage {
  return page(
    `Daily — ${isoDate(now)}`,
    [
      facts([["Date", longDate(now)], ["Team", ""], ["Facilitator", ""]]),
      heading("Updates", 2),
      rows([["Who", "Yesterday", "Today", "Blockers"], ["", "", "", ""], ["", "", "", ""], ["", "", "", ""]]),
      heading("Blockers to solve", 2),
      hint("Anything that stops someone today: who helps, and by when."),
      todo([""]),
      heading("Parking lot", 2),
      hint("Topics for after the stand-up, with who needs to stay."),
      list("bullet", [""]),
      heading("Follow-ups", 2),
      rows([["Action", "Owner", "By"], ["", "", ""]]),
    ],
    level,
  );
}

/** Templates plugins added at run time (see mainview/plugins). */
const PLUGIN_TEMPLATES: NoteTemplate[] = [];

/** Adds a template to the gallery; returns a function that takes it away again. */
export function registerNoteTemplate(template: NoteTemplate): () => void {
  const at = PLUGIN_TEMPLATES.findIndex((entry) => entry.id === template.id);
  if (at === -1) PLUGIN_TEMPLATES.push(template);
  else PLUGIN_TEMPLATES[at] = template;
  return () => {
    const index = PLUGIN_TEMPLATES.indexOf(template);
    if (index !== -1) PLUGIN_TEMPLATES.splice(index, 1);
  };
}

/** Every template the gallery offers: the built-in ones, then plugins'. */
export function allTemplates(): NoteTemplate[] {
  return [...NOTE_TEMPLATES, ...PLUGIN_TEMPLATES];
}

/**
 * A template's name where it is offered: the blank one is a "Blank note"
 * when it makes a note and a "Blank page" when it makes a page; every
 * other template keeps its own name.
 */
export function templateName(template: NoteTemplate, mode: "note" | "page"): string {
  return template.id === "blank" && mode === "page" ? "Blank page" : template.name;
}

export function templateById(id: string): NoteTemplate | undefined {
  return allTemplates().find((template) => template.id === id);
}

/** A whole new note from a template. */
export function docFromTemplate(template: NoteTemplate, context: TemplateContext): NoterDoc {
  const result = template.build(context);
  const doc = emptyDoc(result.title);
  doc.pages = result.pages;
  return doc;
}

/* ------------------------------------------------------------------ *
 * Templates people saved themselves
 * ------------------------------------------------------------------ */

/** The fields a saved template may use, e.g. "Standup {{date}}". */
export function placeholderValues(now: Date, title = ""): Record<string, string> {
  return {
    date: isoDate(now),
    longdate: longDate(now),
    time: clock(now),
    weekday: now.toLocaleDateString("en-GB", { weekday: "long" }),
    year: String(now.getFullYear()),
    title,
  };
}

/**
 * Replaces `{{date}}`, `{{time}}` and friends in every string of a note
 * (titles, rich text, cells, labels). Unknown names are left as they
 * are, so a note that happens to contain braces is not damaged.
 */
export function fillPlaceholders<T>(value: T, values: Record<string, string>): T {
  const fill = (text: string) =>
    text.replace(/\{\{\s*([a-z]+)\s*\}\}/gi, (whole, name: string) => values[name.toLowerCase()] ?? whole);
  const walk = (node: unknown): unknown => {
    if (typeof node === "string") return node.includes("{{") ? fill(node) : node;
    if (Array.isArray(node)) return node.map(walk);
    if (node && typeof node === "object") {
      const out: Record<string, unknown> = {};
      for (const [key, inner] of Object.entries(node)) out[key] = key === "id" ? inner : walk(inner);
      return out;
    }
    return node;
  };
  return walk(value) as T;
}

/**
 * A saved note turned into the pages of a fresh note: placeholders
 * filled, every id new so the copy cannot collide with the template or
 * with another copy of it.
 */
export function pagesFromSavedTemplate(doc: NoterDoc, now: Date): DocPage[] {
  const filled = fillPlaceholders(doc, placeholderValues(now, doc.title));
  return filled.pages.map((entry) => ({ ...entry, id: newId("pg"), blocks: copyBlocks(entry.blocks) }));
}


/**
 * A built-in template as an editable note: what "Customise" in Settings ›
 * Templates opens. It is built as of `now`, then today's date in its two
 * spellings and the weekday are put back as `{{date}}`, `{{longdate}}`
 * and `{{weekday}}`, so the customised copy still fills in the day it is
 * used rather than the day it was edited.
 */
export function templateSource(template: NoteTemplate, now: Date): NoterDoc {
  const doc = docFromTemplate(template, { now });
  const values = placeholderValues(now);
  const back: [string, string][] = [
    [values.longdate!, "{{longdate}}"],
    [values.date!, "{{date}}"],
    [values.weekday!, "{{weekday}}"],
  ];
  const unfill = (node: unknown, key = ""): unknown => {
    if (typeof node === "string") {
      if (key === "id") return node;
      let text = node;
      for (const [value, placeholder] of back) if (value) text = text.split(value).join(placeholder);
      return text;
    }
    if (Array.isArray(node)) return node.map((entry) => unfill(entry));
    if (node && typeof node === "object") {
      const out: Record<string, unknown> = {};
      for (const [inner, value] of Object.entries(node)) out[inner] = unfill(value, inner);
      return out;
    }
    return node;
  };
  const source = unfill(doc) as NoterDoc;
  source.title = template.name;
  return source;
}
