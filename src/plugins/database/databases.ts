/**
 * The databases of View › Database: three ready-made ones and those the
 * person made, each a base over the vault kept as it was left. DOM-free;
 * the plugin keeps the result in its settings.
 */
import { normalizeBase } from "../../shared/bases";
import { newId } from "../../shared/diagram";
import { baseBlock } from "../../shared/document";
import type { BaseBlock } from "../../shared/types";

export interface Database {
  id: string;
  base: BaseBlock;
  /** Ready-made: it can be put back as it came, not deleted. */
  readyMade: boolean;
  /** Ready-made, and changed since. */
  changed: boolean;
}

/** What is kept: the bases by id, the ready-made ones only once changed. */
export type Kept = Record<string, unknown>;

const vault = { scope: "vault" as const, pageId: null };

function readyMade(): { id: string; base: BaseBlock }[] {
  return [
    { id: "pages", base: baseBlock({ title: "Every page", source: vault }) },
    {
      id: "decisions",
      base: baseBlock({
        title: "Decisions",
        source: vault,
        // An ADR template's page has deciders; one brought in may only be called ADR-012, or say its type.
        match: "any",
        filters: [
          { key: "deciders", op: "not-empty", value: "" },
          { key: "title", op: "contains", value: "ADR-" },
          { key: "type", op: "is", value: "adr" },
          { key: "type", op: "is", value: "decision" },
        ],
        sort: [{ key: "date", dir: "desc" }],
        columns: ["title", "note-name", "status", "date", "deciders"],
      }),
    },
    {
      id: "status",
      base: baseBlock({
        title: "By status",
        source: vault,
        filters: [{ key: "status", op: "not-empty", value: "" }],
        groupBy: "status",
        view: "board",
        columns: ["title", "note-name", "status"],
      }),
    },
  ];
}

/** A base read from the settings: whatever was there, it is a base over the vault. */
function read(raw: unknown, id: string): BaseBlock {
  return { ...normalizeBase((raw ?? {}) as Record<string, unknown>, `bs-${id}`), source: vault };
}

export function databasesOf(kept: unknown): Database[] {
  const all: Kept = kept && typeof kept === "object" && !Array.isArray(kept) ? (kept as Kept) : {};
  const made = readyMade().map(({ id, base }) => ({ id, base: id in all ? read(all[id], id) : base, readyMade: true, changed: id in all }));
  const own = Object.keys(all)
    .filter((id) => !made.some((one) => one.id === id))
    .map((id) => ({ id, base: read(all[id], id), readyMade: false, changed: false }));
  return [...made, ...own];
}

/** A new one, starting as `from` is. */
export function addDatabase(kept: Kept, from: BaseBlock): { kept: Kept; id: string } {
  const id = newId("db");
  const titles = databasesOf(kept).map((one) => one.base.title);
  let title = "New database";
  for (let n = 2; titles.includes(title); n++) title = `New database ${n}`;
  return { id, kept: { ...kept, [id]: { ...structuredClone(from), title } } };
}

/** Forgets one: a ready-made one is then as it came. */
export function dropDatabase(kept: Kept, id: string): Kept {
  const { [id]: _, ...rest } = kept;
  return rest;
}

/** The base as a block of a note: a new block, with an id of its own. */
export function asBlock(base: BaseBlock): BaseBlock {
  return { ...structuredClone(base), id: newId("bs") };
}
