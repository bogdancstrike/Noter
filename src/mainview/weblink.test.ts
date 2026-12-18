import { beforeAll, describe, expect, test } from "bun:test";
import { boot } from "../../test/app";
import { webLinkAt } from "./editor";
import { isWebAddress } from "../shared/textops";

beforeAll(boot);

function fieldWith(html: string): HTMLElement {
  const field = document.createElement("div");
  field.innerHTML = html;
  document.body.append(field);
  return field;
}

describe("right-click › Open in browser", () => {
  test("the link the caret is in, or selected words that are an address", () => {
    const field = fieldWith('see <a href="https://example.com/a">the site</a> and <a href="#pg1">a page</a>');
    const selection = getSelection()!;
    selection.collapse(field.querySelector("a")!.firstChild!, 2);
    expect(webLinkAt(field, selection, "")).toBe("https://example.com/a");
    selection.collapse(field.querySelectorAll("a")[1]!.firstChild!, 1);
    expect(webLinkAt(field, selection, "")).toBeNull();
    expect(webLinkAt(field, null, "example.org/docs")).toBe("https://example.org/docs");
    expect(webLinkAt(field, null, "www.example.org")).toBe("https://www.example.org");
    expect(webLinkAt(field, null, "me@example.org")).toBe("mailto:me@example.org");
    expect(webLinkAt(field, null, "just words")).toBeNull();
    field.remove();
  });

  test("only web and mail addresses reach the system's opener", () => {
    expect(isWebAddress("https://example.com")).toBe(true);
    expect(isWebAddress("mailto:a@b.co")).toBe(true);
    expect(isWebAddress("/usr/bin/xterm")).toBe(false);
    expect(isWebAddress("file:///etc/passwd")).toBe(false);
    expect(isWebAddress("https://a b")).toBe(false);
  });
});
