/**
 * Architecture and engineering document templates: ADR, HLD, LLD, BRD,
 * Definition of Done and Ready, test plans and test cases, API
 * specifications, runbooks, threat models, release notes, and an arc42
 * architecture workspace.
 *
 * Each one is pre-filled: the headings a reviewer expects, a grey hint
 * under each saying what belongs there, and example rows in its tables
 * to overwrite. Each page also carries typed properties (status, owner,
 * version …), so a Base can list every ADR by status or every test case
 * by priority without anyone retyping them.
 *
 * Add one by writing a page builder and a `NoteTemplate` entry in
 * `ARCHITECTURE_TEMPLATES`; `notetemplates.ts` registers the list.
 */
import { code, divider, heading, list, paragraph, quote } from "./document";
import {
  hint,
  isoDate,
  longDate,
  nextNumber,
  page,
  props,
  recordPage,
  rows,
  tag,
  todo,
  type NoteTemplate,
} from "./templatekit";
import type { DocPage } from "./types";

/* ------------------------------------------------------------------ *
 * Decisions
 * ------------------------------------------------------------------ */

/** An architecture decision record in the MADR shape. */
export function adrPage(number: string, now: Date, level = 0): DocPage {
  return recordPage(
    `${number}: Title of the decision`,
    props(
      ["type", "text", "ADR"],
      ["status", "text", "proposed"],
      ["date", "date", isoDate(now)],
      ["deciders", "list", []],
      ["consulted", "list", []],
      ["supersedes", "text", ""],
    ),
    [
      hint("Status is one of: proposed · accepted · rejected · deprecated · superseded by ADR-…. Keep it in the properties above, so the decision log can group by it."),
      heading("Context and problem statement", 2),
      paragraph("We need to … because … . The forces at play are … (technical, organisational, cost, time)."),
      heading("Decision drivers", 2),
      list("bullet", ["Driver 1, e.g. a quality attribute such as latency under 100 ms", "Driver 2, e.g. the team's existing skills"]),
      heading("Considered options", 2),
      list("ordered", ["Option A — one line", "Option B — one line", "Option C — do nothing"]),
      heading("Decision outcome", 2),
      paragraph(`Chosen option: <b>Option A</b>, because it is the only one that meets driver 1 while … .`),
      heading("Consequences", 3),
      rows([
        ["Impact", "Consequence"],
        [tag("Good", "green"), "e.g. one fewer service to run"],
        [tag("Bad", "red"), "e.g. vendor lock-in for the queue"],
        [tag("Neutral", "grey"), "e.g. the team learns a new library"],
      ]),
      heading("Pros and cons of the options", 2),
      rows([
        ["Option", "Pros", "Cons"],
        ["Option A", "", ""],
        ["Option B", "", ""],
        ["Option C", "Nothing to build", "The problem stays"],
      ]),
      heading("Confirmation", 2),
      hint("How will we know the decision was implemented and holds? A review, a fitness function, a test."),
      heading("Links", 2),
      list("bullet", ["Related ADR: ", "Design: ", "Ticket: "]),
    ],
    level,
  );
}

/* ------------------------------------------------------------------ *
 * Designs
 * ------------------------------------------------------------------ */

