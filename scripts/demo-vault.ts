#!/usr/bin/env bun
/**
 * Writes a demo vault: realistic notes for screenshots and for trying the
 * app on something that looks like real work.
 *
 *   bun scripts/demo-vault.ts <folder> [--settings <dir>]   write the vault into <folder>
 *
 * `bun run e2e --seed demo` calls `writeDemoVault` on the throwaway
 * HOME before the app starts (and `bun run screenshots` uses that), so
 * the README screenshots show this content: the notes go in ~/Notes (the
 * vault folder, so the explorer shows notes only, not ~/Noter's drafts
 * and plugins folders), the app's settings in ~/Noter (the back end's
 * root folder, native/src/rpc/settings.rs).
 *
 * Every note is built with the app's own document builders (shared/document,
 * templatekit, kanban, project, diagram templates, comments) and written
 * with the app's serializer (`toHtml`), so it opens exactly like a note
 * the app saved. The company, people and systems are made up.
 *
 * Given a settings folder it also writes preferences.json there (light
 * theme, an author name, the vault folder, the welcome note already seen)
 * and session.json (the Payments platform note open on its overview).
 */
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fitCanvas, emptyDiagram } from "../src/shared/diagram";
import {
  baseBlock,
  canvasBlock,
  code,
  diagramBlock,
  embedBlock,
  emptyDoc,
  heading,
  list,
  newCanvasPage,
  newFolder,
  paragraph,
  quote,
  sequenceBlock,
  timeline,
  timelineBar,
  timelineRow,
} from "../src/shared/document";
import { addCard, addComment, boardBlock, newSubtask } from "../src/shared/kanban";
import { pageLinkHtml } from "../src/shared/links";
import { mentionHtml } from "../src/shared/mentions";
import { assignUids, emptyProject, makeResource, makeTask, schedule } from "../src/plugins/planner/project";
import { projectBlock } from "../src/plugins/planner/planblock";
import { newComment, newThread, replyTo, resolveThread, wrapRange } from "../src/shared/comments";
import { toHtml } from "../src/shared/serialize";
import { facts, isoDate, longDate, page, props, recordPage, rows, tag, todo } from "../src/shared/templatekit";
import { sequenceTemplate, template } from "../src/mainview/templates";
import type { Block, DocPage, NoterDoc, ProjectTask } from "../src/shared/types";

/* ------------------------------------------------------------------ *
 * Small helpers
 * ------------------------------------------------------------------ */

const DAY = 86_400_000;
const link = pageLinkHtml;
const at = (page: DocPage) => mentionHtml(page);

/** A day `days` before `now`, at a working hour. */
function daysAgo(now: Date, days: number, hour = 10): Date {
  const date = new Date(now.getTime() - days * DAY);
  date.setHours(hour, 17, 0, 0);
  return date;
}

/** A relative link to another note of the vault, `from` and `to` relative to the vault. */
function noteLink(from: string, to: string, page: DocPage | null, label: string): string {
  const up = from.split("/").length - 1;
  const rel = `${"../".repeat(up)}${to}`.split("/").map(encodeURIComponent).join("/");
  return `<a href="${rel}${page ? `#${page.id}` : ""}">${label}</a>`;
}

function folder(title: string, kind: string, level: number, blocks: Block[], properties = props()): DocPage {
  return { ...newFolder(title, kind, level), blocks, properties };
}

/** A review comment thread on characters `start`–`end` of a paragraph block's text. */
function comment(
  page: DocPage,
  block: Block & { html: string },
  quoteText: string,
  remarks: [author: string, text: string, when: Date][],
  resolvedBy?: [string, Date],
): void {
  const plain = block.html.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&");
  const start = plain.indexOf(quoteText);
  if (start < 0) throw new Error(`"${quoteText}" is not in the block`);
  const id = `th${Math.random().toString(36).slice(2, 9)}`;
  block.html = wrapRange(block.html, start, start + quoteText.length, id);
  const [first, ...rest] = remarks;
  let thread = newThread(id, { blockId: block.id, field: 0, start, end: start + quoteText.length, quote: quoteText },
    newComment(`cm${Math.random().toString(36).slice(2, 9)}`, first![0], first![1], first![2].toISOString()));
  for (const [author, text, when] of rest) thread = replyTo(thread, newComment(`cm${Math.random().toString(36).slice(2, 9)}`, author, text, when.toISOString()));
  if (resolvedBy) thread = resolveThread(thread, resolvedBy[0], resolvedBy[1].toISOString());
  page.threads = [...(page.threads ?? []), thread];
}

/* ------------------------------------------------------------------ *
 * Excalidraw scene: a whiteboard sketch
 * ------------------------------------------------------------------ */

let seed = 1000;
function element(type: string, x: number, y: number, width: number, height: number, extra: Record<string, unknown> = {}) {
  seed += 7;
  return {
    id: `ex${seed}`,
    type,
    x,
    y,
    width,
    height,
    angle: 0,
    strokeColor: "#1e1e1e",
    backgroundColor: "transparent",
    fillStyle: "solid",
    strokeWidth: 2,
    strokeStyle: "solid",
    roughness: 1,
    opacity: 100,
    groupIds: [],
    frameId: null,
    roundness: type === "rectangle" ? { type: 3 } : null,
    seed,
    version: 1,
    versionNonce: seed * 3,
    isDeleted: false,
    boundElements: null,
    updated: 1,
    link: null,
    locked: false,
    ...extra,
  };
}

function label(text: string, x: number, y: number, size = 20, colour = "#1e1e1e") {
  const lines = text.split("\n");
  const width = Math.max(...lines.map((line) => line.length)) * size * 0.55;
  const height = lines.length * size * 1.25;
  return element("text", x, y, width, height, {
    text,
    originalText: text,
    fontSize: size,
    fontFamily: 1,
    textAlign: "left",
    verticalAlign: "top",
    containerId: null,
    lineHeight: 1.25,
    autoResize: true,
    strokeColor: colour,
  });
}

function box(text: string, x: number, y: number, width: number, height: number, fill: string) {
  return [element("rectangle", x, y, width, height, { backgroundColor: fill }), label(text, x + 16, y + 14, 20)];
}

function arrow(x: number, y: number, dx: number, dy: number, colour = "#1e1e1e") {
  return element("arrow", x, y, Math.abs(dx), Math.abs(dy), {
    points: [[0, 0], [dx, dy]],
    strokeColor: colour,
    endArrowhead: "arrow",
    startArrowhead: null,
    lastCommittedPoint: null,
    startBinding: null,
    endBinding: null,
    roundness: { type: 2 },
  });
}

