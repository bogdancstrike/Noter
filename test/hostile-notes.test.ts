/**
 * A note made to break out of the page it is printed on: every string of a
 * note with every kind of block, one at a time, holding a tag, an attribute or
 * the end of the stylesheet. What the saved file, every export theme (the PDF's
 * page) and an embed's preview make of it is read by a real HTML parser.
 */
import { expect, test } from "bun:test";
import { embeddedMarkup } from "../src/shared/blocks";
import { defaultCanvas, makeCaption, makeEntity, makeField, makeLegend, makeLink, makeLinkMark, makeNode, makeZone } from "../src/shared/diagram";
import * as D from "../src/shared/document";
import { resolveEmbed } from "../src/shared/embeds";
import { BUILTIN_PRESETS } from "../src/shared/exportpresets";
import { presetHtml } from "../src/shared/exportthemes";
import { addCard, boardBlock } from "../src/shared/kanban";
import { makeRack } from "../src/shared/rack";
import { makeActor, makeDivider, makeFragment, makeMessage, makeNote, makeSection } from "../src/shared/sequence";
import { normalizeDoc, toHtml } from "../src/shared/serialize";
import type { Block, NoterDoc } from "../src/shared/types";

const svg = `<svg xmlns="http://www.w3.org/2000/svg"><text>hi</text></svg>`;

/** A note with a block of every kind, as JSON has it. */
function everyKind(): Record<string, unknown> {
  const [a, b] = [makeNode({ label: "a", text: "b", icon: "lucide:server", iconColor: "#123" }), makeNode({ x: 300 })];
  const end = (nodeId: string) => ({ nodeId, port: "auto" as const, anchor: null, field: null, x: 0, y: 0 });
  const marks = [makeLinkMark({ text: "t", color: "#fff" }), makeLinkMark({ kind: "glyph" }), makeLinkMark({ kind: "icon", icon: "lucide:server" })];
  const drawing = {
    canvas: { ...defaultCanvas(), showGrid: true },
    elements: [
      makeZone({ label: "z" }), a, b, makeLink(end(a.id), end(b.id), { label: "l", fromPort: "p", toPort: "q", weight: "3", marks }), makeCaption({ text: "cap" }),
      makeEntity({ name: "E", note: "n", fields: [makeField({ name: "f", type: "int" })] }),
      makeLegend({ title: "L", entries: [{ id: "q", label: "e", stroke: "#000", strokeWidth: 1, dash: "solid", router: "straight" }] }),
      makeRack({ title: "R", items: [{ id: "i", label: "srv", kind: "server", unit: 1, size: 2, color: "#123456" }] }),
    ],
  };
  const [one, two] = [makeActor({ name: "A" }), makeActor({ name: "B", kind: "database" })];
  const steps = [
    makeMessage({ from: one.id, to: two.id, label: "m", activate: true }), makeNote({ over: [one.id], text: "n" }), makeDivider("d"),
    makeFragment({ label: "f", sections: [makeSection({ label: "s", steps: [makeMessage({ from: two.id, to: one.id, label: "r" })] })] }),
  ];
  const board = boardBlock("B");
  const card = addCard(board, board.columns[0]!.id, "card");
  Object.assign(card, { deadline: "2026-01-01", labels: ["x"], description: "d", subtasks: [{ id: "s1", title: "sub", done: false, children: [] }] });
  const contents = D.contents();
  contents.entries = [D.contentsEntry("t", 0, "1", "pgx", "")];
  const page = D.newPage("page", [
    D.heading("h", 1), D.paragraph('p <a href="https://x.dev">l</a> <span class="cmt" data-c="t1">c</span>'), D.list("todo", ["a"]), D.list("plain", ["a"]), D.table(2, 2), D.quote("q", "c"), D.code("let a=1", "js"),
    { ...D.code("graph", "mermaid"), svg }, D.divider(), D.diagramBlock(drawing, "cap"), { ...D.image("https://x.dev/y.png", "alt"), caption: "c" },
    D.sequenceBlock({ actors: [one, two], steps, spacing: 170, activations: true, numbered: true, background: "#fff" }, "c"), D.cover("T", "s", [D.coverField("a", "b")]), contents, D.timeline(), board,
    D.canvasBlock({ elements: [], appState: {}, files: {} } as never, "c", svg), D.graphBlock(null), D.baseBlock({ title: "b" }),
    { kind: "plugin", id: "pb1", type: "callout.callout", data: {}, text: "w" }, { kind: "project", id: "pj", caption: "c", project: { name: "n", tasks: [] } } as unknown as Block, { kind: "spaceship", id: "sp", caption: "c" } as unknown as Block,
  ]);
  page.properties = [{ key: "k", type: "text", value: "v" } as never];
  page.threads = [{ id: "t1", anchor: { blockId: page.blocks[1]!.id, field: 0, start: 4, end: 5, quote: "c" }, comments: [{ id: "c1", author: "A", at: "2026-01-01", text: "w" }] }];
  const doc = D.emptyDoc("title");
  doc.pages = [page, D.newPage("two", [D.embedBlock(page.id, null)])];
  doc.print.headerLeft = "left";
  return JSON.parse(JSON.stringify(doc)) as Record<string, unknown>;
}

