import { describe, expect, test } from "bun:test";
import { csvText, detectDelimiter, parseCsv, sqlIdentifier, sqlValue, toMarkdownTable, toSqlInserts } from "./csv";

describe("parseCsv", () => {
  test("quoted fields, doubled quotes and line breaks inside quotes", () => {
    expect(parseCsv('name,note\n"Smith, J","said ""hi""\nthen left"\n')).toEqual([
      ["name", "note"],
      ["Smith, J", 'said "hi"\nthen left'],
    ]);
  });
  test("guesses tab, semicolon and pipe delimiters", () => {
    expect(detectDelimiter("a\tb\n1\t2")).toBe("\t");
    expect(detectDelimiter("a;b;c\n1;2;3")).toBe(";");
    expect(detectDelimiter("a|b\n1|2")).toBe("|");
    expect(parseCsv("a;b\n1;2")).toEqual([["a", "b"], ["1", "2"]]);
  });
  test("skips blank lines and pads short rows", () => {
    expect(parseCsv("a,b,c\r\n\r\n1,2\r\n")).toEqual([["a", "b", "c"], ["1", "2", ""]]);
  });
  test("round-trips through csvText", () => {
    const rows = [["a", "b, c"], ['say "x"', " padded "]];
    expect(parseCsv(csvText(rows))).toEqual(rows);
  });
});

describe("Markdown", () => {
  test("pads columns and escapes pipes", () => {
    expect(toMarkdownTable([["Name", "Qty"], ["a|b", "10"]])).toBe("| Name | Qty |\n| ---- | --- |\n| a\\|b | 10  |\n");
  });
});

describe("SQL", () => {
  test("identifiers and literals", () => {
    expect(sqlIdentifier("user_id")).toBe("user_id");
    expect(sqlIdentifier("First name")).toBe('"First name"');
    expect(sqlValue("42")).toBe("42");
    expect(sqlValue("-3.5")).toBe("-3.5");
    expect(sqlValue("007")).toBe("'007'");
    expect(sqlValue("")).toBe("NULL");
    expect(sqlValue("true")).toBe("TRUE");
    expect(sqlValue("O'Brien")).toBe("'O''Brien'");
  });
  test("one INSERT per row, header naming the columns", () => {
    const rows = [["id", "First name"], ["1", "Ana"], ["2", "O'Brien"]];
    expect(toSqlInserts(rows, { table: "people" })).toBe(
      `INSERT INTO people (id, "First name") VALUES (1, 'Ana');\nINSERT INTO people (id, "First name") VALUES (2, 'O''Brien');\n`,
    );
  });
  test("multi-row and headerless", () => {
    expect(toSqlInserts([["1", "x"], ["2", ""]], { header: false, multiRow: true, table: "t" })).toBe(
      "INSERT INTO t (column_1, column_2) VALUES\n  (1, 'x'),\n  (2, NULL);\n",
    );
  });
  test("nothing to insert gives nothing", () => {
    expect(toSqlInserts([["only", "header"]])).toBe("");
    expect(toSqlInserts([])).toBe("");
  });
});
