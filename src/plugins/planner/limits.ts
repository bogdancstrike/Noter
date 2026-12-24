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

/**
 * Where a plan keeps what reading its file just did to its dates, beside
 * the file's other facts; and the name that fact goes by once the note
 * was saved with the dates as they are now, and is read again.
 */
const NOTICE = "Dates changed on reading";
const EARLIER = "Dates changed when first read";

const some = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** The dates read from a file, counting the ones a plan cannot hold. */
export class FileDates {
  private moved = 0;
  private none = 0;
  private off = 0;

  /** A date as a plan can hold it: null when it is none, or stands for none. */
  read(value: unknown): string | null {
    if (!isIsoDate(value)) return null;
    if (inPlanRange(value)) return value;
    if (NO_DATE.has(value)) {
      this.none += 1;
      return null;
    }
    this.moved += 1;
    return value < FIRST_DATE ? FIRST_DATE : LAST_DATE;
  }

  /** The days off a plan can hold: one outside its dates is left out, never moved onto a day that is worked. */
  daysOff(days: string[]): string[] {
    const kept = days.filter(inPlanRange);
    this.off += days.length - kept.length;
    return kept;
  }

  /** Notes on the plan what was changed, when anything was; what an earlier reading changed is history. */
  tell(project: Project): void {
    const value = [
      this.moved && `${some(this.moved, "date", "dates")} outside ${RANGE} brought back to it`,
      this.off && `${some(this.off, "day off", "days off")} outside ${RANGE} left out`,
      this.none && `${some(this.none, "date that stands", "dates that stand")} for “none” (9999-12-31, 0001-01-01) left out`,
    ].filter(Boolean).join("; ");
    if (value) project.properties = [...project.properties.filter((prop) => prop.label !== NOTICE && prop.label !== EARLIER), { label: NOTICE, value }];
    else for (const prop of project.properties) if (prop.label === NOTICE) prop.label = EARLIER;
  }
}

/** What reading their file changed in the dates of plans, for the person opening it; "" when nothing. `inFile`: a save writes over that file. */
export function dateNotice(projects: Project[], inFile = false): string {
  const said = projects.flatMap((project) => {
    const value = project.properties.find((prop) => prop.label === NOTICE)?.value;
    return value ? [projects.length > 1 ? `“${project.name}”: ${value}` : value] : [];
  });
  if (!said.length) return "";
  return `Dates were changed in opening: ${said.join(". ")}.${inFile ? " The file keeps the old dates until you save it." : ""}`;
}