function whiteboard() {
  const elements = [
    label("Checkout v2: idea board", 40, 20, 32),
    ...box("Customer\ntaps Pay", 40, 110, 170, 90, "#ffec99"),
    arrow(215, 155, 110, 0),
    ...box("Checkout API\nidempotency key", 330, 110, 220, 90, "#a5d8ff"),
    arrow(555, 155, 110, 0),
    ...box("Payment\nprovider", 670, 110, 170, 90, "#d0bfff"),
    arrow(440, 205, 0, 110),
    ...box("Ledger\npost entries", 340, 320, 200, 90, "#b2f2bb"),
    arrow(545, 365, 120, 0, "#e03131"),
    ...box("Webhook\nretries", 670, 320, 170, 90, "#ffc9c9"),
    element("ellipse", 60, 300, 210, 130, { backgroundColor: "#fff3bf", strokeStyle: "dashed" }),
    label("Open question:\nrefund before\nsettlement?", 90, 325, 18, "#e8590c"),
    label("p95 < 300 ms end to end", 330, 450, 18, "#1971c2"),
  ];
  return { elements, appState: { viewBackgroundColor: "#ffffff" }, files: {} };
}

/* ------------------------------------------------------------------ *
 * The project note: Payments platform
 * ------------------------------------------------------------------ */

const PROJECT_FILE = "Projects/Payments platform.noter.html";
const JOURNAL_FILE = "Journal.noter.html";
const TEAM_FILE = "Team/Payments team.noter.html";
const REVIEW_FILE = "Meetings/Architecture review.noter.html";
const RETRO_FILE = "Meetings/Sprint 42 retro.noter.html";
const GLOSSARY_FILE = "Reference/Glossary.noter.html";
const ONCALL_FILE = "Reference/On-call handbook.noter.html";
const NOTER_FILE = "Projects/Noter.noter.html";

interface People {
  maya: DocPage;
  tomas: DocPage;
  priya: DocPage;
  jonas: DocPage;
}

function teamNote(now: Date): { doc: NoterDoc; people: People } {
  const doc = emptyDoc("Payments team");
  const person = (name: string, role: string, focus: string, tags: string[]) =>
    recordPage(name, props(["role", "text", role], ["team", "text", "Payments"], ["tags", "list", tags]), [
      paragraph(`${role}. Focus: ${focus}.`),
      heading("Working with me", 2),
      list("bullet", ["Prefers written proposals before meetings", "Async review within a day", "Office hours on Thursdays"]),
    ], 1);
  const maya = person("Maya Chen", "Engineering manager", "delivery, hiring, the quarterly plan", ["people", "lead"]);
  const tomas = person("Tomás Ortega", "Staff engineer", "checkout architecture and API design", ["people", "architecture"]);
  const priya = person("Priya Nair", "Senior engineer", "ledger, reconciliation and data quality", ["people", "ledger"]);
  const jonas = person("Jonas Berg", "QA lead", "test strategy, release readiness", ["people", "qa"]);
  const overview = folder("Payments team", "Team", 0, [
    paragraph(`We own checkout, the ledger and payouts. Ask in #payments-eng or ping the on-call. Rota and escalation live in the ${noteLink(TEAM_FILE, ONCALL_FILE, null, "On-call handbook")}.`),
    baseBlock({ title: "People", columns: ["title", "role", "tags"] }),
  ]);
  doc.pages = [overview, maya, tomas, priya, jonas];
  void now;
  return { doc, people: { maya, tomas, priya, jonas } };
}

interface Project {
  doc: NoterDoc;
  overview: DocPage;
  checkoutHld: DocPage;
  checkoutLld: DocPage;
  ledgerHld: DocPage;
  brd: DocPage;
  board: DocPage;
  plan: DocPage;
  adrs: DocPage[];
  testPlan: DocPage;
}

