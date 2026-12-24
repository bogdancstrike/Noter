import { describe, expect, test } from "bun:test";
import { newPage } from "./document";
import {
  coerce,
  displayValue,
  emptyValue,
  inferType,
  normalizeProperties,
  propertyKeys,
  propertyOf,
} from "./properties";
import { PROPERTY_TYPES, type DocPage, type PageProperty } from "./types";

function pageWith(...properties: PageProperty[]): DocPage {
  const page = newPage("Page");
  page.properties = properties;
  return page;
}

describe("empty values", () => {
  test("each type starts with a value of its own shape", () => {
    expect(emptyValue("text")).toBe("");
    expect(emptyValue("date")).toBe("");
    expect(emptyValue("number")).toBeNull();
    expect(emptyValue("list")).toEqual([]);
    expect(emptyValue("checkbox")).toBe(false);
  });
});

describe("coerce", () => {
  test("numbers: from text and lists; anything else is null", () => {
    expect(coerce(42, "number")).toBe(42);
    expect(coerce(" 3.5 ", "number")).toBe(3.5);
    expect(coerce(["7", "8"], "number")).toBe(7);
    expect(coerce("", "number")).toBeNull();
    expect(coerce("   ", "number")).toBeNull();
    expect(coerce("seven", "number")).toBeNull();
    expect(coerce(Number.POSITIVE_INFINITY, "number")).toBeNull();
    expect(coerce(Number.NaN, "number")).toBeNull();
    expect(coerce(null, "number")).toBeNull();
  });

  test("checkboxes: booleans, and the words that mean yes", () => {
    expect(coerce(true, "checkbox")).toBe(true);
    for (const yes of ["true", "YES", "1", "on", "x", "Done", " yes "]) expect(coerce(yes, "checkbox")).toBe(true);
    for (const no of ["false", "no", "0", "", "maybe", null, undefined]) expect(coerce(no, "checkbox")).toBe(false);
  });

  test("lists: split text on commas, trim, drop empties", () => {
    expect(coerce("a, b ,,c ", "list")).toEqual(["a", "b", "c"]);
    expect(coerce([" x ", 2, ""], "list")).toEqual(["x", "2"]);
    expect(coerce("", "list")).toEqual([]);
    expect(coerce(null, "list")).toEqual([]);
  });

  test("dates: ISO kept, other dates made ISO, what is no date kept as text", () => {
    expect(coerce("2026-12-16", "date")).toBe("2026-12-16");
    expect(coerce(" 2026-12-16 ", "date")).toBe("2026-12-16");
    expect(coerce("2026-12-16T10:00:00Z", "date")).toBe("2026-12-16");
    expect(coerce("not a date", "date")).toBe("not a date");
    expect(coerce("", "date")).toBe("");
    expect(coerce(null, "date")).toBe("");
  });

  test("text: lists joined, nothing becomes empty", () => {
    expect(coerce(["a", "b"], "text")).toBe("a, b");
    expect(coerce(12, "text")).toBe("12");
    expect(coerce(false, "text")).toBe("false");
    expect(coerce(null, "text")).toBe("");
    expect(coerce(undefined, "text")).toBe("");
  });

  test("changing type and back keeps what can be kept", () => {
    const list = coerce("red, green", "list");
    expect(coerce(list, "text")).toBe("red, green");
    expect(coerce(coerce("12", "number"), "text")).toBe("12");
  });
});

describe("display and inference", () => {
  test("display text for each type", () => {
    expect(displayValue({ key: "done", type: "checkbox", value: true })).toBe("Yes");
    expect(displayValue({ key: "done", type: "checkbox", value: false })).toBe("No");
    expect(displayValue({ key: "tags", type: "list", value: ["a", "b"] })).toBe("a, b");
    expect(displayValue({ key: "n", type: "number", value: null })).toBe("");
    expect(displayValue({ key: "n", type: "number", value: 0 })).toBe("0");
    expect(displayValue({ key: "d", type: "date", value: "2026-12-16" })).toBe("2026-12-16");
  });

  test("a raw value's type is guessed from its shape", () => {
    expect(inferType(true)).toBe("checkbox");
    expect(inferType(3)).toBe("number");
    expect(inferType(["a"])).toBe("list");
    expect(inferType("2026-12-16")).toBe("date");
    expect(inferType("16 Dec 2026")).toBe("text");
    expect(inferType(null)).toBe("text");
  });
});

describe("normalizeProperties", () => {
  test("anything but an array is no properties", () => {
    expect(normalizeProperties(undefined)).toEqual([]);
    expect(normalizeProperties({ key: "x" })).toEqual([]);
  });

  test("drops nameless and duplicate keys (ignoring case), trims names", () => {
    const out = normalizeProperties([
      { key: " status ", type: "text", value: "open" },
      { key: "Status", type: "text", value: "closed" },
      { key: "", type: "text", value: "x" },
      { type: "text", value: "y" },
      null,
      42,
    ]);
    expect(out).toEqual([{ key: "status", type: "text", value: "open" }]);
  });

  test("a known type is kept and the value fixed to it; an unknown type is inferred", () => {
    expect(
      normalizeProperties([
        { key: "count", type: "number", value: "5" },
        { key: "tags", type: "list", value: "a, b" },
        { key: "due", type: "weird", value: "2026-01-02" },
        { key: "ok", value: true },
      ]),
    ).toEqual([
      { key: "count", type: "number", value: 5 },
      { key: "tags", type: "list", value: ["a", "b"] },
      { key: "due", type: "date", value: "2026-01-02" },
      { key: "ok", type: "checkbox", value: true },
    ]);
  });

  test("every value comes out in its type's shape", () => {
    const raw = PROPERTY_TYPES.flatMap((type, i) =>
      [null, "x", 1, ["a"], true].map((value, j) => ({ key: `k${i}-${j}`, type, value })),
    );
    for (const property of normalizeProperties(raw)) {
      const { type, value } = property;
      if (type === "number") expect(value === null || typeof value === "number").toBe(true);
      else if (type === "checkbox") expect(typeof value).toBe("boolean");
      else if (type === "list") expect(Array.isArray(value)).toBe(true);
      else expect(typeof value).toBe("string");
    }
  });
});

describe("looking properties up", () => {
  test("propertyOf finds a key ignoring case and spaces", () => {
    const page = pageWith({ key: "Status", type: "text", value: "open" });
    expect(propertyOf(page, " status ")?.value).toBe("open");
    expect(propertyOf(page, "owner")).toBeUndefined();
  });

  test("propertyKeys lists each name once with the type most pages give it", () => {
    const pages = [
      pageWith({ key: "Due", type: "date", value: "2026-01-01" }, { key: "tags", type: "list", value: [] }),
      pageWith({ key: "due", type: "date", value: "" }),
      pageWith({ key: "DUE", type: "text", value: "soon" }),
    ];
    expect(propertyKeys(pages)).toEqual([
      { key: "Due", type: "date" },
      { key: "tags", type: "list" },
    ]);
    expect(propertyKeys([])).toEqual([]);
  });
});