function hldPage(now: Date, level = 0): DocPage {
  return recordPage(
    "HLD: System name",
    props(
      ["type", "text", "HLD"],
      ["status", "text", "draft"],
      ["owner", "text", ""],
      ["version", "text", "0.1"],
      ["reviewers", "list", []],
      ["updated", "date", isoDate(now)],
    ),
    [
      heading("1. Introduction", 2),
      heading("Purpose", 3),
      hint("What this document describes, for whom, and what decisions it should let them make."),
      heading("Scope", 3),
      rows([["In scope", "Out of scope"], ["", ""]]),
      heading("Definitions", 3),
      rows([["Term", "Meaning"], ["", ""]], "flat"),
      heading("2. Context", 2),
      hint("The system in its environment: users, neighbouring systems, external services (C4 level 1). Insert › Diagram › Cloud architecture is a good start."),
      rows([["Actor / system", "Interaction", "Protocol"], ["End user", "Uses the web app", "HTTPS"], ["Payment provider", "Charges cards", "REST"]]),
      heading("3. Requirements that shape the architecture", 2),
      heading("Functional (summary)", 3),
      list("bullet", [""]),
      heading("Quality attributes", 3),
      rows([
        ["Attribute", "Target", "How it is met"],
        ["Availability", "99.9 % monthly", ""],
        ["Latency", "p95 < 300 ms", ""],
        ["Scalability", "10× today's load", ""],
        ["Security", "", ""],
      ]),
      heading("Constraints", 3),
      list("bullet", ["Technical: ", "Organisational: ", "Regulatory: "]),
      heading("4. Solution overview", 2),
      hint("The big picture in one diagram and a few paragraphs: containers (C4 level 2), what each does, how they talk."),
      heading("Building blocks", 3),
      rows([["Component", "Responsibility", "Technology", "Owner"], ["", "", "", ""]]),
      heading("5. Data", 2),
      hint("Main entities, where they live, retention, classification. Insert › Diagram › Entity relationships."),
      heading("6. Integration", 2),
      rows([["Interface", "Direction", "Style", "Contract"], ["", "in / out", "sync / async", "link"]]),
      heading("7. Deployment and operations", 2),
      hint("Environments, regions, scaling, observability, backups, disaster recovery (RPO / RTO)."),
      heading("8. Security", 2),
      list("bullet", ["Authentication: ", "Authorisation: ", "Data in transit / at rest: ", "Secrets: "]),
      heading("9. Risks and technical debt", 2),
      rows([["Risk", "Likelihood", "Impact", "Mitigation"], ["", "", "", ""]]),
      heading("10. Decisions", 2),
      hint("Link the ADRs this design rests on: type [[ and the ADR's title."),
      heading("11. Open questions", 2),
      todo([""]),
    ],
    level,
  );
}

function lldPage(now: Date, level = 0): DocPage {
  return recordPage(
    "LLD: Component name",
    props(
      ["type", "text", "LLD"],
      ["status", "text", "draft"],
      ["component", "text", ""],
      ["owner", "text", ""],
      ["version", "text", "0.1"],
      ["updated", "date", isoDate(now)],
    ),
    [
      heading("1. Overview", 2),
      hint("Which component this is, the HLD it refines (link it with [[), and what is in this document."),
      heading("2. Responsibilities", 2),
      list("bullet", ["Does: ", "Does not: "]),
      heading("3. Structure", 2),
      hint("Modules, classes or packages and how they depend on each other. Insert › Diagram for a class or component diagram."),
      rows([["Module / class", "Responsibility", "Depends on"], ["", "", ""]]),
      heading("4. Interfaces", 2),
      heading("Public API", 3),
      rows([["Operation", "Input", "Output", "Errors"], ["createOrder", "OrderRequest", "Order", "400, 409"]]),
      heading("Events", 3),
      rows([["Event", "Published when", "Payload"], ["order.created", "An order is accepted", "{ id, total }"]]),
      heading("5. Data model", 2),
      rows([["Table / entity", "Field", "Type", "Notes"], ["orders", "id", "uuid", "primary key"], ["", "status", "enum", "pending · paid · shipped"]]),
      heading("6. Key flows", 2),
      hint("The important paths step by step. Insert › Sign-in sequence or Write path sequence is a starting point."),
      heading("7. Algorithms and rules", 2),
      code("// pseudo-code for the non-obvious parts", "text"),
      heading("8. Error handling and resilience", 2),
      rows([["Failure", "Detection", "Handling"], ["Database unavailable", "Connection error", "Retry with backoff, then 503"]]),
      heading("9. Configuration", 2),
      rows([["Setting", "Default", "Meaning"], ["", "", ""]]),
      heading("10. Observability", 2),
      list("bullet", ["Logs: ", "Metrics: ", "Traces: ", "Alerts: "]),
      heading("11. Testing", 2),
      list("bullet", ["Unit: ", "Integration: ", "Contract: "]),
    ],
    level,
  );
}

