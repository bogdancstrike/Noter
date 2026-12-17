import { describe, expect, test } from "bun:test";
import {
  describeTimestamp,
  formatNow,
  fromUnix,
  isoToUnix,
  localTime,
  NOW_FORMATS,
  parseIso,
  readTimestamp,
  relativeTime,
  rfc2822,
  toIso,
  unixToIso,
} from "./time";

const MOMENT = new Date(Date.UTC(2026, 11, 17, 9, 30, 0));

describe("unix and ISO", () => {
  test("seconds and milliseconds are told apart", () => {
    expect(toIso(fromUnix("1797500000"))).toBe("2026-12-17T09:33:20Z");
    expect(toIso(fromUnix("1797500000123"))).toBe("2026-12-17T09:33:20.123Z");
    expect(toIso(fromUnix("-100000000"))).toBe("1966-10-31T14:13:20Z");
  });
  test("every timestamp in a text", () => {
    expect(unixToIso("a 1797500000 b 1797500000000, not 12345 or 1.797500000")).toBe(
      "a 2026-12-17T09:33:20Z b 2026-12-17T09:33:20Z, not 12345 or 1.797500000",
    );
    expect(() => unixToIso("nothing")).toThrow(/No Unix/);
  });
  test("ISO back to Unix", () => {
    expect(isoToUnix("at 2026-12-17T09:33:20Z.")).toBe("at 1797500000.");
    expect(isoToUnix("2026-12-17T09:33:20.5+00:00", true)).toBe("1797500000500");
    expect(isoToUnix("day 2026-12-17")).toBe(`day ${Date.UTC(2026, 11, 17) / 1000}`);
    expect(isoToUnix("local 2026-12-17 10:00")).toBe(`local ${new Date(2026, 11, 17, 10).getTime() / 1000}`);
    expect(isoToUnix("bad 2026-13-45 ok 2026-01-01Z")).toBe(`bad 2026-13-45 ok ${Date.UTC(2026, 0, 1) / 1000}`);
    expect(() => isoToUnix("none")).toThrow(/No ISO/);
    expect(parseIso("2026-99-99")).toBeNull();
  });
});

describe("relative time", () => {
  const now = MOMENT;
  const at = (seconds: number) => relativeTime(new Date(now.getTime() + seconds * 1000), now);
  test("past and future, each unit", () => {
    expect(at(10)).toBe("just now");
    expect(at(-60)).toBe("1 minute ago");
    expect(at(300)).toBe("in 5 minutes");
    expect(at(-2 * 3600)).toBe("2 hours ago");
    expect(at(3 * 86_400)).toBe("in 3 days");
    expect(at(-14 * 86_400)).toBe("2 weeks ago");
    expect(at(-90 * 86_400)).toBe("3 months ago");
    expect(at(2 * 365 * 86_400)).toBe("in 2 years");
    expect(at(50)).toBe("in 50 seconds");
  });
});

describe("formats", () => {
  test("local time and RFC 2822 follow the machine's zone", () => {
    const local = new Date(2026, 11, 17, 10, 5, 9);
    expect(localTime(local)).toMatch(/^2026-12-17 10:05:09 [+-]\d\d:\d\d$/);
    expect(rfc2822(local)).toMatch(/^Thu, 17 Dec 2026 10:05:09 [+-]\d{4}$/);
  });
  test("now formats", () => {
    expect(formatNow(MOMENT, "iso")).toBe("2026-12-17T09:30:00Z");
    expect(formatNow(MOMENT, "unix")).toBe(String(MOMENT.getTime() / 1000));
    expect(formatNow(MOMENT, "unix-ms")).toBe(String(MOMENT.getTime()));
    expect(formatNow(MOMENT, "utc")).toBe("Thu, 17 Dec 2026 09:30:00 GMT");
    expect(formatNow(MOMENT, "rfc2822")).toBe(rfc2822(MOMENT));
    expect(formatNow(MOMENT, "local")).toBe(localTime(MOMENT));
    expect(NOW_FORMATS).toHaveLength(6);
  });
  test("reading and describing a selection", () => {
    expect(readTimestamp(" 1797500000 ")!.getTime()).toBe(1797500000000);
    expect(readTimestamp("2026-12-17T09:30:00Z")!.getTime()).toBe(MOMENT.getTime());
    expect(readTimestamp("2026-12-17T09:30:00Z and more")).toBeNull();
    expect(readTimestamp("hello")).toBeNull();
    const text = describeTimestamp("2026-12-17T09:30:00Z", new Date(MOMENT.getTime() + 86_400_000));
    expect(text).toContain("ISO 8601 (UTC)   2026-12-17T09:30:00Z");
    expect(text).toContain("Relative         1 day ago");
    expect(text).toContain("Weekday");
    expect(() => describeTimestamp("x", MOMENT)).toThrow(/Select a Unix/);
  });
});
