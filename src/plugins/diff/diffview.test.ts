import { describe, expect, test } from "bun:test";
import { diffLines } from "./diff";
import { compareHtml, diffHtml } from "./diffview";

describe("diffHtml", () => {
  test("rows, signs, escaped text and word marks", () => {
    const html = diffHtml(diffLines("keep\nold <x> word\ngone", "keep\nnew <x> word\nadded\nmore"), { a: "A<1>", b: "B" });
    expect(html).toContain("+3 −2");
    expect(html).toContain("A&lt;1&gt;");
    expect(html).toContain("&lt;x&gt;");
    expect(html).not.toContain("<x>");
    expect(html).toMatch(/<span style="[^"]*">old<\/span>/);
    expect(html).toMatch(/<span style="[^"]*">new<\/span>/);
    expect(html).toContain(">added<");
    expect((html.match(/<tr/g) ?? []).length).toBe(6);
  });
  test("no names, deletions only", () => {
    const html = diffHtml(diffLines("a\nb", "a"));
    expect(html).toContain("+0 −1");
    expect(html).not.toContain("→");
  });
});

describe("what is drawn is bounded", () => {
  const lines = (count: number, name: (i: number) => string) => Array.from({ length: count }, (_, i) => name(i)).join("\n");
  const rows = (html: string) => html.match(/<tr/g)?.length ?? 0;
  const numbers = (html: string) => [...html.matchAll(/<tr[^>]*><td[^>]*>(\d*)<\/td><td[^>]*>(\d*)<\/td>/g)].map((match) => `${match[1]}|${match[2]}`);

  test("a long text: unchanged lines are folded, the numbers go on after them", () => {
    const a = lines(9_000, (i) => `line ${i + 1}`);
    const html = diffHtml(diffLines(a, a.replace("line 5000\n", "changed\n")));
    expect(numbers(html)).toEqual(["|", "4997|4997", "4998|4998", "4999|4999", "5000|", "|5000", "5001|5001", "5002|5002", "5003|5003", "|"]);
    expect(html).toContain("… 4,996 unchanged lines");
    expect(html).toContain("… 3,997 unchanged lines");
    expect(html).not.toContain("more than is shown");
  });

  test("all of it different: it ends with a line that says so", () => {
    const html = diffHtml(diffLines(lines(20_000, (i) => `a${i}`), lines(20_000, (i) => `b${i}`)));
    expect(rows(html)).toBeLessThan(2_100);
    expect(html).toContain("more than is shown");
    expect(html).toContain("+20000 −20000");
  });

  test("one line of 2 MB against another: only the part that changed", () => {
    const text = "word ".repeat(400_000);
    const html = diffHtml(diffLines(text, `${text.slice(0, 1_000_000)}\u{1F600}<new>${text.slice(1_000_000)}`));
    expect(html).toContain("\u{1F600}&lt;new&gt;</span>");
    expect(html.length).toBeLessThan(5_000);
  });

  test("two unlike lines of 52 KB: under 100 MB more", () => {
    const json = (salt: number) => JSON.stringify(Array.from({ length: 1_300 }, (_, i) => ({ id: (i * 7919 * salt) % 100_003, name: `n${(i * salt) % 977}` }))).slice(0, 52_000);
    Bun.gc(true);
    const before = process.memoryUsage.rss();
    const html = diffHtml(diffLines(json(3), json(17)));
    expect(html.length).toBeLessThan(3_000_000);
    expect(process.memoryUsage.rss() - before).toBeLessThan(100e6);
  });
  test("too different to find the least that changed, it says so; else it does not", () => {
    const text = (salt: number) => lines(60_000, (i) => `${(i * 7919 * salt) % 50_021}`);
    expect(compareHtml(text(3), text(17))).toContain("Compared coarsely");
    expect(compareHtml("a\nb", "a\nc")).not.toContain("coarsely");
  });
});
