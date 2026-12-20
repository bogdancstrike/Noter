/**
 * What the native note reader's differential tests (notenative.test.ts)
 * and its benchmark compare: a way to hold two read documents to each
 * other with fresh ids matched up, and documents made at random from
 * every field the normaliser reads, with values of every JSON type.
 */
import { random } from "../../test/helpers/nativediff";

/**
 * Where two read documents differ, or null. Keys must come in the same
 * order and values be equal, except ids made fresh while reading (an
 * `id`, or a card's `column`, that is in neither file): those are
 * matched one to one.
 */
export function docDifference(script: unknown, native: unknown, source: string): string | null {
  const ab = new Map<string, string>();
  const ba = new Map<string, string>();
  const walk = (a: unknown, b: unknown, path: string): string | null => {
    if (typeof a === "string" && typeof b === "string") {
      if (a === b) return null;
      if (!/\.(id|column)$/.test(path) || source.includes(a) || source.includes(b)) return `${path}: ${JSON.stringify(a).slice(0, 200)} ≠ ${JSON.stringify(b).slice(0, 200)}`;
      if ((ab.get(a) ?? b) !== b || (ba.get(b) ?? a) !== a) return `${path}: fresh ids ${a} / ${b} matched otherwise before`;
      ab.set(a, b);
      ba.set(b, a);
      return null;
    }
    if (Array.isArray(a) && Array.isArray(b)) {
      if (a.length !== b.length) return `${path}: ${a.length} items ≠ ${b.length}`;
      for (let i = 0; i < a.length; i += 1) {
        const found = walk(a[i], b[i], `${path}[${i}]`);
        if (found) return found;
      }
      return null;
    }
    if (a && b && typeof a === "object" && typeof b === "object" && !Array.isArray(a) && !Array.isArray(b)) {
      const ka = Object.keys(a);
      const kb = Object.keys(b);
      if (ka.join("\u0000") !== kb.join("\u0000")) return `${path}: keys ${ka.join(",")} ≠ ${kb.join(",")}`;
      for (const key of ka) {
        const found = walk((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key], `${path}.${key}`);
        if (found) return found;
      }
      return null;
    }
    // Numbers by their JSON (-0 is 0 there), the rest by identity.
    if (typeof a === "number" && typeof b === "number") return JSON.stringify(a) === JSON.stringify(b) ? null : `${path}: ${a} ≠ ${b}`;
    return a === b ? null : `${path}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`;
  };
  return walk(script, native, "doc");
}

/* ------------------------------------------------------------------ *
 * Documents at random
 * ------------------------------------------------------------------ */

const STRINGS = [
  "", " ", "  padded  ", "a", "x", "1", " 2 ", "-3", "2.5", "0x1F", "1e3", "1e400", "Infinity", "-Infinity", "NaN", "true", "yes", "On", "DONE", "x", "no",
  "2024-01-02", " 2024-12-31 ", "2024-1-2", "<b>bold</b> & <i>it</i>", "a & b", "<script>x</script>y", "&amp;", "😀", "😀".repeat(30), "é".repeat(70), "\u00a0nbsp\u00a0", "\ufeffbom",
  "pg1", "pg2", "pgX", "#ff0000", "#FF00AA", "red", "lucide:server", "server", "a:b", "data:image/png;base64,iVBORw0K", " data:image/svg+xml;base64,PHN2Zz4= ", "https://example.com/a.png", "javascript:alert(1)",
  "file:///tmp/x.png", "notes/a.pdf", "../up", "/abs", "mermaid", " PlantUML ", "c4", "ts", "<svg><g/></svg>", "<?xml version='1.0'?><svg onload=\"x()\"><script>a</script></svg>", "Σίσυφος", "İstanbul", "a,b, c,,", "\n", "\t",
];

