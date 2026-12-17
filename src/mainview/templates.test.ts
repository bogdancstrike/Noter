import { describe, expect, test } from "bun:test";
import type { DiagramElement, SequenceDiagram, SequenceStep } from "../shared/types";
import { SEQUENCE_TEMPLATES, sequenceTemplate, template, type TemplateKind } from "./templates";

const KINDS: TemplateKind[] = ["network", "campus", "flow", "cloud", "erd", "bpmn", "rack", "racks"];

/** The words a diagram shows: node labels, zone labels, entity names, link labels, rack titles. */
function words(elements: DiagramElement[]): string[] {
  const out: string[] = [];
  for (const element of elements) {
    const e = element as unknown as Record<string, unknown>;
    for (const key of ["label", "name", "title", "text"]) if (typeof e[key] === "string" && e[key]) out.push(e[key] as string);
  }
  return out;
}

function ofKind<K extends DiagramElement["kind"]>(elements: DiagramElement[], kind: K): Extract<DiagramElement, { kind: K }>[] {
  return elements.filter((element) => element.kind === kind) as Extract<DiagramElement, { kind: K }>[];
}

/** Every step, fragments flattened. */
function flatSteps(steps: SequenceStep[]): SequenceStep[] {
  return steps.flatMap((step) => (step.kind === "fragment" ? [step, ...step.sections.flatMap((section) => flatSteps(section.steps))] : [step]));
}

function messages(sequence: SequenceDiagram) {
  return flatSteps(sequence.steps).filter((step) => step.kind === "message") as Extract<SequenceStep, { kind: "message" }>[];
}

describe("diagram templates", () => {
  test("every kind builds a non-empty diagram with unique ids and links that point at its own boxes", () => {
    for (const kind of KINDS) {
      const elements = template(kind);
      expect(elements.length).toBeGreaterThan(0);
      const ids = elements.map((element) => element.id);
      expect(new Set(ids).size).toBe(ids.length);
      const known = new Set(ids);
      for (const link of ofKind(elements, "link")) {
        for (const end of [link.from, link.to]) if (end.nodeId) expect(known.has(end.nodeId)).toBe(true);
      }
    }
  });

  test("the business flow is a decision with yes and no branches", () => {
    const elements = template("flow");
    const shown = words(elements);
    for (const label of ["Order received", "In stock?", "Pick and pack", "Raise purchase order", "Invoice", "Ship", "Closed", "yes", "no", "on arrival"]) {
      expect(shown).toContain(label);
    }
    const decision = ofKind(elements, "node").find((node) => node.label === "In stock?")!;
    const out = ofKind(elements, "link").filter((link) => link.from.nodeId === decision.id).map((link) => link.label).sort();
    expect(out).toEqual(["no", "yes"]);
  });

  test("the cloud architecture has its services inside a region and a private subnet", () => {
    const elements = template("cloud");
    const shown = words(elements);
    for (const label of ["Customers", "CDN", "API gateway", "Order service", "Event queue", "Postgres", "Object store", "CLOUD REGION", "PRIVATE SUBNET", "https", "sql"]) {
      expect(shown).toContain(label);
    }
    expect(ofKind(elements, "zone").length).toBeGreaterThanOrEqual(2);
  });

  test("the network and campus diagrams are drawn with cabled links and zones", () => {
    const network = template("network");
    expect(words(network)).toEqual(expect.arrayContaining(["Datacenter", "DTC uplink network", "Hypervisor", "SFP+", "HA", "1GbE", "10GbE"]));
    expect(ofKind(network, "zone").length).toBeGreaterThan(0);
    const campus = template("campus");
    expect(ofKind(campus, "node").length).toBeGreaterThan(5);
    expect(words(campus)).toContain("203.0.113.0/30");
    expect(ofKind(campus, "link").some((link) => link.cable !== null)).toBe(true);
  });

  test("the ERD is entities with fields, linked", () => {
    const elements = template("erd");
    const entities = ofKind(elements, "entity");
    expect(entities.length).toBeGreaterThanOrEqual(2);
    for (const entity of entities) {
      expect(entity.name).not.toBe("");
      expect(entity.fields.length).toBeGreaterThan(0);
    }
    expect(ofKind(elements, "link").length).toBeGreaterThan(0);
  });

  test("the BPMN process has lanes, a decision and message flows", () => {
    const elements = template("bpmn");
    const shown = words(elements);
    expect(shown).toEqual(expect.arrayContaining(["In stock?", "order", "shipment"]));
    expect(ofKind(elements, "zone").length).toBeGreaterThan(0);
  });

  test("a rack is one cabinet with devices; a rack row is two of the same height", () => {
    const rack = ofKind(template("rack"), "rack");
    expect(rack.length).toBe(1);
    expect(rack[0]!.items.length).toBeGreaterThan(0);
    const row = ofKind(template("racks"), "rack");
    expect(row.length).toBe(2);
    expect(row[0]!.h).toBe(row[1]!.h);
    expect(row.flatMap((r) => r.items.map((item) => item.label))).toEqual(expect.arrayContaining(["PDU", "UPS"]));
  });

  test("successive drops are offset so they never land on top of each other, links excepted", () => {
    const positions = [0, 1, 2, 3, 4].map(() => {
      const first = template("flow").find((element) => element.kind !== "link") as { x: number; y: number };
      return { x: first.x, y: first.y };
    });
    // The offset cycles through four steps of 40.
    const dx = positions.map((pos) => pos.x - positions[0]!.x);
    expect(new Set(dx.slice(0, 4)).size).toBe(4);
    expect(dx[4]).toBe(0);
    for (const step of dx) expect(step % 40).toBe(0);
  });
});