function apiSpecPage(now: Date, level = 0): DocPage {
  return recordPage(
    "API: Service name",
    props(["type", "text", "API spec"], ["status", "text", "draft"], ["version", "text", "v1"], ["updated", "date", isoDate(now)]),
    [
      heading("Overview", 2),
      hint("Who calls this API, for what, and the conventions it follows (REST, JSON, pagination, versioning)."),
      rows([["", ""], ["Base URL", "https://api.example.com/v1"], ["Authentication", "Bearer token (OAuth 2.0)"], ["Rate limit", "100 requests / minute"]], "flat"),
      heading("Endpoints", 2),
      rows([
        ["Method", "Path", "Purpose", "Auth"],
        ["GET", "/orders", "List orders", "user"],
        ["POST", "/orders", "Create an order", "user"],
        ["GET", "/orders/{id}", "One order", "user"],
      ]),
      heading("POST /orders", 3),
      paragraph("Request"),
      code('{\n  "items": [{ "sku": "ABC-1", "quantity": 2 }]\n}', "json"),
      paragraph("Response <code>201 Created</code>"),
      code('{\n  "id": "ord_123",\n  "status": "pending"\n}', "json"),
      heading("Errors", 2),
      rows([["Status", "Code", "When"], ["400", "invalid_request", "The body does not validate"], ["401", "unauthorised", "No or expired token"], ["409", "conflict", "Duplicate idempotency key"]]),
      heading("Changelog", 2),
      rows([["Version", "Date", "Change"], ["v1", isoDate(now), "First version"]]),
    ],
    level,
  );
}

/* ------------------------------------------------------------------ *
 * Requirements and quality gates
 * ------------------------------------------------------------------ */

function brdPage(now: Date, level = 0): DocPage {
  return recordPage(
    "BRD: Initiative name",
    props(
      ["type", "text", "BRD"],
      ["status", "text", "draft"],
      ["sponsor", "text", ""],
      ["owner", "text", ""],
      ["version", "text", "0.1"],
      ["updated", "date", isoDate(now)],
    ),
    [
      heading("1. Executive summary", 2),
      hint("Three sentences: the problem, the proposed change, the expected benefit."),
      heading("2. Business objectives", 2),
      rows([["Objective", "Measure", "Baseline", "Target"], ["Reduce order handling time", "Minutes per order", "12", "4"]]),
      heading("3. Background and current state", 2),
      paragraph(""),
      heading("4. Scope", 2),
      rows([["In scope", "Out of scope"], ["", ""]]),
      heading("5. Stakeholders", 2),
      rows([["Name", "Role", "Responsibility (RACI)"], ["", "Sponsor", "A"], ["", "Product owner", "R"]]),
      heading("6. Business requirements", 2),
      rows([
        ["ID", "Requirement", "Priority (MoSCoW)", "Acceptance criteria"],
        ["BR-01", "Customers can track their order", "Must", "Status visible within 5 minutes of a change"],
        ["BR-02", "", "Should", ""],
      ]),
      heading("7. Assumptions and dependencies", 2),
      list("bullet", ["Assumption: ", "Dependency: "]),
      heading("8. Constraints", 2),
      list("bullet", ["Budget: ", "Deadline: ", "Regulation: "]),
      heading("9. Risks", 2),
      rows([["Risk", "Impact", "Owner", "Response"], ["", "", "", ""]]),
      heading("10. Cost and benefit", 2),
      rows([["Item", "One-off", "Yearly"], ["Build", "", ""], ["Run", "", ""], ["Benefit", "", ""]]),
      heading("11. Approval", 2),
      rows([["Name", "Role", "Date", "Signature"], ["", "", "", ""]]),
    ],
    level,
  );
}