const ENUMS: Record<string, string[]> = {
  kind: ["heading", "paragraph", "list", "table", "quote", "code", "divider", "diagram", "image", "sequence", "cover", "contents", "timeline", "embed", "base", "board", "canvas", "graph", "plugin", "analytics", "nope"],
  style: ["bullet", "ordered", "todo", "plain", "grid", "records", "flat", "rows", "corner", "titlebar"],
  role: ["content", "front", "cover"],
  orientation: ["portrait", "landscape"],
  size: ["A4", "A5", "Letter", "Legal"],
  align: ["left", "center", "right"],
  mode: ["links", "tags", "tagtree", "dirtree"],
  scope: ["note", "vault", "subtree"],
  section: ["overview", "activity", "health"],
  type: ["text", "number", "date", "list", "checkbox", "rectangle", "text", "image", "frame"],
  op: ["is", "is-not", "contains", "empty", "gt"],
  dir: ["asc", "desc"],
  view: ["table", "cards", "board"],
  match: ["all", "any"],
  shape: ["round", "rect", "ellipse", "diamond"],
  status: ["default", "minor", "up", "down", "none"],
  router: ["straight", "orthogonal", "curve", "zigzag"],
  dash: ["solid", "dashed", "dotted", "dashdot", "long"],
  arrowStart: ["none", "arrow", "many"],
  arrowEnd: ["none", "arrow", "zero-many"],
  cable: ["console", "fiber_sm", "usb", "rope"],
  port: ["auto", "top", "left", "middle"],
  labelSide: ["right", "left", "none"],
  key: ["none", "pk", "fk", "pfk", "status", "date"],
  frame: ["alt", "opt", "loop", "par", "break", "critical"],
  arrow: ["sync", "async", "reply", "create", "destroy"],
  side: ["left", "right", "over"],
  language: ["ts", "mermaid", "PlantUML", "puml", "c4", "", "python"],
  iconPlacement: ["top", "left", "background", "only"],
  dce: ["to", "from"],
};

const ELEMENT_KINDS = ["node", "text", "zone", "link", "entity", "rack", "legend", "other"];
const STEP_KINDS = ["message", "note", "divider", "fragment", "other"];

export class RandomDocs {
  private readonly next: () => number;
  constructor(seed: number) {
    this.next = random(seed);
  }
  chance(p: number): boolean {
    return this.next() < p;
  }
  int(n: number): number {
    return Math.floor(this.next() * n);
  }
  pick<T>(list: readonly T[]): T {
    return list[this.int(list.length)]!;
  }

  number(): number {
    return this.pick([0, -0, 1, -1, 2, 3, 4, 0.5, 2.5, -2.5, 1.45, 59.5, 100, 101, 1000, 1e21, 1e-7, 0.1 + 0.2, 42.42, -1e9, 7, 13, 24, 60, 61]);
  }

  /** Any JSON value, most often a plain one. */
  value(depth = 0): unknown {
    const r = this.next();
    if (r < 0.25) return this.pick(STRINGS);
    if (r < 0.45) return this.number();
    if (r < 0.55) return this.chance(0.5);
    if (r < 0.62) return null;
    if (r < 0.75 && depth < 3) return Array.from({ length: this.int(4) }, () => this.value(depth + 1));
    if (r < 0.82 && depth < 3) {
      const out: Record<string, unknown> = {};
      for (let i = this.int(4); i > 0; i -= 1) out[this.pick(["a", "x", "id", "1", "0", "label", "text"])] = this.value(depth + 1);
      return out;
    }
    return this.pick(STRINGS);
  }

  /** A field's value: usually one that makes sense for it, sometimes anything. */
  field(name: string, ids: string[] = []): unknown {
    if (this.chance(0.2)) return this.value();
    if (ENUMS[name]) return this.pick(ENUMS[name]!);
    if (name === "id" || name === "nodeId" || name === "from" || name === "to" || name === "column" || name === "pageId" || name === "blockId" || name === "fileId") {
      return ids.length && this.chance(0.8) ? this.pick(ids) : this.chance(0.3) ? "" : `id${this.int(30)}`;
    }
    if (/^(x|y|w|h|level|indent|width|height|radius|fontSize|depth|marker|labelWidth|units|unit|grid|spacing|t|from|to|iconSize|opacity|strokeWidth|lineHeight|top|right|bottom|left|field|start|end|created)$/.test(name)) {
      return this.chance(0.8) ? this.number() : this.pick(STRINGS);
    }
    if (/^(done|header|border|auto|dashed|bold|italic|shadow|snap|showGrid|autoFit|numbering|leaders|activate|deactivate|activations|numbered|reverse|autoMarks|required|pageNumbers|showTitle|hideSource|locked|isDeleted|orphaned)$/.test(name)) {
      return this.chance(0.85) ? this.chance(0.5) : this.value();
    }
    return this.chance(0.85) ? this.pick(STRINGS) : this.value();
  }

