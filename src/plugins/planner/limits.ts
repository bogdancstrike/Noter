/**
 * The dates a plan can hold. One place says it: what is typed is refused
 * outside them, what a file holds is brought back to them, and a schedule
 * stops at them (clock.ts), so every date a plan writes is a real one and
 * no walk over its days can be long.
 *
 * 1900 is the first year a workbook can hold; 2100 is the owner's limit
 * for how far a plan may go. DOM-free.
 */
import type { Project } from "../../shared/types";
import { dayNumber, isIsoDate, parseDate } from "../../shared/dates";

export const FIRST_DATE = "1900-01-01";
export const LAST_DATE = "2100-12-31";
export const FIRST_DAY = dayNumber(FIRST_DATE);
export const LAST_DAY = dayNumber(LAST_DATE);

const RANGE = `${FIRST_DATE} to ${LAST_DATE}`;

/** What programs write for "no date": the first and the last a .NET or SQL Server date can be. */
const NO_DATE = new Set(["0001-01-01", "9999-12-31"]);

/** Whether a plan can hold this date (ISO dates compare as text). */
export function inPlanRange(iso: string): boolean {
  return iso >= FIRST_DATE && iso <= LAST_DATE;
}

/** The nearest day a plan can hold. */
export function clampDay(day: number): number {
  return Math.max(FIRST_DAY, Math.min(LAST_DAY, day));
}

/** Why a date typed in (with a time after it or not) cannot be used, or null: also null for text that is no date, which its field says itself. */
export function dateProblem(text: string): string | null {
  const iso = parseDate(text.trim().replace(/[ T]\d{1,2}:\d{2}$/, ""));
  return iso && !inPlanRange(iso) ? `${iso} is outside the dates a plan can hold: ${RANGE}.` : null;
}

/** What a plan says when some of its tasks would run past its dates. */
export function stoppedText(count: number): string {
  return `${count} task${count === 1 ? " runs" : "s run"} past the dates a plan can hold (${RANGE}) and stop${count === 1 ? "s" : ""} there.`;
}

/** Where a plan keeps what was done to the dates of the file it came from, beside the file's other facts. */
const NOTICE = "Dates changed on reading";

/** The dates read from a file, counting the ones a plan cannot hold. */
export class FileDates {
  private moved = 0;
  private dropped = 0;

  /** A date as a plan can hold it: null when it is none, or stands for none. */
  read(value: unknown): string | null {
    if (!isIsoDate(value)) return null;
    if (inPlanRange(value)) return value;
    if (NO_DATE.has(value)) {
      this.dropped += 1;
      return null;
    }
    this.moved += 1;
    return value < FIRST_DATE ? FIRST_DATE : LAST_DATE;
  }

  /** Notes on the plan what was changed, when anything was. */
  tell(project: Project): void {
    const parts = [
      this.moved ? `${this.moved} date${this.moved === 1 ? "" : "s"} outside ${RANGE} brought back to it` : "",
      this.dropped ? `${this.dropped} date${this.dropped === 1 ? "" : "s"} that stand${this.dropped === 1 ? "s" : ""} for “none” (9999-12-31, 0001-01-01) left out` : "",
    ].filter(Boolean);
    if (!parts.length) return;
    project.properties = [...project.properties.filter((prop) => prop.label !== NOTICE), { label: NOTICE, value: parts.join("; ") }];
  }
}

/** What reading its file changed in a plan's dates, as a sentence; "" when nothing. */
export function dateNotice(project: Project): string {
  const value = project.properties.find((prop) => prop.label === NOTICE)?.value;
  return value ? `${value}.` : "";
}