function dodPage(now: Date, level = 0): DocPage {
  return recordPage(
    "Definition of Done",
    props(["type", "text", "Working agreement"], ["team", "text", ""], ["agreed", "date", isoDate(now)]),
    [
      quote("A story is done when every box below is ticked. Changing this list is a team decision, made in a retrospective."),
      heading("Code", 2),
      todo([
        "Code reviewed and approved by at least one other engineer",
        "Follows the coding standards; linters and formatters pass",
        "No new warnings; no TODOs without a ticket",
      ]),
      heading("Tests", 2),
      todo([
        "Unit tests written and passing; coverage of new code ≥ 80 %",
        "Integration / contract tests updated",
        "Acceptance criteria verified by the product owner or QA",
      ]),
      heading("Quality", 2),
      todo(["Security checks pass (dependencies, secrets, SAST)", "Performance within budget", "Accessibility checked for UI changes"]),
      heading("Documentation and release", 2),
      todo(["User-facing docs and changelog updated", "ADR written for any architectural decision", "Deployed to staging and smoke-tested", "Feature flag and rollback plan in place"]),
      divider(),
      heading("Definition of Ready", 2),
      hint("What a story needs before the team takes it into a sprint."),
      todo([
        "Has a clear user value statement (As a … I want … so that …)",
        "Acceptance criteria written and understood",
        "Estimated by the team; small enough for one sprint",
        "Dependencies known and unblocked",
        "Designs / mock-ups attached where relevant",
      ]),
    ],
    level,
  );
}

/* ------------------------------------------------------------------ *
 * Testing
 * ------------------------------------------------------------------ */

function testPlanPage(now: Date, level = 0): DocPage {
  return recordPage(
    "Test plan: Release or feature",
    props(["type", "text", "Test plan"], ["status", "text", "draft"], ["owner", "text", ""], ["release", "text", ""], ["updated", "date", isoDate(now)]),
    [
      heading("1. Objectives", 2),
      hint("What this testing must show before release, and the risks it addresses."),
      heading("2. Scope", 2),
      rows([["Features to test", "Features not tested (and why)"], ["", ""]]),
      heading("3. Approach", 2),
      rows([
        ["Level", "What", "Who", "Tools"],
        ["Unit", "Business rules", "Developers", ""],
        ["Integration", "Service contracts", "Developers", ""],
        ["System / E2E", "Key user journeys", "QA", ""],
        ["Performance", "Peak load", "QA", ""],
        ["UAT", "Acceptance", "Business", ""],
      ]),
      heading("4. Environments and data", 2),
      list("bullet", ["Environment: ", "Test data: ", "Accounts: "]),
      heading("5. Entry and exit criteria", 2),
      rows([["Entry", "Exit"], ["Build deployed to the test environment", "No open critical or high defects"], ["Test cases reviewed", "95 % of test cases passed"]]),
      heading("6. Schedule", 2),
      rows([["Activity", "Start", "End"], ["", "", ""]]),
      heading("7. Risks", 2),
      rows([["Risk", "Mitigation"], ["", ""]]),
      heading("8. Test cases", 2),
      hint("One page per test case under this page (New page › Test case), or the table below for short ones."),
      rows([["ID", "Title", "Priority", "Status"], ["TC-001", "", "High", "Not run"]]),
    ],
    level,
  );
}