type Path = (string | number)[];

function strings(value: unknown, path: Path = []): Path[] {
  if (typeof value === "string") return [path];
  return value && typeof value === "object" ? Object.entries(value).flatMap(([key, inner]) => strings(inner, [...path, key])) : [];
}

function withString(raw: Record<string, unknown>, path: Path, change: (old: string) => string): Record<string, unknown> {
  const copy = structuredClone(raw);
  let at = copy as Record<string, any>;
  for (const key of path.slice(0, -1)) at = at[key]!;
  at[path.at(-1)!] = change(at[path.at(-1)!] as string);
  return copy;
}

/** What the page's parser finds that no note may put there. */
async function planted(html: string): Promise<string[]> {
  const found: string[] = [];
  let sheets = 0;
  const rewriter = new HTMLRewriter().on("*", {
    element(el) {
      if (el.tagName === "style") sheets += 1;
      const names = [...el.attributes].map(([name]) => name);
      if (el.tagName === "xss" || names.includes("onx")) found.push(`<${el.tagName} ${names.join(" ")}>`);
    },
  });
  await rewriter.transform(new Response(html)).text();
  if (sheets > 2) found.push(`${sheets} style elements`);
  return found;
}

const HOSTILE: ((old: string) => string)[] = [
  () => `zz"><xss onx=1>`, (old) => `${old}"><xss onx=1>`, () => `</style><style><xss onx=1>`, () => `x" onx=1 y="`, () => `x' onx=1 y='`, () => `<xss onx=1 ">`, () => `<b onx=1 '>`, () => `&quot;&gt;&lt;xss onx=1&gt;`, () => `red;}</style><xss onx=1>`,
];

const raw = everyKind();
const paths = strings(raw);

test("no string of a note gets a tag, an attribute or a stylesheet of its own into the saved file", async () => {
  expect(paths.length).toBeGreaterThan(200);
  expect(await planted(`<p><xss onx=1></p>`)).toHaveLength(1);
  const got = new Set<string>();
  for (const path of paths) {
    for (const change of HOSTILE) {
      const doc = normalizeDoc(withString(raw, path, change));
      if (doc) for (const what of await planted(toHtml(doc, new Date(0), { comments: true }))) got.add(`${path.join(".")}: ${what}`);
    }
  }
  expect([...got]).toEqual([]);
}, 60_000);

test("nor into the page a PDF is printed from, in any theme, nor into an embed's preview", async () => {
  // Every string at once, once for each way in.
  for (const change of HOSTILE) {
    const all = paths.filter((path) => path.at(-1) !== "kind").reduce((doc, path) => withString(doc, path, change), raw);
    for (const read of [all, withString(raw, ["title"], change)]) {
      const doc = normalizeDoc(read) as NoterDoc;
      for (const preset of BUILTIN_PRESETS) {
        const loud = { ...preset, includeComments: true, header: { left: change("{title}"), centre: "{title}", right: "{author}" }, watermark: change("w"), cover: { ...preset.cover, enabled: true, title: change("t"), subtitle: change("s"), author: change("a") } };
        expect(await planted(presetHtml(doc, loud, { project: change("p"), embedDoc: true }))).toEqual([]);
      }
      const embed = D.embedBlock(doc.pages[0]!.id, null);
      doc.pages[1]!.blocks.push(embed);
      const found = resolveEmbed(doc, embed, [doc.pages[1]!.id]);
      if (found.status === "ok") expect(await planted(embeddedMarkup(doc, found, "portrait"))).toEqual([]);
      else throw new Error(`the embed was not found: ${found.status}`);
    }
  }
}, 60_000);
