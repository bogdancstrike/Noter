import { describe, expect, test } from "bun:test";
import { emptyDoc, image, newPage } from "./document";
import { buildSite } from "./sitebuilder";

describe("pictures that cannot be written out", () => {
  test("a data URI with a broken escape stays inline and makes no file", () => {
    const doc = emptyDoc("N");
    const pic = image("", "broken");
    pic.src = "data:image/svg+xml,%E0%A4%A";
    doc.pages = [newPage("Pics", [pic])];
    const site = buildSite([{ title: "N", doc }], { title: "Site" });
    const page = site.files.find((entry) => entry.path === "pics/index.html")!.content;
    expect(page).toContain("data:image/svg+xml,%E0%A4%A");
    expect(site.files.some((entry) => entry.path.startsWith("assets/media/"))).toBe(false);
  });
});