/** One test case, numbered after the ones already in the note. */
export function testCasePage(number: string, now: Date, level = 0): DocPage {
  return recordPage(
    `${number}: What is being tested`,
    props(
      ["type", "text", "Test case"],
      ["priority", "text", "medium"],
      ["status", "text", "not run"],
      ["component", "text", ""],
      ["requirement", "text", ""],
      ["automated", "checkbox", false],
      ["author", "text", ""],
      ["created", "date", isoDate(now)],
    ),
    [
      hint("Status: not run · passed · failed · blocked. Priority: low · medium · high · critical."),
      heading("Objective", 2),
      paragraph("Verify that … ."),
      heading("Preconditions", 2),
      list("bullet", ["User is signed in as …", "Test data: …"]),
      heading("Steps", 2),
      rows([
        ["#", "Action", "Expected result"],
        ["1", "Open the … page", "The page shows …"],
        ["2", "Enter … and press Save", "A confirmation appears"],
        ["3", "", ""],
      ]),
      heading("Test data", 2),
      rows([["Field", "Value"], ["", ""]], "flat"),
      heading("Actual result", 2),
      hint("Filled in when run: what happened, with screenshots or logs."),
      heading("Run history", 2),
      rows([["Date", "Build", "Result", "Tester", "Defect"], ["", "", tag("Not run", "grey"), "", ""]]),
    ],
    level,
  );
}

/* ------------------------------------------------------------------ *
 * Operations and security
 * ------------------------------------------------------------------ */

function runbookPage(now: Date, level = 0): DocPage {
  return recordPage(
    "Runbook: Service name",
    props(["type", "text", "Runbook"], ["service", "text", ""], ["on-call", "text", ""], ["updated", "date", isoDate(now)]),
    [
      heading("Service at a glance", 2),
      rows([["", ""], ["What it does", ""], ["Dashboards", ""], ["Logs", ""], ["Dependencies", ""], ["Escalation", ""]], "flat"),
      heading("Alerts", 2),
      rows([["Alert", "Meaning", "First response"], ["HighErrorRate", "5xx above 2 % for 5 min", "Check the last deploy; roll back if it correlates"]]),
      heading("Common procedures", 2),
      heading("Restart the service", 3),
      code("kubectl rollout restart deployment/service-name -n production", "bash"),
      heading("Roll back a deploy", 3),
      list("ordered", ["Find the previous release: …", "Run: …", "Verify: …"]),
      heading("Escalation", 2),
      rows([["Level", "Who", "How"], ["1", "On-call engineer", "Pager"], ["2", "Team lead", "Phone"]]),
    ],
    level,
  );
}

function threatModelPage(now: Date, level = 0): DocPage {
  return recordPage(
    "Threat model: System name",
    props(["type", "text", "Threat model"], ["status", "text", "draft"], ["owner", "text", ""], ["updated", "date", isoDate(now)]),
    [
      heading("What are we building?", 2),
      hint("A data-flow diagram with trust boundaries (Insert › Diagram; zones make good boundaries)."),
      heading("Assets", 2),
      rows([["Asset", "Why it matters", "Classification"], ["Customer records", "Personal data", "Confidential"]]),
      heading("What can go wrong? (STRIDE)", 2),
      rows([
        ["Threat", "Category", "Where", "Likelihood", "Impact", "Mitigation", "Status"],
        ["Stolen session token", "Spoofing", "Web → API", "Medium", "High", "Short-lived tokens, rotation", tag("Open", "amber")],
        ["", "Tampering", "", "", "", "", ""],
        ["", "Repudiation", "", "", "", "", ""],
        ["", "Information disclosure", "", "", "", "", ""],
        ["", "Denial of service", "", "", "", "", ""],
        ["", "Elevation of privilege", "", "", "", "", ""],
      ]),
      heading("What are we going to do about it?", 2),
      todo([""]),
      heading("Did we do a good job?", 2),
      hint("Review date, reviewers, and what changed since the last review."),
    ],
    level,
  );
}

