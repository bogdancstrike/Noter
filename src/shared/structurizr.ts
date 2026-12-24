/**
 * C4 models written in the Structurizr DSL, drawn as Mermaid C4 diagrams.
 *
 * A code block whose language is `structurizr` (or `c4`) holds a model
 * as text, so an architecture document keeps its diagrams in a form that
 * diffs well. This file reads a practical subset of the DSL and turns
 * each view into Mermaid's C4 syntax (`C4Context`, `C4Container`,
 * `C4Component`); `mainview/mermaidview.ts` draws those like any other
 * Mermaid diagram. DOM-free and tested (`structurizr.test.ts`).
 *
 * What is read:
 *
 * - `workspace [name] [description] { … }` (optional: a bare `model` and
 *   `views` work too), with `name`, `description` and `!identifiers`.
 * - In `model`: `person`, `softwareSystem`, `container` (inside a
 *   software system) and `component` (inside a container), each as
 *   `[id =] kind "Name" ["Description"] ["Technology"] ["Tags"]`
 *   (people and systems have no technology), and inside their braces
 *   `description`, `technology` and `tags`. `group` and `enterprise`
 *   blocks are read through.
 * - Relationships `a -> b ["Description"] ["Technology"] ["Tags"]`, and
 *   `-> b …` or `this -> b …` inside an element's braces.
 * - In `views`: `systemLandscape`, `systemContext <system>`,
 *   `container <system>` and `component <container>`, each with
 *   `include *` or `include a b …`, `exclude …`, `title` and
 *   `autoLayout [tb|bt|lr|rl]`. With no views at all, a landscape and a
 *   container view of every system that has containers are drawn.
 *
 * Anything else with a block (`styles`, `deploymentEnvironment`,
 * `properties`, `dynamic` …) is skipped whole, and other unknown lines
 * are ignored, so a full Structurizr workspace still draws what it can.
 *
 * How the views are filled follows Structurizr: `include *` is the
 * element in scope, what is inside it at the view's level, and whatever
 * is directly connected to those; a relationship between elements that
 * are not on the view is shown between their nearest ancestors that are
 * (an implied relationship), unless the two are already connected.
 * Tags pick the shape: "Database" draws a cylinder (`…Db`), "Queue" a
 * queue, and "External" or "Existing System" the grey `…_Ext` style.
 */
import { lookup } from "./lookup";

export type C4Kind = "person" | "softwareSystem" | "container" | "component";
export type C4ViewType = "systemLandscape" | "systemContext" | "container" | "component";

export interface C4Element {
  /** The identifier it was given, or a made-up one (`element 3`, whose space no identifier can have) when it had none. */
  id: string;
  kind: C4Kind;
  name: string;
  description: string;
  technology: string;
  tags: string[];
  /** The element it is declared inside (a container's system, a component's container). */
  parent: string | null;
  line: number;
}

export interface C4Relationship {
  source: string;
  destination: string;
  description: string;
  technology: string;
  line: number;
}

export interface C4View {
  type: C4ViewType;
  /** The system (context, container views) or container (component view) in scope. */
  scope: string | null;
  key: string;
  title: string;
  /** `*` and identifiers. */
  include: string[];
  exclude: string[];
  autoLayout: "tb" | "bt" | "lr" | "rl" | null;
  line: number;
}

export interface C4Model {
  name: string;
  description: string;
  elements: C4Element[];
  relationships: C4Relationship[];
  views: C4View[];
}

export interface StructurizrResult {
  model: C4Model;
  /** One Mermaid C4 diagram per view, in the order the views are written. */
  diagrams: { key: string; title: string; mermaid: string }[];
  /** "Line 4: …": when there are any, `diagrams` is empty. */
  errors: string[];
}

/* ------------------------------------------------------------------ *
 * Tokens
 * ------------------------------------------------------------------ */

type Token =
  | { type: "word"; text: string; line: number }
  | { type: "string"; text: string; line: number }
  | { type: "open" | "close" | "arrow" | "equals" | "end"; text: string; line: number };

