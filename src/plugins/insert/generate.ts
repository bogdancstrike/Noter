/** What the insert plugin makes: dates, ids, filler text. Pure, DOM-free. */

const pad = (value: number, size = 2) => String(value).padStart(size, "0");

/** 2026-12-16 (local time). */
export function isoDay(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** 14:05 (local time). */
export function clockTime(date: Date): string {
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** 2026-12-16T14:05:09+02:00: ISO 8601 with the local offset. */
export function isoTimestamp(date: Date): string {
  const offset = -date.getTimezoneOffset();
  const sign = offset >= 0 ? "+" : "-";
  const abs = Math.abs(offset);
  return `${isoDay(date)}T${clockTime(date)}:${pad(date.getSeconds())}${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

/** Wednesday, 16 December 2026 */
export function longDay(date: Date, locale?: string): string {
  return date.toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
}

/** A random (version 4) UUID. */
export function uuid(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const LOREM_FIRST = "Lorem ipsum dolor sit amet, consectetur adipiscing elit.";
const LOREM_WORDS = (
  "sed do eiusmod tempor incididunt ut labore et dolore magna aliqua enim ad minim veniam quis nostrud " +
  "exercitation ullamco laboris nisi aliquip ex ea commodo consequat duis aute irure in reprehenderit " +
  "voluptate velit esse cillum fugiat nulla pariatur excepteur sint occaecat cupidatat non proident sunt " +
  "culpa qui officia deserunt mollit anim id est laborum"
).split(" ");

/** A small deterministic generator, so the same seed gives the same filler. */
function seeded(seed: number): () => number {
  let state = seed >>> 0 || 1;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 0x100000000;
  };
}

/** `count` paragraphs of lorem ipsum; the first starts the classic way. */
export function loremIpsum(count = 1, seed = 42): string {
  const random = seeded(seed);
  const sentence = () => {
    const length = 6 + Math.floor(random() * 10);
    const words = Array.from({ length }, () => LOREM_WORDS[Math.floor(random() * LOREM_WORDS.length)]!);
    const text = words.join(" ");
    return `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
  };
  const paragraphs: string[] = [];
  for (let p = 0; p < Math.max(1, count); p++) {
    const sentences = Array.from({ length: 4 + Math.floor(random() * 3) }, sentence);
    if (p === 0) sentences[0] = LOREM_FIRST;
    paragraphs.push(sentences.join(" "));
  }
  return paragraphs.join("\n\n");
}
