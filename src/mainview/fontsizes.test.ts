/** Audit A13: no text in the app's own stylesheets is set smaller than 11px. */
import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

test("no font-size under 11px in the view's stylesheets", () => {
  const small: string[] = [];
  for (const name of readdirSync(import.meta.dir).filter((file) => file.endsWith(".css"))) {
    const css = readFileSync(join(import.meta.dir, name), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    for (const match of css.matchAll(/font-size:\s*([\d.]+)px/g)) {
      if (Number(match[1]) < 11) small.push(`${name}: ${match[0]}`);
    }
  }
  expect(small).toEqual([]);
});
