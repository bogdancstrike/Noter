import { describe, expect, test } from "bun:test";
import { isBlank } from "./richtext";

describe("isBlank", () => {
  test("markup with no words is blank; any word is not", () => {
    expect(isBlank("")).toBe(true);
    expect(isBlank("<p><br></p>  &nbsp;")).toBe(true);
    expect(isBlank("<b>x</b>")).toBe(false);
  });
});