function releaseNotesPage(now: Date, level = 0): DocPage {
  return recordPage(
    "Release notes: v1.0.0",
    props(["type", "text", "Release notes"], ["version", "text", "1.0.0"], ["date", "date", isoDate(now)], ["status", "text", "Draft"]),
    [
      paragraph(`<span class="c-grey">${longDate(now)}</span>`),
      heading("Highlights", 2),
      hint("Two or three sentences a reader can stop after: what this release is about."),
      list("bullet", [""]),
      heading("New features", 2),
      list("bullet", [""]),
      heading("Improvements", 2),
      list("bullet", [""]),
      heading("Bug fixes", 2),
      rows([["Issue", "What was wrong", "Fix"], ["", "", ""]]),
      heading("Breaking changes", 2),
      hint("What stops working, and what to do instead. Delete this section if there are none."),
      list("bullet", [""]),
      heading("Deprecations", 2),
      list("bullet", [""]),
      heading("Upgrade steps", 2),
      hint("What someone upgrading must do, step by step."),
      list("ordered", [""]),
      heading("Known issues", 2),
      rows([["Issue", "Workaround", "Fixed in"], ["", "", ""]]),
      heading("Thanks", 2),
      paragraph(""),
    ],
    level,
  );
}

/* ------------------------------------------------------------------ *
 * The arc42 workspace: a directory of pages, one per section
 * ------------------------------------------------------------------ */

const ARC42_SECTIONS: [string, string][] = [
  ["1. Introduction and goals", "Requirements overview, top quality goals, stakeholders."],
  ["2. Constraints", "Technical, organisational and political constraints, and conventions."],
  ["3. Context and scope", "Business and technical context: the system as a black box among its neighbours."],
  ["4. Solution strategy", "The fundamental decisions and solution strategies that shape the architecture."],
  ["5. Building block view", "Static decomposition: white box of the system, then its building blocks."],
  ["6. Runtime view", "Important scenarios as sequences: how the building blocks cooperate."],
  ["7. Deployment view", "Infrastructure, environments, and the mapping of building blocks onto them."],
  ["8. Cross-cutting concepts", "Domain model, security, persistence, logging, error handling, UX patterns."],
  ["9. Architecture decisions", "The ADRs: one page each under this one."],
  ["10. Quality requirements", "Quality tree and quality scenarios."],
  ["11. Risks and technical debt", "Known risks and debt, ordered by priority."],
  ["12. Glossary", "The terms everyone must use the same way."],
];

function arc42Pages(now: Date): DocPage[] {
  const root = {
    ...recordPage(
      "Architecture documentation",
      props(["type", "text", "arc42"], ["system", "text", ""], ["version", "text", "0.1"], ["updated", "date", isoDate(now)]),
      [
        paragraph("Architecture documentation in the arc42 structure. Each section is a page below; open the arrow beside this directory in the sidebar."),
        hint("Fill the sections in any order. Sections 1, 3 and 4 give a reader the most for the least writing."),
      ],
    ),
    folderKind: "Architecture",
  };
  const sections = ARC42_SECTIONS.map(([title, about]) => page(title, [hint(about), paragraph("")], 1));
  // The decisions section starts with its first ADR inside it.
  const decisions = sections.findIndex((entry) => entry.title.startsWith("9."));
  sections.splice(decisions + 1, 0, adrPage("ADR-001", now, 2));
  return [root, ...sections];
}

/* ------------------------------------------------------------------ *
 * The registry entries
 * ------------------------------------------------------------------ */