function projectNote(now: Date, people: People): Project {
  const doc = emptyDoc("Payments platform");
  doc.print = { ...doc.print, headerLeft: "Payments platform", headerRight: "Internal", accent: "#4f46e5" };
  const team = (p: DocPage) => noteLink(PROJECT_FILE, TEAM_FILE, p, `@${p.title}`);
  // Pages are made first, filled in below once every page has an id to link to.
  const overview = folder("Payments platform", "Project", 0, []);
  const checkout = folder("Checkout", "Module", 1, []);
  const checkoutHld = recordPage("Checkout HLD", props(["type", "text", "HLD"], ["status", "text", "in review"], ["owner", "text", "Tomás Ortega"], ["version", "text", "0.4"], ["tags", "list", ["architecture", "checkout"]]), [], 2);
  const checkoutLld = recordPage("Checkout LLD", props(["type", "text", "LLD"], ["status", "text", "draft"], ["owner", "text", "Tomás Ortega"], ["tags", "list", ["architecture", "checkout"]]), [], 2);
  const board = page("Release board", [], 2);
  const ledger = folder("Ledger", "Module", 1, []);
  const ledgerHld = recordPage("Ledger design", props(["type", "text", "HLD"], ["status", "text", "approved"], ["owner", "text", "Priya Nair"], ["tags", "list", ["architecture", "ledger"]]), [], 2);
  const recon = page("Reconciliation runbook", [], 2);
  const decisions = folder("Decisions", "Folder", 1, []);
  const brd = recordPage("Requirements (BRD)", props(["type", "text", "BRD"], ["status", "text", "in review"], ["owner", "text", "Maya Chen"], ["tags", "list", ["requirements"]]), [], 1);
  const testPlan = recordPage("Test plan", props(["type", "text", "Test plan"], ["status", "text", "active"], ["owner", "text", "Jonas Berg"], ["tags", "list", ["qa", "release/1.4"]]), [], 1);
  const plan = page("Project plan", [], 1);
  plan.orientation = "landscape";
  const sketch = newCanvasPage("Idea board", 1);

  const adr = (n: number, title: string, status: string, days: number, deciders: string[], context: string, decision: string, links: string) =>
    recordPage(`ADR-${String(n).padStart(3, "0")}: ${title}`,
      props(["type", "text", "ADR"], ["status", "text", status], ["date", "date", isoDate(daysAgo(now, days))], ["deciders", "list", deciders], ["tags", "list", ["adr"]]),
      [
        heading("Context", 2),
        paragraph(context),
        heading("Decision", 2),
        paragraph(decision),
        heading("Consequences", 3),
        rows([["Impact", "Consequence"], [tag("Good", "green"), "Fewer moving parts on the payment path"], [tag("Bad", "red"), "One more thing to monitor"], [tag("Neutral", "grey"), "The team learns a new library"]]),
        paragraph(links),
      ], 2);
  const adrs = [
    adr(1, "Idempotency keys on every write", "accepted", 120, ["Tomás Ortega", "Priya Nair"],
      "Clients retry on timeouts, and a retried charge must never charge twice.",
      "Every POST takes an <code>Idempotency-Key</code> header; the API stores the first response for 24 hours and replays it.", `See ${link(checkoutHld)} and ${link(checkoutLld)}. #payments`),
    adr(2, "Double-entry ledger in PostgreSQL", "accepted", 96, ["Priya Nair", "Maya Chen"],
      "Balances drift when each service keeps its own totals.",
      "One append-only <b>journal</b> of balanced entries; balances are views over it.", `Detailed in ${link(ledgerHld)}. #ledger`),
    adr(3, "Outbox for payment events", "accepted", 70, ["Tomás Ortega"],
      "Events were lost when the broker was down during a commit.",
      "Write events to an outbox table in the same transaction; a relay publishes them.", `Applies to ${link(checkoutLld)} and ${link(ledgerHld)}.`),
    adr(4, "Card vault through the provider", "proposed", 21, ["Maya Chen", "Tomás Ortega"],
      "Storing card numbers would put the whole platform in PCI scope.",
      "Use the provider's hosted fields and keep only tokens. #pci", `Raised in ${noteLink(PROJECT_FILE, REVIEW_FILE, null, "the architecture review")}.`),
    adr(5, "Retry webhooks with exponential back-off", "proposed", 9, ["Priya Nair"],
      "Merchants miss webhooks during deploys.",
      "Retry for 72 hours with exponential back-off and a dead-letter queue.", `Tracked on the ${link(board)}.`),
    adr(6, "Synchronous fraud check", "superseded", 150, ["Tomás Ortega"],
      "The first design called the fraud service inline.",
      "Superseded by an asynchronous score with a hold window.", `See ${link(checkoutHld)}.`),
  ];

  /* ADR-004, written out: the README's first picture -------------- */
  {
    const vault = adrs[3]!;
    const context = paragraph("Today the checkout API receives full card numbers. That puts every service, log and backup that touches them in PCI DSS scope: a yearly audit of the whole platform, and the risk that one stray log line leaks a card.");
    const decision = paragraph(`Use the provider's <b>hosted fields</b>: the card form is served by the provider inside our page, the shopper's card goes straight to them, and we keep only a <code>card_token</code>. Refunds and repeat payments use the token. Owner ${team(people.maya)}.`);
    const flow = code(`sequenceDiagram
  participant S as Shopper
  participant W as Checkout web
  participant P as Card provider
  participant A as Checkout API
  S->>W: Enter card in hosted fields
  W->>P: Card number (never touches us)
  P-->>W: card_token
  W->>A: Pay with card_token
  A->>P: Authorise token
  P-->>A: approved`, "mermaid");
    (flow as { hideSource?: boolean }).hideSource = true;
    const options = list("bullet", ["<b>Hosted fields from the provider</b>: chosen, smallest PCI scope", "Our own vault: full control, PCI level 1 audits every year", "Redirect to the provider's page: simplest, but shoppers leave the checkout"]);
    vault.blocks = [
      heading("Context", 2),
      context,
      heading("Decision", 2),
      decision,
      heading("How a card flows", 3),
      flow,
      heading("Options considered", 2),
      options,
      heading("Consequences", 2),
      rows([["Impact", "Consequence"], [tag("Good", "green"), "PCI scope shrinks to the checkout page (SAQ A)"], [tag("Bad", "red"), "Wallets wait for the provider's hosted fields"], [tag("Neutral", "grey"), "Card data migration with the provider's import tool"]]),
      paragraph(`Raised in ${noteLink(PROJECT_FILE, REVIEW_FILE, null, "the architecture review")}. Related: ${link(adrs[0]!)}, ${link(checkoutHld)}. #pci`),
    ];
    comment(vault, context, "a yearly audit of the whole platform", [
      ["Jonas Berg", "Do we have the auditor's quote? It would make the cost argument concrete.", daysAgo(now, 2, 10)],
      ["Maya Chen", "About 40k a year for the full platform, under 5k for SAQ A. Adding it to the appendix.", daysAgo(now, 2, 13)],
    ]);
    comment(vault, decision, "hosted fields", [
      ["Tomás Ortega", "Hosted fields add ~120 ms to the first render. Still inside the 300 ms budget, but worth a load test.", daysAgo(now, 1, 15)],
    ]);
  }

  /* Overview ------------------------------------------------------- */  /* Overview ------------------------------------------------------- */
  const goals = paragraph(`Replace the legacy payment gateway with a platform we own: one ${link(checkout)} that takes cards and wallets, a double-entry ${link(ledger)}, and payouts to merchants. Owner ${team(people.maya)}; architecture ${team(people.tomas)}. #payments #roadmap`);
  overview.blocks = [
    goals,
    heading("Status", 2),
    rows([
      ["Workstream", "Owner", "Status", "Next"],
      [link(checkout), "Tomás", tag("On track", "green"), link(checkoutHld)],
      [link(ledger), "Priya", tag("At risk", "orange"), link(recon)],
      [link(testPlan), "Jonas", tag("In progress", "blue"), link(board)],
      [link(decisions), "Maya", tag("2 open", "purple"), link(adrs[3]!)],
    ]),
    heading("Milestones", 2),
    (() => {
      const block = timeline(["Oct", "Nov", "Dec", "Jan", "Feb", "Mar"]);
      block.rows = [
        timelineRow("Discovery", [timelineBar("Research", 0, 1, "#a78bfa")]),
        timelineRow("Checkout", [timelineBar("Build", 1, 3, "#60a5fa"), timelineBar("Pilot", 3, 4, "#34d399")]),
        timelineRow("Ledger", [timelineBar("Model", 1, 2, "#f59e0b"), timelineBar("Migrate", 2, 5, "#f97316")]),
        timelineRow("Launch", [timelineBar("GA", 5, 6, "#ef4444")]),
      ];
      block.marker = 2.5;
      return block;
    })(),
    heading("This week", 2),
    (() => {
      const block = todo([`Sign off the ${link(brd)}`, `Decide ${link(adrs[3]!)}`, "Load test the checkout API at 2× peak", `Dry-run the ${link(recon)}`]);
      (block as { items: { done: boolean }[] }).items[0]!.done = true;
      (block as { items: { done: boolean }[] }).items[2]!.done = true;
      return block;
    })(),
    quote("If a customer presses Pay twice, they pay once. Everything else follows from that.", "Tomás, kickoff"),
  ];

  // Filled in after the HLD, so the embed can point at its quality table.

  /* Checkout HLD --------------------------------------------------- */
  const cloud = emptyDiagram();
  cloud.elements = template("cloud");
  fitCanvas(cloud);
  let quality: Block | null = null;
  checkoutHld.blocks = [
    heading("1. Context", 2),
    paragraph(`Checkout is the only path money takes into the platform. It must survive retries, provider outages and duplicate webhooks. Requirements come from the ${link(brd)}; the key decision is ${link(adrs[0]!)}. #architecture`),
    heading("2. System context (C4)", 2),
    code(`workspace "Payments" {
  model {
    shopper = person "Shopper" "Buys from a merchant"
    merchant = person "Merchant" "Sells and gets paid out"
    payments = softwareSystem "Payments platform" {
      web = container "Checkout web" "Hosted payment page" "TypeScript"
      api = container "Checkout API" "Orders, idempotency" "Go"
      ledger = container "Ledger" "Double-entry journal" "Go"
      db = container "Payments DB" "Orders and journal" "PostgreSQL" "Database"
    }
    psp = softwareSystem "Card provider" "Authorises cards" "External"
    shopper -> web "Pays" "HTTPS"
    web -> api "Creates orders" "JSON/HTTPS"
    api -> psp "Authorises" "HTTPS"
    api -> ledger "Posts entries" "gRPC"
    ledger -> db "Writes" "SQL"
    merchant -> payments "Views payouts"
  }
  views {
    container payments "containers" {
      include *
      autoLayout lr
    }
  }
}`, "structurizr"),
    heading("3. Order flow", 2),
    code(`flowchart LR
  A[Shopper taps Pay] --> B{Key seen before?}
  B -- yes --> C[Replay stored response]
  B -- no --> D[Create order]
  D --> E[Authorise with provider]
  E -->|approved| F[Post to ledger]
  E -->|declined| G[Return decline]
  F --> H[Emit OrderPaid via outbox]`, "mermaid"),
    heading("4. Deployment", 2),
    diagramBlock(cloud, "Checkout in the cloud region: edge, API, workers and data"),
    heading("5. Quality attributes", 2),
    (quality = rows([
      ["Attribute", "Target", "How it is met"],
      ["Availability", "99.95 % monthly", "Two zones, provider fail-over"],
      ["Latency", "p95 < 300 ms", "No synchronous fraud call (" + link(adrs[5]!) + ")"],
      ["Correctness", "No double charge", link(adrs[0]!)],
      ["Security", "PCI SAQ A", link(adrs[3]!)],
    ])),
    heading("6. Risks", 2),
    rows([["Risk", "Likelihood", "Impact", "Mitigation"], ["Provider outage", tag("Medium", "orange"), tag("High", "red"), "Second provider behind a flag"], ["Webhook storms", tag("Low", "green"), tag("Medium", "orange"), link(adrs[4]!)]]),
  ];

  checkout.blocks = [
    paragraph(`Checkout takes a basket and a payment method and returns an order. Design in ${link(checkoutHld)} and ${link(checkoutLld)}; work on the ${link(board)}. #checkout`),
    heading("Targets", 2),
    paragraph(`Embedded live from the ${link(checkoutHld)}:`),
    embedBlock(checkoutHld.id, quality!.id),
  ];

  /* Checkout LLD --------------------------------------------------- */
  const seq = sequenceTemplate("order");
  const names = ["Shopper", "Checkout API", "Payments DB", "Worker"];
  seq.actors.forEach((actor, i) => (actor.name = names[i] ?? actor.name));
  checkoutLld.blocks = [
    paragraph(`The API in detail. Owner ${team(people.tomas)}; reviewed against the ${link(checkoutHld)}. #checkout`),
    heading("Request handling", 2),
    code(`export async function createOrder(req: Request, db: Db): Promise<Response> {
  const key = req.headers.get("Idempotency-Key");
  if (!key) return problem(400, "Idempotency-Key is required");

  const seen = await db.responses.find(key);
  if (seen) return replay(seen); // ADR-001: same key, same answer

  return db.transaction(async (tx) => {
    const order = await tx.orders.insert(await req.json());
    await tx.outbox.add({ type: "OrderCreated", orderId: order.id });
    const response = json(201, order);
    await tx.responses.save(key, response, { ttlHours: 24 });
    return response;
  });
}`, "typescript"),
    heading("Sequence", 2),
    sequenceBlock(seq, "Write path: store the order, hand the rest to a worker"),
    heading("Payment states", 2),
    code(`stateDiagram-v2
  [*] --> Created
  Created --> Authorised: provider approves
  Created --> Declined: provider declines
  Authorised --> Captured: capture
  Authorised --> Voided: void within 7 days
  Captured --> Refunded: refund
  Captured --> [*]`, "mermaid"),
    heading("API", 2),
    rows([["Method", "Path", "Purpose"], ["<code>POST</code>", "<code>/v1/orders</code>", "Create an order (idempotent)"], ["<code>POST</code>", "<code>/v1/orders/{id}/capture</code>", "Capture an authorised order"], ["<code>POST</code>", "<code>/v1/refunds</code>", "Refund all or part of a capture"]]),
  ];

  /* Release board (Kanban) ---------------------------------------- */
  const kanban = boardBlock("Release 1.4", ["Backlog", "In progress", "Review", "Done"]);
  const card = (column: number, title: string, labels: string[], deadline: number | null = null) => {
    const c = addCard(kanban, kanban.columns[column]!.id, title);
    c.labels = labels;
    c.deadline = deadline === null ? null : isoDate(daysAgo(now, -deadline));
    return c;
  };
  card(0, "Apple Pay on the hosted page", ["Checkout"], 30);
  card(0, "Payout statements as PDF", ["Ledger"]);
  card(0, "Dead-letter queue dashboard", ["Ops"], 21);
  const keys = card(1, "Idempotency keys for refunds @Checkout LLD", ["Checkout", "API"], 4);
  keys.description = `<p>Refunds must replay like orders do (${link(adrs[0]!)}). Store the response with the key for 24 hours.</p>`;
  keys.subtasks = [newSubtask("Store refund responses", true), newSubtask("Replay on a repeated key", true), newSubtask("Expire after 24 hours"), newSubtask("Contract test in the test plan")];
  addComment(keys.comments, "Do we key on merchant + key, or key alone?", daysAgo(now, 2, 11).toISOString(), "Priya Nair");
  addComment(keys.comments, "Merchant + key: two merchants can pick the same key.", daysAgo(now, 2, 14).toISOString(), "Tomás Ortega");
  card(1, "Ledger: post captures in one transaction", ["Ledger"], 6).subtasks = [newSubtask("Journal schema", true), newSubtask("Balance view"), newSubtask("Backfill")];
  card(1, "Webhook retries with back-off", ["API"], 10);
  card(2, "Decline codes mapped to messages", ["Checkout", "UX"], 1).subtasks = [newSubtask("Copy reviewed", true), newSubtask("Translations", true)];
  card(2, "Load test at 2× peak", ["QA"], 2);
  card(3, "Hosted payment page v1", ["Checkout"]);
  card(3, "Outbox relay", ["Platform"]);
  card(3, "Provider sandbox wired up", ["API"]);
  board.blocks = [paragraph(`What ships in release 1.4. Scope from the ${link(brd)}; readiness in the ${link(testPlan)}. #release/1.4`), kanban];

  /* Ledger --------------------------------------------------------- */
  const erd = emptyDiagram();
  erd.elements = template("erd");
  fitCanvas(erd);
  ledger.blocks = [paragraph(`The source of truth for money: every movement is a balanced journal entry (${link(adrs[1]!)}). Owner ${team(people.priya)}. #ledger`)];
  ledgerHld.blocks = [
    paragraph(`How balances are kept. Decision: ${link(adrs[1]!)}; events go out through the outbox (${link(adrs[2]!)}). #ledger #architecture`),
    heading("Data model", 2),
    diagramBlock(erd, "Accounts, journal entries and postings"),
    heading("Posting a capture", 2),
    code(`BEGIN;
INSERT INTO journal_entries (id, kind, created_at)
VALUES ($1, 'capture', now());

INSERT INTO postings (entry_id, account, amount_minor, currency) VALUES
  ($1, 'merchant:' || $2, $3, $4),     -- credit the merchant
  ($1, 'clearing:provider', -$3, $4);  -- debit provider clearing

-- every entry balances to zero per currency
SELECT assert_balanced($1);
COMMIT;`, "sql"),
    heading("Reconciliation", 2),
    code(`sequenceDiagram
  participant P as Provider
  participant R as Recon job
  participant L as Ledger
  P->>R: Settlement file (daily)
  R->>L: Fetch captures for the day
  R->>R: Match by provider reference
  R-->>L: Post differences to suspense
  Note over R,L: Alerts when suspense > 0.01 %`, "mermaid"),
  ];
  recon.blocks = [
    paragraph(`When the daily settlement does not match the ${link(ledgerHld)}. On call: see the ${noteLink(PROJECT_FILE, ONCALL_FILE, null, "On-call handbook")}. #runbook #ledger`),
    heading("Steps", 2),
    list("ordered", ["Open the suspense account dashboard", "Group differences by provider reference", "Re-run the match for the day with <code>recon --day</code>", "Post corrections as a reviewed journal entry", "Write up anything over €1,000 in the incident log"]),
    code("recon --day 2026-12-16 --provider acme --dry-run\nrecon --day 2026-12-16 --provider acme --post", "bash"),
  ];

  /* Decisions (Bases ADR index) ------------------------------------ */
  decisions.blocks = [
    paragraph("Every architecture decision record of the platform, grouped by status. Add one with + › From a template › Architecture decision record. #adr"),
    baseBlock({ title: "Decision log", groupBy: "status", columns: ["title", "status", "date", "deciders"], sort: [{ key: "date", dir: "desc" }] }),
  ];

  /* BRD with review comments ---------------------------------------- */
  const purpose = paragraph("Merchants lose about 3 % of orders to failed or duplicated payments. This release lets shoppers pay by card or wallet on a hosted page, with no double charges and refunds within one business day.");
  const scopeText = paragraph("In scope: cards, Apple Pay and Google Pay, full and partial refunds, payouts every weekday. Out of scope: bank transfers, crypto, marketplaces with split payouts.");
  const nfr = paragraph("The checkout must answer within 300 ms at the 95th percentile and stay available 99.95 % of the month.");
  brd.blocks = [
    heading("Purpose", 2),
    purpose,
    heading("Scope", 2),
    scopeText,
    heading("Requirements", 2),
    rows([
      ["ID", "Requirement", "Priority"],
      ["BR-1", "A repeated Pay never charges twice", tag("Must", "red")],
      ["BR-2", "Partial refunds from the merchant dashboard", tag("Must", "red")],
      ["BR-3", "Wallets (Apple Pay, Google Pay)", tag("Should", "orange")],
      ["BR-4", "Payout statements as PDF", tag("Could", "blue")],
    ]),
    heading("Quality", 2),
    nfr,
    paragraph(`Designs: ${link(checkoutHld)}, ${link(ledgerHld)}. Sign-off: ${team(people.maya)}, ${team(people.jonas)}.`),
  ];
  comment(brd, purpose, "about 3 % of orders", [
    ["Jonas Berg", "Where does 3 % come from? Can we link the dashboard?", daysAgo(now, 3, 9)],
    ["Maya Chen", "Q3 support tickets plus provider reports. I'll add the link.", daysAgo(now, 3, 11)],
  ]);
  comment(brd, scopeText, "Apple Pay and Google Pay", [
    ["Tomás Ortega", "Wallets need the provider's hosted fields first, see ADR-004. Can they move to 1.5?", daysAgo(now, 2, 15)],
  ]);
  comment(brd, nfr, "300 ms at the 95th percentile", [
    ["Priya Nair", "Measured from the edge or from the API? The provider alone is ~180 ms.", daysAgo(now, 6, 10)],
    ["Tomás Ortega", "From the API, provider excluded. Clarified in the HLD.", daysAgo(now, 5, 16)],
  ], ["Maya Chen", daysAgo(now, 5, 17)]);

  /* Test plan ------------------------------------------------------- */
  testPlan.blocks = [
    paragraph(`How we know release 1.4 is ready. Owner ${team(people.jonas)}. Scope from the ${link(brd)}. #qa #release/1.4`),
    heading("Strategy", 2),
    rows([["Level", "What", "Where"], ["Unit", "Ledger posting rules, idempotency store", "CI"], ["Contract", "Checkout API against the provider sandbox", "CI, nightly"], ["End to end", "Hosted page in three browsers", "Staging"], ["Load", "2× peak for 30 minutes", "Staging"]]),
    heading("Test cases", 2),
    rows([
      ["ID", "Case", "Expected", "Result"],
      ["TC-01", "Pay twice with the same key", "One charge, same response", tag("Pass", "green")],
      ["TC-02", "Provider times out, client retries", "One charge", tag("Pass", "green")],
      ["TC-03", "Partial refund then full refund", "Refund capped at the capture", tag("Fail", "red")],
      ["TC-04", "Webhook delivered three times", "Ledger posts once", tag("Not run", "grey")],
    ]),
    heading("Exit criteria", 2),
    todo(["All Must requirements pass", "No open severity 1 or 2 bugs", "Load test within the latency budget"]),
  ];

  /* Project plan (Gantt) -------------------------------------------- */
  const start = isoDate(daysAgo(now, 45));
  const project = emptyProject("Payments platform 1.4", start);
  const res = ["Maya Chen", "Tomás Ortega", "Priya Nair", "Jonas Berg"].map((name) => makeResource({ name }));
  project.resources = res;
  const t = (name: string, level: number, duration: number, percent: number, who: number | null, extra: Partial<ProjectTask> = {}) =>
    makeTask({ name, level, duration, start, percent, assignments: who === null ? [] : [{ resourceId: res[who]!.id, units: 1 }], ...extra });
  const discovery = t("Discovery", 1, 0, 100, null);
  const research = t("Merchant interviews", 2, 8, 100, 0);
  const brdTask = t("Requirements sign-off", 2, 4, 100, 0);
  const build = t("Build", 1, 0, 60, null);
  const api = t("Checkout API", 2, 20, 80, 1);
  const ledgerTask = t("Ledger and outbox", 2, 18, 55, 2);
  const page_ = t("Hosted payment page", 2, 12, 40, 1);
  const verify = t("Verify", 1, 0, 10, null);
  const tests = t("Contract and E2E tests", 2, 10, 20, 3);
  const load = t("Load test", 2, 3, 0, 3);
  const pilot = t("Pilot with three merchants", 2, 10, 0, 0);
  const ga = t("General availability", 1, 0, 0, null, { milestone: true });
  brdTask.links = [{ taskId: research.id, type: "FS", lag: 0 }];
  api.links = [{ taskId: brdTask.id, type: "FS", lag: 0 }];
  ledgerTask.links = [{ taskId: brdTask.id, type: "FS", lag: 2 }];
  page_.links = [{ taskId: api.id, type: "SS", lag: 8 }];
  tests.links = [{ taskId: api.id, type: "FS", lag: 0 }];
  load.links = [{ taskId: tests.id, type: "SS", lag: 5 }];
  pilot.links = [{ taskId: tests.id, type: "FS", lag: 0 }, { taskId: ledgerTask.id, type: "FS", lag: 0 }];
  ga.links = [{ taskId: pilot.id, type: "FS", lag: 0 }];
  project.tasks = [discovery, research, brdTask, build, api, ledgerTask, page_, verify, tests, load, pilot, ga];
  project.statusDate = isoDate(now);
  assignUids(project);
  schedule(project);
  plan.blocks = [paragraph(`The plan to general availability. Open it in the planner for the task sheet, resources and the critical path. Board: ${link(board)}.`), projectBlock(project, "Release 1.4 to general availability")];

  /* Idea board (Excalidraw) ----------------------------------------- */
  sketch.blocks = [canvasBlock(whiteboard(), "Checkout v2 sketch from the design jam")];

  doc.pages = [overview, checkout, checkoutHld, checkoutLld, board, ledger, ledgerHld, recon, decisions, ...adrs, brd, testPlan, plan, sketch];
  return { doc, overview, checkoutHld, checkoutLld, ledgerHld, brd, board, plan, adrs, testPlan };
}