/** Splits the DSL into tokens, with an `end` at every line break. Comments are dropped. */
function tokenize(source: string, errors: string[]): Token[] {
  const tokens: Token[] = [];
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  let inComment = false;
  lines.forEach((text, index) => {
    const line = index + 1;
    let i = 0;
    while (i < text.length) {
      if (inComment) {
        const close = text.indexOf("*/", i);
        if (close === -1) {
          i = text.length;
          break;
        }
        inComment = false;
        i = close + 2;
        continue;
      }
      const char = text[i]!;
      if (/\s/.test(char)) {
        i += 1;
      } else if (text.startsWith("/*", i)) {
        inComment = true;
        i += 2;
      } else if (text.startsWith("//", i) || char === "#") {
        break;
      } else if (char === '"') {
        let value = "";
        let j = i + 1;
        let closed = false;
        while (j < text.length) {
          const c = text[j]!;
          if (c === "\\" && j + 1 < text.length) {
            value += text[j + 1];
            j += 2;
          } else if (c === '"') {
            closed = true;
            j += 1;
            break;
          } else {
            value += c;
            j += 1;
          }
        }
        if (!closed) errors.push(`Line ${line}: a string is not closed with "`);
        tokens.push({ type: "string", text: value, line });
        i = j;
      } else if (char === "{") {
        tokens.push({ type: "open", text: "{", line });
        i += 1;
      } else if (char === "}") {
        tokens.push({ type: "close", text: "}", line });
        i += 1;
      } else if (text.startsWith("->", i)) {
        tokens.push({ type: "arrow", text: "->", line });
        i += 2;
      } else if (char === "=") {
        tokens.push({ type: "equals", text: "=", line });
        i += 1;
      } else {
        let j = i;
        while (j < text.length && !/[\s{}"=]/.test(text[j]!) && !text.startsWith("->", j)) j += 1;
        tokens.push({ type: "word", text: text.slice(i, j), line });
        i = j;
      }
    }
    tokens.push({ type: "end", text: "", line });
  });
  return tokens;
}

/* ------------------------------------------------------------------ *
 * Parsing
 * ------------------------------------------------------------------ */

type Context =
  | { kind: "root" }
  | { kind: "workspace" }
  | { kind: "model" }
  | { kind: "element"; id: string }
  | { kind: "views" }
  | { kind: "view"; view: C4View }
  | { kind: "skip" };

/** One statement: its tokens, and whether it opens a block. */
interface Statement {
  words: Token[];
  opens: boolean;
  line: number;
}

const ELEMENT_KINDS: Record<string, C4Kind> = lookup({
  person: "person",
  softwaresystem: "softwareSystem",
  container: "container",
  component: "component",
});

/** Which kind may be declared inside which. */
const CHILD_KIND: Partial<Record<C4Kind | "model", C4Kind[]>> = {
  model: ["person", "softwareSystem"],
  softwareSystem: ["container"],
  container: ["component"],
};

const VIEW_TYPES: Record<string, C4ViewType> = lookup({
  systemlandscape: "systemLandscape",
  systemcontext: "systemContext",
  container: "container",
  component: "component",
});

const KIND_LABEL: Record<C4Kind, string> = {
  person: "person",
  softwareSystem: "software system",
  container: "container",
  component: "component",
};

/** Reads the DSL into a model. Problems are collected, not thrown. */
export function parseStructurizr(source: string): { model: C4Model; errors: string[] } {
  const errors: string[] = [];
  const tokens = tokenize(source, errors);
  const model: C4Model = { name: "", description: "", elements: [], relationships: [], views: [] };
  const byId = new Map<string, C4Element>();
  /** Relationships are checked once every element is known: they may point forward. */
  const pending: { source: string; destination: string; description: string; technology: string; line: number; from: string | null }[] = [];
  let made = 0;
  let pos = 0;

  const next = (): Statement | "close" | null => {
    // Skip blank lines.
    while (pos < tokens.length && tokens[pos]!.type === "end") pos += 1;
    if (pos >= tokens.length) return null;
    if (tokens[pos]!.type === "close") {
      pos += 1;
      return "close";
    }
    const words: Token[] = [];
    const line = tokens[pos]!.line;
    while (pos < tokens.length) {
      const token = tokens[pos]!;
      if (token.type === "end") {
        pos += 1;
        return { words, opens: false, line };
      }
      if (token.type === "open") {
        pos += 1;
        return { words, opens: true, line };
      }
      // `}` on the same line ends the statement; the block closes next.
      if (token.type === "close") return { words, opens: false, line };
      words.push(token);
      pos += 1;
    }
    return { words, opens: false, line };
  };

  const texts = (words: Token[]) => words.map((word) => word.text);
  const unquote = (words: Token[], from: number) => texts(words.slice(from));

  const register = (element: C4Element, given: string | null) => {
    model.elements.push(element);
    if (!given) return;
    const parent = element.parent ? byId.get(element.parent) : null;
    // A flat identifier, and the hierarchical one (`shop.web`), which always works.
    if (!byId.has(given)) byId.set(given, element);
    else if (!parent) errors.push(`Line ${element.line}: "${given}" is already used`);
    if (parent) {
      const path = `${pathOf(parent)}.${given}`;
      byId.set(path, element);
      paths.set(element.id, path);
    }
  };
  const paths = new Map<string, string>();
  const pathOf = (element: C4Element) => paths.get(element.id) ?? element.id;

  const lookup = (name: string): C4Element | undefined => byId.get(name);

  /** A relationship statement; `from` is the element whose braces it is in. */
  const relationship = (words: Token[], arrow: number, from: string | null, line: number) => {
    const left = words.slice(0, arrow);
    const source = left.length === 0 || (left.length === 1 && left[0]!.text === "this") ? from : left.length === 1 ? left[0]!.text : null;
    const target = words[arrow + 1];
    if (!source) {
      errors.push(`Line ${line}: a relationship needs something on the left of ->`);
      return;
    }
    if (!target || target.type !== "word") {
      errors.push(`Line ${line}: a relationship needs an element on the right of ->`);
      return;
    }
    const [description = "", technology = ""] = unquote(words, arrow + 2);
    pending.push({ source, destination: target.text, description, technology, line, from });
  };

  /** `[id =] kind "Name" …` inside `owner` (null: the model). */
  const element = (statement: Statement, owner: C4Element | null): C4Element | null => {
    const { words, line } = statement;
    const hasId = words.length >= 2 && words[0]!.type === "word" && words[1]!.type === "equals";
    const given = hasId ? words[0]!.text : null;
    const rest = hasId ? words.slice(2) : words;
    const kind = ELEMENT_KINDS[(rest[0]?.text ?? "").toLowerCase()];
    if (!kind || rest[0]!.type !== "word") return null;
    const allowed = CHILD_KIND[owner ? owner.kind : "model"] ?? [];
    if (!allowed.includes(kind)) {
      errors.push(
        `Line ${line}: a ${KIND_LABEL[kind]} cannot go ${owner ? `inside a ${KIND_LABEL[owner.kind]}` : "directly in the model"}`,
      );
      return null;
    }
    const args = unquote(rest, 1);
    const name = args[0] ?? "";
    if (!name) errors.push(`Line ${line}: the ${KIND_LABEL[kind]} needs a name`);
    const technical = kind === "container" || kind === "component";
    const description = args[1] ?? "";
    const technology = technical ? args[2] ?? "" : "";
    const tags = splitTags(technical ? args[3] : args[2]);
    made += 1;
    const created: C4Element = {
      id: given ?? `element ${made}`,
      kind,
      name,
      description,
      technology,
      tags,
      parent: owner?.id ?? null,
      line,
    };
    // Unnamed elements still need a unique internal id.
    if (given && byId.has(given) && owner) created.id = `${pathOf(owner)}.${given}`;
    register(created, given);
    return created;
  };

  /** `systemContext shop "key" "description" {` */
  const view = (statement: Statement): C4View | null => {
    const { words, line } = statement;
    const type = VIEW_TYPES[(words[0]?.text ?? "").toLowerCase()];
    if (!type) return null;
    const scoped = type !== "systemLandscape";
    const scope = scoped ? words[1]?.text ?? "" : null;
    if (scoped && (!scope || words[1]!.type !== "word")) {
      errors.push(`Line ${line}: the ${words[0]!.text} view needs the identifier of what it shows`);
      return null;
    }
    const [key = "", description = ""] = unquote(words, scoped ? 2 : 1);
    return { type, scope, key, title: description, include: [], exclude: [], autoLayout: null, line };
  };

  const parse = (context: Context): void => {
    for (;;) {
      const statement = next();
      if (statement === null) {
        if (context.kind !== "root") errors.push(`Line ${tokens[tokens.length - 1]?.line ?? 1}: a { is never closed with }`);
        return;
      }
      if (statement === "close") {
        if (context.kind === "root") {
          errors.push(`Line ${tokens[pos - 1]!.line}: a } with no { before it`);
          continue;
        }
        return;
      }
      const inner = handle(context, statement);
      if (statement.opens) parse(inner);
    }
  };

  /** Acts on one statement; returns the context for the block it opens, if any. */
  const handle = (context: Context, statement: Statement): Context => {
    const { words, line } = statement;
    const head = (words[0]?.text ?? "").toLowerCase();
    const arrow = words.findIndex((word) => word.type === "arrow");
    switch (context.kind) {
      case "skip":
        return { kind: "skip" };
      case "root":
      case "workspace":
        if (context.kind === "root" && head === "workspace") {
          if ((words[1]?.text ?? "").toLowerCase() === "extends") {
            errors.push(`Line ${line}: "workspace extends" is not supported here`);
            return { kind: "skip" };
          }
          const [name = "", description = ""] = unquote(words, 1);
          model.name = name;
          model.description = description;
          return { kind: "workspace" };
        }
        // A bare model and views at the top read the same as inside a workspace.
        if (head === "model") return { kind: "model" };
        if (head === "views") return { kind: "views" };
        if (head === "name") model.name = words[1]?.text ?? model.name;
        if (head === "description") model.description = words[1]?.text ?? model.description;
        return { kind: "skip" };
      case "model": {
        if (arrow !== -1) {
          relationship(words, arrow, null, line);
          return { kind: "skip" };
        }
        if (head === "group" || head === "enterprise") return { kind: "model" };
        const created = element(statement, null);
        return created ? { kind: "element", id: created.id } : { kind: "skip" };
      }
      case "element": {
        const owner = model.elements.find((entry) => entry.id === context.id)!;
        if (arrow !== -1) {
          relationship(words, arrow, owner.id, line);
          return { kind: "skip" };
        }
        if (head === "group") return context;
        if (head === "description") owner.description = words[1]?.text ?? owner.description;
        else if (head === "technology") owner.technology = words[1]?.text ?? owner.technology;
        else if (head === "tags") owner.tags.push(...texts(words.slice(1)).flatMap((tag) => splitTags(tag)));
        else {
          const created = element(statement, owner);
          if (created) return { kind: "element", id: created.id };
        }
        return { kind: "skip" };
      }
      case "views": {
        const created = view(statement);
        if (!created) return { kind: "skip" };
        model.views.push(created);
        return { kind: "view", view: created };
      }
      case "view": {
        const target = context.view;
        if (head === "include") target.include.push(...texts(words.slice(1)));
        else if (head === "exclude") target.exclude.push(...texts(words.slice(1)));
        else if (head === "title") target.title = words[1]?.text ?? target.title;
        else if (head === "autolayout") {
          const direction = (words[1]?.text ?? "tb").toLowerCase();
          target.autoLayout = direction === "lr" || direction === "rl" || direction === "bt" ? direction : "tb";
        }
        return { kind: "skip" };
      }
    }
  };

  parse({ kind: "root" });

  for (const entry of pending) {
    // `from` (an element's own id inside its braces) may be a made-up one.
    const resolve = (name: string) => lookup(name) ?? model.elements.find((e) => e.id === name);
    const source = resolve(entry.source);
    const destination = resolve(entry.destination);
    if (!source) errors.push(`Line ${entry.line}: no element is called "${entry.source}"`);
    if (!destination) errors.push(`Line ${entry.line}: no element is called "${entry.destination}"`);
    if (!source || !destination) continue;
    model.relationships.push({
      source: source.id,
      destination: destination.id,
      description: entry.description,
      technology: entry.technology,
      line: entry.line,
    });
  }

  // Each view's scope must be the right kind of element.
  for (const entry of model.views) {
    if (!entry.scope) continue;
    const scope = lookup(entry.scope) ?? model.elements.find((e) => e.id === entry.scope);
    const wanted: C4Kind = entry.type === "component" ? "container" : "softwareSystem";
    if (!scope) errors.push(`Line ${entry.line}: no element is called "${entry.scope}"`);
    else if (scope.kind !== wanted) {
      errors.push(`Line ${entry.line}: a ${entry.type} view shows a ${KIND_LABEL[wanted]}, and "${entry.scope}" is a ${KIND_LABEL[scope.kind]}`);
    } else entry.scope = scope.id;
    for (const list of [entry.include, entry.exclude]) {
      list.forEach((name, index) => {
        if (name === "*") return;
        const found = lookup(name);
        if (found) list[index] = found.id;
        else errors.push(`Line ${entry.line}: no element is called "${name}"`);
      });
    }
  }

  return { model, errors };
}

function splitTags(text: string | undefined): string[] {
  return (text ?? "")
    .split(",")
    .map((tag) => tag.trim())
    .filter(Boolean);
}

/* ------------------------------------------------------------------ *
 * Views
 * ------------------------------------------------------------------ */

/** The elements and relationships one view shows. */
export interface ViewContent {
  /** In the order they are declared. */
  elements: C4Element[];
  /** The element drawn as a boundary around its children (the system or container in scope). */
  boundary: C4Element | null;
  relationships: C4Relationship[];
}

/** Works out what a view shows, implied relationships included. */
export function viewContent(model: C4Model, view: C4View): ViewContent {
  const byId = new Map(model.elements.map((element) => [element.id, element]));
  const chain = (element: C4Element): C4Element[] => {
    const out = [element];
    let up = byId.get(element.parent ?? "");
    // Names used twice can make an element its own ancestor: each is passed once.
    while (up && !out.includes(up)) {
      out.unshift(up);
      up = byId.get(up.parent ?? "");
    }
    return out; // top first
  };
  const scope = view.scope ? byId.get(view.scope) ?? null : null;
  const scopeSystem = scope?.kind === "container" ? byId.get(scope.parent ?? "") ?? null : scope;

  /** What an element is drawn as on this view, or null when it cannot appear. */
  const rep = (element: C4Element): C4Element | null => {
    const path = chain(element);
    const top = path[0]!;
    if (view.type === "systemLandscape" || view.type === "systemContext") return top;
    if (view.type === "container") {
      if (top !== scope) return top;
      return path[1] ?? null; // the container (null for the system itself)
    }
    // component view
    if (top !== scopeSystem) return top;
    const container = path[1];
    if (!container) return null;
    if (container !== scope) return container;
    return path[2] ?? null; // the component (null for the container itself)
  };

  /** What is "inside" the view: the elements `include *` starts from. */
  const core: C4Element[] =
    view.type === "systemLandscape"
      ? model.elements.filter((element) => !element.parent)
      : view.type === "systemContext"
        ? scope
          ? [scope]
          : []
        : model.elements.filter((element) => element.parent === scope?.id);

  // Relationships lifted to what the view draws: direct ones first, then
  // implied ones only between elements not already connected.
  const lifted: C4Relationship[] = [];
  const seen = new Set<string>();
  const pairs = new Set<string>();
  const direct = (r: C4Relationship) => {
    const a = byId.get(r.source)!;
    const b = byId.get(r.destination)!;
    return rep(a) === a && rep(b) === b;
  };
  for (const relationship of [...model.relationships.filter(direct), ...model.relationships.filter((r) => !direct(r))]) {
    const a = rep(byId.get(relationship.source)!);
    const b = rep(byId.get(relationship.destination)!);
    if (!a || !b || a === b) continue;
    const pair = `${a.id}\u0000${b.id}`;
    const isDirect = a.id === relationship.source && b.id === relationship.destination;
    if (!isDirect && pairs.has(pair)) continue;
    const key = `${pair}\u0000${relationship.description}\u0000${relationship.technology}`;
    if (seen.has(key)) continue;
    seen.add(key);
    pairs.add(pair);
    lifted.push({ ...relationship, source: a.id, destination: b.id });
  }

  const shown = new Set<string>();
  const wildcard = view.include.length === 0 || view.include.includes("*");
  if (wildcard) {
    for (const element of core) shown.add(element.id);
    const coreIds = new Set(core.map((element) => element.id));
    // A landscape shows everyone; the others add what touches the core.
    if (view.type !== "systemLandscape") {
      for (const r of lifted) {
        if (coreIds.has(r.source)) shown.add(r.destination);
        if (coreIds.has(r.destination)) shown.add(r.source);
      }
    }
  }
  for (const id of view.include) {
    const element = byId.get(id);
    if (element && rep(element) === element) shown.add(id);
  }
  for (const id of view.exclude) shown.delete(id);

  const boundary = view.type === "container" || view.type === "component" ? scope : null;
  if (boundary) shown.delete(boundary.id);

  return {
    elements: model.elements.filter((element) => shown.has(element.id)),
    boundary,
    relationships: lifted.filter((r) => shown.has(r.source) && shown.has(r.destination)),
  };
}

/** With no views written, a landscape and a container view of each system with containers. */
function defaultViews(model: C4Model): C4View[] {
  const base = { include: ["*"], exclude: [], autoLayout: null, line: 0, title: "" };
  const views: C4View[] = [{ ...base, type: "systemLandscape", scope: null, key: "landscape" }];
  for (const system of model.elements.filter((element) => element.kind === "softwareSystem")) {
    if (model.elements.some((element) => element.parent === system.id)) {
      views.push({ ...base, type: "container", scope: system.id, key: `${system.id}-containers` });
    }
  }
  return views;
}

/* ------------------------------------------------------------------ *
 * Mermaid
 * ------------------------------------------------------------------ */

/** Mermaid's C4 strings are double-quoted and cannot hold a quote or a line break. */
function quote(text: string): string {
  return `"${text.replace(/"/g, "'").replace(/[\r\n]+/g, " ").trim()}"`;
}

/** Mermaid aliases are plain identifiers, unique on the diagram. */
function aliasMaker(): (id: string) => string {
  const made = new Map<string, string>();
  const used = new Set<string>();
  return (id) => {
    const known = made.get(id);
    if (known) return known;
    let alias = id.replace(/[^A-Za-z0-9_]/g, "_");
    if (!/^[A-Za-z]/.test(alias)) alias = `e${alias}`;
    let unique = alias;
    for (let n = 2; used.has(unique); n += 1) unique = `${alias}_${n}`;
    used.add(unique);
    made.set(id, unique);
    return unique;
  };
}

const hasTag = (element: C4Element, pattern: RegExp) => element.tags.some((tag) => pattern.test(tag));

/** The Mermaid macro for an element: `Person_Ext`, `SystemDb`, `ContainerQueue` … */
export function c4Macro(element: C4Element): string {
  const external = hasTag(element, /external|existing/i) ? "_Ext" : "";
  if (element.kind === "person") return `Person${external}`;
  const base = element.kind === "softwareSystem" ? "System" : element.kind === "container" ? "Container" : "Component";
  const shape = hasTag(element, /database|^db$|data ?store/i) ? "Db" : hasTag(element, /queue|topic|broker|message bus/i) ? "Queue" : "";
  return `${base}${shape}${external}`;
}

function elementLine(element: C4Element, alias: string): string {
  const macro = c4Macro(element);
  const args =
    element.kind === "container" || element.kind === "component"
      ? [quote(element.name), quote(element.technology), quote(element.description)]
      : [quote(element.name), quote(element.description)];
  return `${macro}(${alias}, ${args.join(", ")})`;
}

const DIAGRAM: Record<C4ViewType, string> = {
  systemLandscape: "C4Context",
  systemContext: "C4Context",
  container: "C4Container",
  component: "C4Component",
};

function defaultTitle(view: C4View, scope: C4Element | null, model: C4Model): string {
  const name = scope?.name || "";
  switch (view.type) {
    case "systemLandscape":
      return model.name ? `System landscape: ${model.name}` : "System landscape";
    case "systemContext":
      return `System context: ${name}`;
    case "container":
      return `Containers: ${name}`;
    case "component":
      return `Components: ${name}`;
  }
}

/** One view as Mermaid C4 source. */
export function viewToMermaid(model: C4Model, view: C4View): { title: string; mermaid: string } {
  const content = viewContent(model, view);
  const alias = aliasMaker();
  const scope = view.scope ? model.elements.find((element) => element.id === view.scope) ?? null : null;
  const title = view.title || defaultTitle(view, scope, model);
  const out: string[] = [DIAGRAM[view.type], `  title ${title.replace(/[\r\n]+/g, " ")}`];

  const inside = content.boundary ? content.elements.filter((element) => element.parent === content.boundary!.id) : [];
  const outside = content.elements.filter((element) => !inside.includes(element));
  const people = outside.filter((element) => element.kind === "person");
  const others = outside.filter((element) => element.kind !== "person");

  for (const element of people) out.push(`  ${elementLine(element, alias(element.id))}`);
  if (content.boundary) {
    const boundary = content.boundary.kind === "container" ? "Container_Boundary" : "System_Boundary";
    out.push(`  ${boundary}(${alias(content.boundary.id)}, ${quote(content.boundary.name)}) {`);
    for (const element of inside) out.push(`    ${elementLine(element, alias(element.id))}`);
    out.push("  }");
  }
  for (const element of others) out.push(`  ${elementLine(element, alias(element.id))}`);
  for (const r of content.relationships) {
    const args = [alias(r.source), alias(r.destination), quote(r.description || "Uses")];
    if (r.technology) args.push(quote(r.technology));
    out.push(`  Rel(${args.join(", ")})`);
  }
  // Mermaid lays C4 out in rows: left to right fits more in a row.
  const wide = view.autoLayout === "lr" || view.autoLayout === "rl";
  out.push(`  UpdateLayoutConfig($c4ShapeInRow="${wide ? 4 : 3}", $c4BoundaryInRow="${wide ? 2 : 1}")`);
  return { title, mermaid: out.join("\n") };
}

/**
 * The whole conversion: the DSL in, one Mermaid C4 diagram per view out,
 * or the problems found (with line numbers) and no diagrams.
 */
export function structurizrToMermaid(source: string): StructurizrResult {
  const { model, errors } = parseStructurizr(source);
  if (errors.length) return { model, diagrams: [], errors };
  if (!model.elements.length) return { model, diagrams: [], errors: ["The model has no people or software systems yet."] };
  const views = model.views.length ? model.views : defaultViews(model);
  const diagrams = views.map((view, index) => ({ key: view.key || `view-${index + 1}`, ...viewToMermaid(model, view) }));
  return { model, diagrams, errors: [] };
}

/* ------------------------------------------------------------------ *
 * One picture of several views
 * ------------------------------------------------------------------ */

const STACK_GAP = 24;

/**
 * Several SVGs (one per view) stacked into one, for the picture cached
 * on the block. Each drawing's content moves into a `<g>` that keeps the
 * root's `id` (Mermaid scopes its styles by it) and is shifted below the
 * one before; nested `<svg>` is avoided because not every SVG reader
 * (the PDF export's among them) draws it well.
 */
export function stackSvgs(svgs: string[]): string {
  if (svgs.length === 1) return svgs[0]!;
  let width = 0;
  let y = 0;
  const parts: string[] = [];
  for (const svg of svgs) {
    const match = /^\s*<svg\b([^>]*)>([\s\S]*)<\/svg>\s*$/i.exec(svg);
    if (!match) continue;
    const attrs = match[1]!;
    const number = (name: string) => Number(new RegExp(`\\b${name}\\s*=\\s*"([\\d.]+)`, "i").exec(attrs)?.[1] ?? 0);
    const box = /viewBox\s*=\s*"([^"]*)"/i.exec(attrs)?.[1]?.trim().split(/[\s,]+/).map(Number);
    // The viewBox when there is one, else the width and height from the origin.
    const [minX, minY, w, h] = box?.length === 4 && box.every(Number.isFinite) ? box : [0, 0, number("width"), number("height")];
    const id = /\bid\s*=\s*"([^"]*)"/i.exec(attrs)?.[1];
    if (parts.length) y += STACK_GAP;
    parts.push(`<g${id ? ` id="${id}"` : ""} transform="translate(${-minX!} ${y - minY!})">${match[2]}</g>`);
    width = Math.max(width, w!);
    y += h!;
  }
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" ` +
    `viewBox="0 0 ${width} ${y}" width="${width}" height="${y}">${parts.join("")}</svg>`
  );
}