describe("sequence templates", () => {
  test("the gallery lists the three, each with a label and a hint", () => {
    expect(SEQUENCE_TEMPLATES.map((entry) => entry.id)).toEqual(["auth", "order", "retry"]);
    for (const entry of SEQUENCE_TEMPLATES) {
      expect(entry.label).not.toBe("");
      expect(entry.hint).not.toBe("");
    }
  });

  test("Sign-in: user, application and identity provider, with an alt for the credentials", () => {
    const sequence = sequenceTemplate("auth");
    expect(sequence.actors.map((actor) => actor.name)).toEqual(["User", "Application", "Identity provider"]);
    const labels = messages(sequence).map((message) => message.label);
    expect(labels[0]).toBe("open the page");
    expect(labels).toEqual(expect.arrayContaining(["access token", "try again", "the page"]));
    const alt = sequence.steps.find((step) => step.kind === "fragment");
    expect(alt && alt.kind === "fragment" && alt.frame).toBe("alt");
    expect(alt && alt.kind === "fragment" && alt.sections.map((section) => section.label)).toEqual(["accepted", "rejected"]);
    const ids = new Set(sequence.actors.map((actor) => actor.id));
    for (const message of messages(sequence)) {
      expect(ids.has(message.from)).toBe(true);
      expect(ids.has(message.to)).toBe(true);
    }
  });

  test("Write path: the database is drawn as one, the worker gets a signal and a note", () => {
    const sequence = sequenceTemplate("order");
    expect(sequence.actors.map((actor) => actor.name)).toEqual(["Client", "API", "Database", "Worker"]);
    expect(sequence.actors[2]!.kind).toBe("database");
    expect(messages(sequence).find((message) => message.label === "order placed")!.arrow).toBe("async");
    const note = sequence.steps.find((step) => step.kind === "note");
    expect(note && note.kind === "note" && note.over).toEqual([sequence.actors[3]!.id]);
    // Actors get distinct colours.
    expect(new Set(sequence.actors.map((actor) => actor.color)).size).toBe(4);
  });

  test("Retry loop: a loop holding an alt whose failing branch backs off", () => {
    const sequence = sequenceTemplate("retry");
    expect(sequence.actors.map((actor) => actor.name)).toEqual(["Caller", "Service"]);
    const loop = sequence.steps[0]!;
    expect(loop.kind === "fragment" && loop.frame).toBe("loop");
    const all = flatSteps(sequence.steps);
    expect(all.some((step) => step.kind === "divider" && step.label === "back off, then try again")).toBe(true);
    expect(messages(sequence).map((message) => message.label)).toEqual(["request", "200 OK", "503"]);
  });
});