/* ------------------------------------------------------------------ *
 * Other notes: journal, meetings, reference
 * ------------------------------------------------------------------ */

function journalNote(now: Date, project: Project): NoterDoc {
  const doc = emptyDoc("Journal");
  const p = (target: DocPage, label = target.title) => noteLink(JOURNAL_FILE, PROJECT_FILE, target, label);
  const entries: DocPage[] = [];
  const logs = [
    [`Reviewed the ${p(project.checkoutHld)}; asked for the latency budget to exclude the provider.`, "#architecture"],
    [`Pairing with Priya on ${p(project.ledgerHld, "the ledger model")}. Postings now balance per currency.`, "#ledger"],
    [`Load test at 2× peak: p95 at 240 ms. Good news for the ${p(project.testPlan)}.`, "#qa"],
    [`Wrote up ${p(project.adrs[4]!)}. Need Tomás's view on the dead-letter queue.`, "#adr"],
    [`Merchant call: refunds within a day matter more than wallets. Fed back into the ${p(project.brd)}.`, "#requirements"],
    [`Sprint planning: moved two cards on the ${p(project.board)}; refunds keyed by merchant + key.`, "#planning"],
  ];
  let n = 0;
  for (let days = 60; days >= 0; days--) {
    const date = daysAgo(now, days, 9);
    const weekday = date.getDay();
    if (weekday === 0 || weekday === 6) continue;
    // Not every day: a realistic, uneven streak.
    if (days > 3 && (days * 7) % 5 === 0) continue;
    const [text, tagText] = logs[n++ % logs.length]!;
    const focus = todo(["Review open PRs", "Answer the BRD comments", "1:1 with Jonas"]);
    (focus as { items: { done: boolean }[] }).items.forEach((item, i) => (item.done = days > 0 || i === 0));
    entries.push(recordPage(isoDate(date), props(["date", "date", isoDate(date)]), [
      paragraph(`<span class="c-grey">${longDate(date)}</span>`),
      heading("Focus", 2),
      focus,
      heading("Log", 2),
      paragraph(`${text} ${tagText}`),
    ]));
  }
  doc.pages = entries.reverse();
  return doc;
}