  obj(names: string[], ids: string[] = []): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const name of names) if (this.chance(0.8)) out[name] = this.field(name, ids);
    return out;
  }

  /** Rich text pieced together from tag and entity fragments (the sanitiser's hard cases). */
  rich(): string {
    const parts = ["<", ">", "</", "/>", "b", "i", "em", "strong", "kbd", "span", "a", "script", "svg", "style", "br", "div", "p", "li", "mark", "code", "pre", "class=", "href=", "data-c=", '"', "'", "c-red", "tag", "hl-amber", "cmt", "#pg1", "javascript:", "&", "&amp;", "&lt;", "&#39;", "&nbsp;", ";", " ", "\n", "\t", "\u00a0", "\ufeff", "x", "é", "😀", "<!--", "-->", "=", "mention", "BR", "SCRIPT", "SvG", "<br>", "verylongtagname"];
    let out = "";
    const n = this.int(24);
    for (let i = 0; i < n; i++) out += this.pick(parts);
    return out;
  }
  many<T>(n: number, make: () => T): T[] {
    return Array.from({ length: this.int(n + 1) }, make);
  }

  element(ids: string[]): Record<string, unknown> {
    const kind = this.pick(ELEMENT_KINDS);
    const out = this.obj(["id", "group", "x", "y", "w", "h", "label", "text", "shape", "icon", "iconPlacement", "iconSize", "iconColor", "fill", "stroke", "strokeWidth", "dashed", "radius", "textColor", "fontSize", "align", "opacity", "shadow", "status", "color", "bold", "italic", "lineHeight", "style", "labelColor", "security", "router", "arrowStart", "arrowEnd", "dash", "cable", "fromPort", "toPort", "weight", "dce", "autoMarks", "name", "note", "headerFill", "headerText", "title", "units", "numbering", "labelSide", "labelWidth", "leaders", "frame", "locked"], ids);
    out.kind = kind;
    if (this.chance(0.3)) out.fromPort = "😀".repeat(this.int(40));
    if (kind === "link") {
      const end = () => (this.chance(0.9) ? { ...this.obj(["nodeId", "port", "field", "x", "y"], ids), ...(this.chance(0.5) ? { anchor: this.chance(0.8) ? this.obj(["x", "y"]) : this.value() } : {}) } : this.value());
      out.from = end();
      out.to = end();
      out.points = this.many(3, () => (this.chance(0.8) ? this.obj(["x", "y"]) : this.value()));
      out.marks = this.many(3, () => (this.chance(0.85) ? this.obj(["id", "kind", "t", "side", "size", "color", "text", "glyph", "icon", "reverse"]) : this.value()));
    }
    if (kind === "entity") out.fields = this.many(4, () => (this.chance(0.85) ? this.obj(["id", "name", "type", "key", "required"]) : this.value()));
    if (kind === "rack") out.items = this.many(6, () => (this.chance(0.85) ? this.obj(["id", "label", "kind", "unit", "size", "color"]) : this.value()));
    if (kind === "legend") out.entries = this.many(4, () => (this.chance(0.85) ? this.obj(["id", "label", "stroke", "strokeWidth", "dash", "router"]) : this.value()));
    return out;
  }

  diagram(): unknown {
    if (this.chance(0.1)) return this.value();
    const ids = Array.from({ length: 4 }, (_, i) => `n${i}`);
    return { ...(this.chance(0.8) ? { [this.chance(0.8) ? "canvas" : "page"]: this.chance(0.9) ? this.obj(["width", "height", "background", "grid", "showGrid", "snap", "autoFit"]) : this.value() } : {}), elements: this.many(8, () => (this.chance(0.9) ? this.element(ids) : this.value())) };
  }

  steps(actors: string[], depth: number): unknown[] {
    return this.many(5, () => {
      if (this.chance(0.05)) return this.value();
      const kind = this.pick(STEP_KINDS);
      const step = this.obj(["id", "from", "to", "label", "arrow", "activate", "deactivate", "text", "side", "frame"], actors);
      step.kind = kind;
      if (kind === "note") step.over = this.many(3, () => (this.chance(0.8) ? this.pick([...actors, "ghost"]) : this.value()));
      if (kind === "fragment" && depth < 3) step.sections = this.many(3, () => (this.chance(0.9) ? { ...this.obj(["id", "label"]), steps: this.steps(actors, depth + 1) } : this.value()));
      return step;
    });
  }

  sequence(): unknown {
    if (this.chance(0.15)) return this.value();
    const actors = this.many(4, () => (this.chance(0.9) ? this.obj(["id", "name", "kind", "color"], ["a1", "a2", "a3"]) : this.value()));
    return { actors, steps: this.steps(["a1", "a2", "a3", ""], 0), ...this.obj(["spacing", "activations", "numbered", "background"]) };
  }

  scene(): unknown {
    if (this.chance(0.1)) return this.value();
    const elements = this.many(6, () => (this.chance(0.9) ? { ...this.obj(["id", "type", "isDeleted", "fileId", "text", "x", "y"], ["e1", "e2", "f1", "f2", "1"]), extra: this.value() } : this.value()));
    const appState: Record<string, unknown> = {};
    for (const key of ["viewBackgroundColor", "zoom", "name", "gridSize", "other", "scrollX"]) if (this.chance(0.5)) appState[key] = this.chance(0.2) ? "x".repeat(201) : this.value();
    const files: Record<string, unknown> = {};
    for (const key of ["f1", "f2", "1", "0", "e1"]) {
      if (this.chance(0.6)) files[key] = this.chance(0.85) ? { ...this.obj(["mimeType", "created"]), dataURL: this.pick(["data:image/png;base64,AAAA", "data:text/plain,hi", "data:x", "nope", ""]) } : this.value();
    }
    return { elements, appState, files };
  }

  block(): unknown {
    if (this.chance(0.04)) return this.value();
    const kind = this.pick(ENUMS.kind!);
    const block: Record<string, unknown> = { ...this.obj(["id", "html", "level", "style", "header", "cite", "text", "language", "svg", "hideSource", "caption", "src", "alt", "width", "align", "radius", "border", "title", "subtitle", "stripe", "auto", "depth", "marker", "labelWidth", "pageId", "blockId", "mode", "scope", "section", "match", "groupBy", "view", "search"], ["pg0", "pg1", "b1"]), kind };
    if (this.chance(0.5)) block.html = this.chance(0.5) ? this.rich() : this.pick(["<b>a</b>", "a & b", "plain", "<a href=\"#pg1\">x</a>"]);
    switch (kind) {
      case "list":
        block.items = this.many(4, () => (this.chance(0.9) ? this.obj(["id", "html", "indent", "done"]) : this.value()));
        break;
      case "table":
        block.rows = this.many(4, () => (this.chance(0.9) ? { ...this.obj(["id"]), cells: this.chance(0.9) ? this.many(4, () => (this.chance(0.9) ? this.obj(["id", "html"]) : this.value())) : this.value() } : this.value()));
        break;
      case "diagram":
        block.diagram = this.diagram();
        break;
      case "sequence":
        block.sequence = this.sequence();
        break;
      case "cover":
        block.fields = this.many(3, () => (this.chance(0.9) ? this.obj(["id", "label", "value"]) : this.value()));
        break;
      case "contents":
        block.entries = this.many(3, () => (this.chance(0.9) ? this.obj(["id", "number", "text", "level", "page", "target"]) : this.value()));
        break;
      case "timeline":
        if (this.chance(0.8)) block.columns = this.many(6, () => (this.chance(0.9) ? this.pick(["Jan", "Feb", "Q1"]) : this.value()));
        block.rows = this.many(3, () => (this.chance(0.9) ? { ...this.obj(["id", "label"]), bars: this.many(3, () => this.obj(["id", "label", "from", "to", "color"])) } : this.value()));
        break;
      case "base":
        block.source = this.chance(0.8) ? this.obj(["scope", "pageId"]) : this.value();
        block.filters = this.many(3, () => (this.chance(0.9) ? { ...this.obj(["key", "op"]), value: this.value() } : this.value()));
        block.sort = this.many(3, () => this.obj(["key", "dir"]));
        block.columns = this.many(4, () => this.pick(["title", " status ", "Status", "", "date", "title"]));
        block.boardColumns = this.many(4, () => this.pick(["Todo", "todo", " Done ", "", "ΣΑΣ", "σας"]));
        break;
      case "board":
        block.columns = this.many(3, () => (this.chance(0.9) ? this.obj(["id", "title"], ["c1", "c2"]) : this.value()));
        block.cards = this.many(3, () => (this.chance(0.9) ? { ...this.obj(["id", "title", "column", "deadline", "description"], ["c1", "c2"]), deadline: this.pick(["2024-01-02", " 2024-01-02 ", "soon", ""]), labels: this.chance(0.8) ? this.many(3, () => this.value()) : this.value(), subtasks: this.many(2, () => ({ ...this.obj(["id", "title", "done"]), children: this.many(2, () => this.obj(["id", "title", "done"])) })), comments: this.many(2, () => this.obj(["id", "text", "at", "author"])), attachments: this.many(2, () => ({ ...this.obj(["id", "name", "mime"]), src: this.pick(["data:application/pdf;base64,AAAA", "notes/a.pdf", "../x", "/abs", "c:\\x", "https://x", "javascript:x", "a/../b", ""]) })) } : this.value()));
        break;
      case "canvas":
        block.scene = this.scene();
        break;
      // A plugin's block: any JSON as its data (kept whole), its words as text.
      case "plugin":
        if (this.chance(0.9)) block.type = this.pick(["callout.callout", "x.y", "", 3]);
        if (this.chance(0.8)) block.data = this.chance(0.7) ? { tone: this.value(), items: this.many(3, () => this.value()), "2": this.value(), nested: { html: this.rich(), text: this.value() } } : this.value();
        break;
      case "graph":
        block.pageIds = this.chance(0.8) ? this.many(5, () => this.pick(["pg0", "pg1", "pgGone", "", "pg0", 3])) : this.value();
        break;
    }
    return block;
  }

  property(): unknown {
    if (this.chance(0.05)) return this.value();
    const key = this.pick(["status", " Status ", "STATUS", "date", "tags", "", "count", "done"]);
    const type = this.chance(0.7) ? this.pick(["text", "number", "list", "checkbox", "date", "other"]) : undefined;
    let value = this.value();
    // A date only `new Date` could read is declined by the native reader: keep most dates readable.
    if (type === "date" && typeof value === "string" && value.trim() && !/^\d{4}-\d{2}-\d{2}$/.test(value.trim()) && this.chance(0.7)) value = "2024-02-03";
    return { key, ...(type ? { type } : {}), value };
  }

  thread(): unknown {
    if (this.chance(0.05)) return this.value();
    return {
      ...this.obj(["id", "orphaned"], ["th1", "th2", "bad id!", "x".repeat(49)]),
      anchor: this.chance(0.9) ? this.obj(["blockId", "field", "start", "end", "quote"], ["b1"]) : this.value(),
      comments: this.many(3, () => (this.chance(0.9) ? this.obj(["id", "author", "at", "text", "edited"]) : this.value())),
      ...(this.chance(0.3) ? { resolved: this.chance(0.8) ? this.obj(["by", "at"]) : this.value() } : {}),
    };
  }

  page(index: number): unknown {
    if (this.chance(0.03)) return this.value();
    return {
      ...this.obj(["id", "title", "showTitle", "role", "orientation", "level", "folderKind"], [`pg${index}`, "pg0", "pg1"]),
      ...(this.chance(0.3) ? { folderKind: this.pick(["Project", "  Area  ", "😀".repeat(25), "x".repeat(50)]) } : {}),
      properties: this.chance(0.9) ? this.many(4, () => this.property()) : this.value(),
      ...(this.chance(0.2) ? { comments: this.many(3, () => this.obj(["id", "text", "at", "author"])) } : {}),
      ...(this.chance(0.2) ? { threads: this.many(3, () => this.thread()) } : {}),
      blocks: this.chance(0.95) ? this.many(6, () => this.block()) : this.value(),
    };
  }

  doc(): unknown {
    const r = this.next();
    if (r < 0.03) return this.value();
    if (r < 0.08) return { ...this.obj(["title"]), ...(this.chance(0.5) ? { page: this.obj(["width", "height"]) } : {}), elements: (this.diagram() as { elements?: unknown })?.elements ?? [] };
    return {
      ...this.obj(["title", "version"]),
      ...(this.chance(0.8) ? { print: this.chance(0.9) ? { ...this.obj(["size", "headerLeft", "headerRight", "pageNumbers", "fontFamily", "fontSize", "accent", "ink"]), margin: this.chance(0.8) ? this.obj(["top", "right", "bottom", "left"]) : this.value() } : this.value() } : {}),
      pages: this.chance(0.95) ? this.many(5, () => this.page(this.int(5))) : this.value(),
    };
  }
}

/** A document as a saved note carries it (or bare, as a `.noter.json`). */
export function asNoteText(raw: unknown, bare = false): string {
  const json = JSON.stringify(raw) ?? "null";
  return bare ? json : `<!doctype html><html><body><p>x</p>\n<script type="application/json" id="noter-document">\n${json.replace(/</g, "\\u003c")}\n</script></body></html>\n`;
}
