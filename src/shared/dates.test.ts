import { expect, test } from "bun:test";
import { formatDate, parseDate } from "./dates";

test("a year of two digits is one of this century, read as written; any other is written out", () => {
  expect(formatDate("2026-10-19", true)).toBe("Mon 19 Oct 26");
  expect(formatDate("2100-12-31")).toBe("31 Dec 2100");
  expect(formatDate("1999-01-02")).toBe("2 Jan 1999");
  expect(parseDate("31.12.99")).toBe("2099-12-31");
});