function reviewNote(now: Date, project: Project, people: People): NoterDoc {
  const doc = emptyDoc("Architecture review");
  const p = (target: DocPage) => noteLink(REVIEW_FILE, PROJECT_FILE, target, target.title);
  const who = (target: DocPage) => noteLink(REVIEW_FILE, TEAM_FILE, target, `@${target.title}`);
  doc.pages = [
    recordPage(`Architecture review ${isoDate(daysAgo(now, 7))}`, props(["type", "text", "Meeting"], ["date", "date", isoDate(daysAgo(now, 7))], ["attendees", "list", ["Maya Chen", "Tomás Ortega", "Priya Nair", "Jonas Berg"]], ["tags", "list", ["meeting", "architecture"]]), [
      heading("Agenda", 2),
      list("ordered", [`${p(project.checkoutHld)} walkthrough`, `${p(project.adrs[3]!)}`, "Webhook retries"]),
      heading("Notes", 2),
      paragraph(`${who(people.tomas)} walked through the order flow. Agreed the fraud check stays asynchronous. ${who(people.priya)} flagged that reconciliation needs the provider reference on every posting.`),
      heading("Actions", 2),
      todo([`${who(people.tomas)} update the C4 view`, `${who(people.maya)} take ${p(project.adrs[3]!)} to security`, `${who(people.jonas)} add webhook cases to the ${p(project.testPlan)}`]),
    ]),
  ];
  return doc;
}