export const ARCHITECTURE_TEMPLATES: NoteTemplate[] = [
  {
    id: "adr",
    name: "Architecture decision record",
    description: "An ADR in the MADR shape: context, drivers, options, outcome, consequences. Numbered for you.",
    icon: "lucide:gavel",
    category: "Architecture",
    keywords: ["adr", "decision", "architecture", "madr"],
    build: ({ now, into }) => {
      const number = nextNumber(into, "ADR");
      return { title: number, pages: [adrPage(number, now)] };
    },
  },
  {
    id: "hld",
    name: "High-level design (HLD)",
    description: "Context, quality attributes, building blocks, data, integration, deployment, security, risks.",
    icon: "lucide:layers",
    category: "Architecture",
    keywords: ["hld", "high level design", "solution architecture", "sad", "c4"],
    build: ({ now }) => ({ title: "High-level design", pages: [hldPage(now)] }),
  },
  {
    id: "lld",
    name: "Low-level design (LLD)",
    description: "One component in detail: structure, interfaces, data model, flows, errors, configuration.",
    icon: "lucide:component",
    category: "Architecture",
    keywords: ["lld", "low level design", "detailed design", "component"],
    build: ({ now }) => ({ title: "Low-level design", pages: [lldPage(now)] }),
  },
  {
    id: "arc42",
    name: "Architecture documentation (arc42)",
    description: "A directory with the twelve arc42 sections as pages, and ADR-001 under Decisions.",
    icon: "lucide:library",
    category: "Architecture",
    keywords: ["arc42", "architecture", "documentation", "sad", "workspace"],
    build: ({ now }) => ({ title: "Architecture documentation", pages: arc42Pages(now) }),
  },
  {
    id: "api-spec",
    name: "API specification",
    description: "Base URL and auth, endpoint table, request and response examples, errors, changelog.",
    icon: "lucide:webhook",
    category: "Architecture",
    keywords: ["api", "rest", "endpoint", "openapi", "contract"],
    build: ({ now }) => ({ title: "API specification", pages: [apiSpecPage(now)] }),
  },
  {
    id: "threat-model",
    name: "Threat model (STRIDE)",
    description: "Assets, a STRIDE table with mitigations, and the four threat-modelling questions.",
    icon: "lucide:shield-alert",
    category: "Architecture",
    keywords: ["security", "stride", "threat", "risk"],
    build: ({ now }) => ({ title: "Threat model", pages: [threatModelPage(now)] }),
  },
  {
    id: "brd",
    name: "Business requirements (BRD)",
    description: "Objectives with measures, scope, stakeholders, MoSCoW requirements, risks, cost and approval.",
    icon: "lucide:briefcase-business",
    category: "Engineering",
    keywords: ["brd", "business requirements", "requirements", "prd", "srs"],
    build: ({ now }) => ({ title: "Business requirements", pages: [brdPage(now)] }),
  },
  {
    id: "dod",
    name: "Definition of Done / Ready",
    description: "Checklists the team agrees on: code, tests, quality, docs and release; and when a story is ready.",
    icon: "lucide:list-checks",
    category: "Quality",
    keywords: ["dod", "dor", "definition of done", "definition of ready", "agile", "checklist"],
    build: ({ now }) => ({ title: "Definition of Done", pages: [dodPage(now)] }),
  },
  {
    id: "test-plan",
    name: "Test plan",
    description: "Objectives, scope, levels and tools, environments, entry and exit criteria, schedule, risks.",
    icon: "lucide:clipboard-list",
    category: "Quality",
    keywords: ["qa", "testing", "test strategy", "plan"],
    build: ({ now }) => ({ title: "Test plan", pages: [testPlanPage(now)] }),
  },
  {
    id: "test-case",
    name: "Test case",
    description: "Objective, preconditions, steps with expected results, test data and a run history. Numbered for you.",
    icon: "lucide:clipboard-check",
    category: "Quality",
    keywords: ["qa", "test", "tc", "scenario", "steps"],
    build: ({ now, into }) => {
      const number = nextNumber(into, "TC");
      return { title: number, pages: [testCasePage(number, now)] };
    },
  },
  {
    id: "runbook",
    name: "Runbook",
    description: "The service at a glance, what each alert means, common procedures and escalation.",
    icon: "lucide:life-buoy",
    category: "Engineering",
    keywords: ["ops", "on-call", "sre", "playbook", "operations"],
    build: ({ now }) => ({ title: "Runbook", pages: [runbookPage(now)] }),
  },
  {
    id: "release-notes",
    name: "Release notes",
    description: "A version's highlights, new features, improvements, fixes, breaking changes, upgrade steps and known issues.",
    icon: "lucide:package-check",
    category: "Engineering",
    keywords: ["changelog", "release", "version", "what's new"],
    build: ({ now }) => ({ title: "Release notes", pages: [releaseNotesPage(now)] }),
  },
];
