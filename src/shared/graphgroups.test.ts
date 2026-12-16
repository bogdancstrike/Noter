import { describe, expect, test } from "bun:test";
import { groupColour, groupMatcher, matchesQuery, normalizeGroups, parseGroupQuery, type GroupSubject } from "./graphgroups";

const page = (title: string, path: string[], tags: string[] = []): GroupSubject => ({ title, path: [...path, title], tags });

const errors = page("Error codes", ["Payments", "API"], ["Area/Work", "draft"]);
const retro = page("Sprint retro", ["Team"], ["meeting"]);

describe("parseGroupQuery", () => {
  test("reads fields, quotes and negation", () => {
    expect(parseGroupQuery('tag:#Area/Work -title:"two words" path:Payments/API plain')).toEqual([
      { field: "tag", value: "area/work", negate: false },
      { field: "title", value: "two words", negate: true },
      { field: "path", value: "payments/api", negate: false },
      { field: "text", value: "plain", negate: false },
    ]);
  });

  test("an empty query has no terms", () => {
    expect(parseGroupQuery("   ")).toEqual([]);
    expect(parseGroupQuery("tag:#")).toEqual([]);
  });
});

describe("matchesQuery", () => {
  test("tag: matches the tag and tags nested under it, ignoring case and #", () => {
    expect(matchesQuery("tag:#area", errors)).toBe(true);
    expect(matchesQuery("tag:area/work", errors)).toBe(true);
    expect(matchesQuery("tag:#are", errors)).toBe(false);
    expect(matchesQuery("tag:#meeting", errors)).toBe(false);
  });

  test("path: is a prefix of the directory titles", () => {
    expect(matchesQuery("path:Payments", errors)).toBe(true);
    expect(matchesQuery("path:payments/api", errors)).toBe(true);
    expect(matchesQuery("path:Payments/API/Error codes", errors)).toBe(true);
    expect(matchesQuery("path:API", errors)).toBe(false);
    expect(matchesQuery("path:Team", errors)).toBe(false);
  });

  test("title: and plain text look in the title", () => {
    expect(matchesQuery("title:retro", retro)).toBe(true);
    expect(matchesQuery("RETRO", retro)).toBe(true);
    expect(matchesQuery("title:payments", errors)).toBe(false);
  });

  test("terms all have to match; - turns one around", () => {
    expect(matchesQuery("path:Payments tag:#draft", errors)).toBe(true);
    expect(matchesQuery("path:Payments -tag:#draft", errors)).toBe(false);
    expect(matchesQuery("-tag:#draft", retro)).toBe(true);
  });

  test("an empty query matches nothing", () => {
    expect(matchesQuery("", errors)).toBe(false);
  });
});

describe("groupColour and groupMatcher", () => {
  const groups = [
    { query: "", color: "#000000" },
    { query: "tag:#meeting", color: "#ff0000" },
    { query: "path:Payments", color: "#00ff00" },
    { query: "error", color: "#0000ff" },
  ];

  test("the first matching group wins; none gives null", () => {
    expect(groupColour(groups, retro)).toBe("#ff0000");
    expect(groupColour(groups, errors)).toBe("#00ff00");
    expect(groupColour(groups, page("Other", []))).toBeNull();
    expect(groupColour([], errors)).toBeNull();
  });

  test("the matcher gives the index of the group", () => {
    const match = groupMatcher(groups);
    expect(match(retro)).toBe(1);
    expect(match(errors)).toBe(2);
    expect(match(page("Other", []))).toBe(-1);
  });
});

describe("normalizeGroups", () => {
  test("keeps well-formed rows and mends bad colours", () => {
    expect(normalizeGroups("x")).toEqual([]);
    expect(normalizeGroups([{ query: "a", color: "#ABCDEF" }, null, { query: 3, color: "red" }])).toEqual([
      { query: "a", color: "#abcdef" },
      { query: "", color: "#5b8def" },
    ]);
  });
});
