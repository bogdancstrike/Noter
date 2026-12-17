import { describe, expect, test } from "bun:test";
import { paragraph } from "../../shared/document";
import { activateAll, docWith, fakeApi, fieldOf, type FakeField } from "../fakeapi";
import links from "./index";

async function setup(field: FakeField | null, options: { clipboard?: string; answers?: (string | null)[]; blocks?: ReturnType<typeof paragraph>[] } = {}) {
  const { doc } = docWith(options.blocks ?? [paragraph("text")], "Links page");
  const api = fakeApi({ doc, field, clipboard: options.clipboard, answers: options.answers });
  await activateAll(api, links);
  return api;
}

describe("links commands", () => {
  test("paste URL over a rich selection, and over code as Markdown", async () => {
    const rich = await setup(fieldOf("words", "rich"), { clipboard: "https://a.io/x" });
    await rich.run("link-tools.paste-url");
    expect(rich.field!.text).toBe('<a href="https://a.io/x">words</a>');
    const codeField = await setup(fieldOf("words", "code"), { clipboard: "https://a.io/x" });
    await codeField.run("link-tools.paste-url");
    expect(codeField.field!.text).toBe("[words](https://a.io/x)");
  });
  test("paste URL with no selection titles the link from the address", async () => {
    const api = await setup(fieldOf("ab", "input", 1), { clipboard: "https://a.io/read-me" });
    await api.run("link-tools.paste-url");
    expect(api.field!.text).toBe("a[Read me — a.io](https://a.io/read-me)b");
  });
  test("paste URL refusals", async () => {
    const notUrl = await setup(fieldOf("x", "rich"), { clipboard: "hello" });
    await notUrl.run("link-tools.paste-url");
    expect(notUrl.toasts.at(-1)!.message).toMatch(/does not hold a web address/);
    const noField = await setup(null, { clipboard: "https://a.io" });
    await noField.run("link-tools.paste-url");
    expect(noField.toasts.at(-1)!.message).toMatch(/caret in some text/);
  });
  test("link selection asks for the address (prefilled from the clipboard)", async () => {
    const api = await setup(fieldOf("w", "code"), { clipboard: "https://c.io", answers: [null, "nope", "https://d.io"] });
    await api.run("link-tools.link-selection");
    expect(api.prompts[0]!.value).toBe("https://c.io");
    expect(api.field!.text).toBe("w");
    await api.run("link-tools.link-selection");
    expect(api.toasts.at(-1)!.message).toMatch(/not a web address/);
    await api.run("link-tools.link-selection");
    expect(api.field!.text).toBe("[w](https://d.io)");
    const empty = await setup(fieldOf("w", "code"));
    await empty.run("link-tools.link-selection");
    expect(empty.prompts[0]!.value).toBe("https://");
  });
  test("convert both ways", async () => {
    const api = await setup(fieldOf("go https://a.io/b-c", "code"));
    await api.run("link-tools.bare-to-markdown");
    expect(api.field!.text).toBe("go [B c — a.io](https://a.io/b-c)");
    await api.run("link-tools.markdown-to-bare");
    expect(api.field!.text).toBe("go https://a.io/b-c");
  });
  test("list links on the page, copied as Markdown", async () => {
    const api = await setup(null, { blocks: [paragraph('<a href="https://a.io">A &amp; B</a>')] });
    await api.run("link-tools.extract");
    expect(api.clipboard).toBe("- [A & B](https://a.io)");
    expect(api.shown[0]!.title).toBe("Links on Links page (copied as Markdown)");
    expect(api.shown[0]!.content).toContain("A &amp; B");
    const none = await setup(null);
    await none.run("link-tools.extract");
    expect(none.toasts.at(-1)!.message).toBe("This page has no links");
    none.docState.pages[0]!.title = "";
    none.docState.pages[0]!.blocks = [paragraph('<a href="u"></a>')];
    await none.run("link-tools.extract");
    expect(none.shown[0]!.title).toBe("Links on this page (copied as Markdown)");
  });
  test("remove links: rich selection, rich without one, Markdown text", async () => {
    const rich = await setup(fieldOf("a<b", "rich"));
    await rich.run("link-tools.remove");
    expect(rich.field!.text).toBe("a&lt;b");
    const caret = await setup(fieldOf("x", "rich", 0));
    await caret.run("link-tools.remove");
    expect(caret.toasts.at(-1)!.message).toMatch(/Select the linked words/);
    const text = await setup(fieldOf("[a](u) b", "code"));
    await text.run("link-tools.remove");
    expect(text.field!.text).toBe("a b");
  });
});
