import { describe, expect, test } from "bun:test";
import { formatDate, parseDate, readDate, todayIso } from "./dates";

/** What `run` prints in a process of its own that lives in `zone`. */
function inZone(zone: string, run: string): unknown {
  const child = Bun.spawnSync([process.execPath, "-e", run], { cwd: import.meta.dir, env: { ...process.env, TZ: zone } });
  if (!child.success) throw new Error(child.stderr.toString());
  return JSON.parse(child.stdout.toString());
}

const WRITTEN = {
  "2026-03-05": "2026-03-05",
  "2026-3-5": "2026-03-05",
  "2026-03-05T23:30:00Z": "2026-03-05",
  "05.03.2026": "2026-03-05",
  "5/3/2026": "2026-03-05",
  "03/25/2026": "2026-03-25",
  "2026/03/05": "2026-03-05",
  "March 5, 2026": "2026-03-05",
  "1 Mar 2026": "2026-03-01",
  "Thu Mar 05 2026 23:30:00 GMT-0800": "2026-03-05",
};
const NOT_DATES = ["", "soon", "Room 12", "Model 2026", "2026", "2026-03", "Mar 2026", "31 Feb 2026", "31.02.2026", "May Smith 5 2026", "5 people", "{{date}}"];

describe("readDate", () => {
  test("keeps the text of what is no date to itself: null", () => {
    for (const text of NOT_DATES) expect([text, readDate(text)]).toEqual([text, null]);
  });

  test.each(["Europe/Bucharest", "America/New_York", "UTC"])("reads the day that is written, in %s", (zone) => {
    const script = `
      import { formatDate, parseDate, readDate, todayIso } from "./dates";
      import { coerce } from "./properties";
      import { passes } from "./bases";
      const field = (value) => ({ type: "date", value });
      console.log(JSON.stringify({
        zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        read: Object.fromEntries(${JSON.stringify(Object.keys(WRITTEN))}.map((text) => [text, readDate(text)])),
        coerced: ["05.03.2026", "March 5, 2026", "next week"].map((text) => coerce(text, "date")),
        onTheDay: passes(field("2026-03-05"), { key: "due", op: "is", value: "March 5, 2026" }, "2026-01-01"),
        before: passes(field("05.03.2026"), { key: "due", op: "before", value: "5 Mar 2026" }, "2026-01-01"),
        midnight: todayIso(new Date(2026, 2, 5)),
      }));`;
    expect(inZone(zone, script)).toEqual({
      zone,
      read: WRITTEN,
      coerced: ["2026-03-05", "2026-03-05", "next week"],
      onTheDay: true,
      before: false,
      midnight: "2026-03-05",
    });
  });

  test("today is the local day", () => {
    const now = new Date();
    expect(todayIso(now).endsWith(String(now.getDate()).padStart(2, "0"))).toBe(true);
  });
});

test("a year of two digits is one of this century, read as written; any other is written out", () => {
  expect(formatDate("2026-10-19", true)).toBe("Mon 19 Oct 26");
  expect(formatDate("2100-12-31")).toBe("31 Dec 2100");
  expect(formatDate("1999-01-02")).toBe("2 Jan 1999");
  expect(parseDate("31.12.99")).toBe("2099-12-31");
});