function retroNote(now: Date, project: Project): NoterDoc {
  const doc = emptyDoc("Sprint 42 retro");
  const p = (target: DocPage) => noteLink(RETRO_FILE, PROJECT_FILE, target, target.title);
  doc.pages = [
    recordPage("Sprint 42 retro", props(["type", "text", "Retro"], ["date", "date", isoDate(daysAgo(now, 4))], ["tags", "list", ["meeting", "retro"]]), [
      rows([["Went well", "To improve", "Actions"], ["Outbox relay shipped early", "Flaky contract tests", "Quarantine flaky tests in CI"], ["Pairing on the ledger", "Late requirement changes", `Freeze scope in the ${p(project.brd)}`]]),
      paragraph(`Board: ${p(project.board)}. #retro`),
    ]),
  ];
  return doc;
}

function glossaryNote(project: Project): NoterDoc {
  const doc = emptyDoc("Glossary");
  const p = (target: DocPage) => noteLink(GLOSSARY_FILE, PROJECT_FILE, target, target.title);
  doc.pages = [
    page("Glossary", [
      rows([
        ["Term", "Meaning"],
        ["Authorisation", "The provider reserves the amount on the card."],
        ["Capture", "The reserved amount is actually taken."],
        ["Idempotency key", `A client-chosen key that makes a retried request safe. See ${p(project.adrs[0]!)}.`],
        ["Journal entry", `A balanced set of postings in the ${p(project.ledgerHld)}.`],
        ["Settlement", "The provider pays out what was captured, usually a day later."],
      ], "flat"),
      paragraph("#reference"),
    ]),
  ];
  return doc;
}

function oncallNote(project: Project, people: People): NoterDoc {
  const doc = emptyDoc("On-call handbook");
  const p = (target: DocPage) => noteLink(ONCALL_FILE, PROJECT_FILE, target, target.title);
  const who = (target: DocPage) => noteLink(ONCALL_FILE, TEAM_FILE, target, `@${target.title}`);
  doc.pages = [
    page("On-call handbook", [
      paragraph(`First responder for checkout and the ledger. Escalate to ${who(people.tomas)} (checkout) or ${who(people.priya)} (ledger). #runbook #oncall`),
      heading("Alerts", 2),
      rows([["Alert", "Meaning", "First step"], ["CheckoutP95High", "Latency over budget", "Check the provider status page"], ["SuspenseNonZero", "Reconciliation found differences", p(project.adrs[1]!)], ["WebhookDLQ", "Webhooks giving up", p(project.adrs[4]!)]]),
      heading("Useful commands", 2),
      code("kubectl -n payments get pods\nkubectl -n payments logs deploy/checkout-api --since=15m | grep -i error", "bash"),
    ]),
  ];
  return doc;
}

/* ------------------------------------------------------------------ *
 * Noter itself: the README's first picture is a decision about Noter,
 * with the numbers measured in this repository (README › Performance)
 * ------------------------------------------------------------------ */

function noterNote(now: Date): { doc: NoterDoc; adr: DocPage } {
  const doc = emptyDoc("Noter");
  doc.print = { ...doc.print, headerLeft: "Noter", headerRight: "Architecture", accent: "#4f46e5" };
  const overview = folder("Noter", "Project", 0, []);
  const architecture = recordPage("Architecture", props(["type", "text", "HLD"], ["status", "text", "living"], ["owner", "text", "Maya Chen"], ["tags", "list", ["architecture"]]), [], 1);
  const decisions = folder("Decisions", "Folder", 1, []);
  const adrProps = (status: string, days: number, deciders: string[]) =>
    props(["type", "text", "ADR"], ["status", "text", status], ["date", "date", isoDate(daysAgo(now, days))], ["deciders", "list", deciders], ["tags", "list", ["adr", "performance"]]);
  const adr1 = recordPage("ADR-001: A note is one self-contained HTML file", adrProps("accepted", 60, ["Maya Chen"]), [
    heading("Decision", 2),
    paragraph("A note is a <code>.noter.html</code> file: it opens in any browser, and Noter reads the document embedded in it. No database, no account."),
  ], 2);
  const adr2 = recordPage("ADR-002: Move the back end to Rust and Tauri", adrProps("accepted", 2, ["Maya Chen", "Tomás Ortega"]), [], 2);
  const adr3 = recordPage("ADR-003: Every feature can come from a plugin", adrProps("proposed", 1, ["Jonas Berg"]), [
    heading("Decision", 2),
    paragraph(`Blocks, menus, views, context-menu items and settings are registered through the same plugin API the built-in features use. Follows ${link(adr2)}.`),
  ], 2);

  const context = paragraph("Noter ran on Electrobun: a Bun process for the back end and the system WebKit for the window. Indexing a 20,000-note vault took 15 s and 3.4 GB of memory, start-up waited on the back end, and one instance used about 317 MB.");
  const decision = paragraph(`Move every file-heavy module into a <b>Rust core</b> (search index, Markdown and note readers, Word/PDF/CSV, the graph), then replace Bun with <b>Tauri 2</b>: the same WebKitGTK window, the back end in Rust. Each request is ported only once its answer matches the TypeScript one. See ${link(architecture)}.`);
  const numbers = rows([
    ["Metric", "Before (Bun)", "After (Rust)", "Change"],
    ["Cold index, 20,000 notes", "15,473 ms", "1,096 ms", tag("14× faster", "green")],
    ["Restart, index on disk", "15,106 ms", "914 ms", tag("16× faster", "green")],
    ["Find in notes, a rare word", "155.6 ms", "28.1 ms", tag("5.5× faster", "green")],
    ["Index memory, 20,000 notes", "3,411 MB", "567 MB", tag("−83%", "green")],
    ["Related pages, 100,000 notes", "180 s", "5.1 s", tag("35× faster", "green")],
    ["One window, idle (Tauri)", "317 MB", "190 MB", tag("−40%", "green")],
  ]);
  const flow = code(`flowchart LR
  W["Window<br/>WebKitGTK"] -- "invoke(rpc)" --> T["Tauri shell"]
  T --> C["Rust core"]
  C --> I["Search index"]
  C --> F["Word · PDF · CSV"]
  C --> G["Graph and related pages"]
  C --> V[("Vault<br/>.noter.html · .md")]`, "mermaid");
  (flow as { hideSource?: boolean }).hideSource = true;
  adr2.blocks = [
    heading("Context", 2),
    context,
    heading("Decision", 2),
    decision,
    heading("Measured", 3),
    numbers,
    heading("How a request flows", 3),
    flow,
    heading("Options considered", 2),
    list("bullet", ["<b>Rust core, then Tauri</b>: chosen, one module at a time, always shippable", "Tune the TypeScript only: 2–3× faster, memory still grows with the vault", "Rewrite the UI natively: months of work, loses the editor, diagrams and drawing"]),
    paragraph(`Related: ${link(adr1)}, ${link(adr3)}. #performance #rust`),
  ];
  comment(adr2, context, "15 s and 3.4 GB of memory", [
    ["Jonas Berg", "Is that with the 2,000-file cap lifted? Otherwise the comparison isn't fair.", daysAgo(now, 2, 10)],
    ["Maya Chen", "Yes: scripts/bench-index.ts on 20,000 synthetic notes, each figure in a fresh process. With the Rust Markdown reader it's 1.1 s and 567 MB.", daysAgo(now, 2, 12)],
  ]);
  comment(adr2, decision, "Tauri 2", [
    ["Tomás Ortega", "One window with one note open: 190 MB under Tauri against 317 MB on Electrobun. Bun alone was 213 MB of that.", daysAgo(now, 1, 15)],
    ["Jonas Berg", "And the switch only happens once the whole real-app suite passes on Tauri.", daysAgo(now, 1, 16)],
  ]);

  architecture.blocks = [
    paragraph("Three layers: the window (TypeScript, the editor, diagrams and drawings), a thin shell, and the Rust core that reads and indexes the vault. #architecture"),
    rows([["Layer", "Runs", "Owns"], ["Window", "WebKitGTK", "Editing, rendering, plugins"], ["Shell", "Tauri 2", "Windows, menus, dialogs, clipboard"], ["Core", "Rust", "Files, index, search, formats, graph"]]),
  ];
  overview.blocks = [
    paragraph(`A fast, local-first workspace for architecture work. Decisions: ${link(adr2)}. #noter`),
  ];
  doc.pages = [overview, architecture, decisions, adr1, adr2, adr3];
  return { doc, adr: adr2 };
}

/* ------------------------------------------------------------------ *
 * Writing it out
 * ------------------------------------------------------------------ */

export interface DemoVault {
  /** Absolute paths of the notes written, by vault-relative name. */
  files: Record<string, string>;
  /** The main note and the page the session opens on. */
  main: { path: string; pageId: string };
}

/**
 * Writes the demo vault into `dir` (an empty or missing folder). With
 * `settingsDir` (the app's ~/Noter) it also writes the app's preferences
 * and session there, so the app starts on the demo with `dir` as its vault.
 */
export function writeDemoVault(dir: string, options: { settingsDir?: string; now?: Date; theme?: "light" | "dark" } = {}): DemoVault {
  const root = resolve(dir);
  const now = options.now ?? new Date();
  const { doc: team, people } = teamNote(now);
  const project = projectNote(now, people);
  const notes: [file: string, doc: NoterDoc, daysOld: number][] = [
    [PROJECT_FILE, project.doc, 0],
    [TEAM_FILE, team, 40],
    [JOURNAL_FILE, journalNote(now, project), 0],
    [REVIEW_FILE, reviewNote(now, project, people), 7],
    [RETRO_FILE, retroNote(now, project), 4],
    [GLOSSARY_FILE, glossaryNote(project), 75],
    [ONCALL_FILE, oncallNote(project, people), 30],
    [NOTER_FILE, noterNote(now).doc, 1],
  ];
  const files: Record<string, string> = {};
  for (const [file, doc, daysOld] of notes) {
    const path = join(root, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, toHtml(doc, daysAgo(now, daysOld)), "utf8");
    const when = daysAgo(now, daysOld, 16);
    utimesSync(path, when, when);
    files[file] = path;
  }
  const main = { path: files[PROJECT_FILE]!, pageId: project.overview.id };
  if (options.settingsDir) {
    const settingsDir = resolve(options.settingsDir);
    mkdirSync(settingsDir, { recursive: true });
    writeFileSync(join(settingsDir, "preferences.json"), JSON.stringify({
      recent: [main.path, files[JOURNAL_FILE], files[REVIEW_FILE]],
      seen: true,
      settings: { theme: options.theme ?? "light", authorName: "Maya Chen", vaultFolder: root },
    }, null, 2));
    writeFileSync(join(settingsDir, "session.json"), JSON.stringify({
      version: 1,
      active: 0,
      tabs: [{ path: main.path, draft: null, format: "noter", pageId: main.pageId }],
      savedAt: now.toISOString(),
    }, null, 2));
  }
  return { files, main };
}

if (import.meta.main) {
  const target = process.argv[2];
  if (!target) {
    console.error("Usage: bun scripts/demo-vault.ts <folder> [--settings <app settings folder, e.g. ~/Noter>]");
    process.exit(1);
  }
  const at = process.argv.indexOf("--settings");
  const vault = writeDemoVault(target, { settingsDir: at > 0 ? process.argv[at + 1] : undefined });
  console.log(`Demo vault written to ${resolve(target)}:\n  ${Object.keys(vault.files).join("\n  ")}`);
}
