import type { DayRules } from "../../mainview/datepicker";
import type { ProjectCalendar } from "../../shared/types";
import { offsetToMinutes, workCalendar } from "./project";

/** The times a working day offers, every half hour, as minutes past midnight. */
export function workingTimes(hoursPerDay: number, end: boolean): number[] {
  const slots = Math.round(hoursPerDay * 2);
  const times: number[] = [];
  for (let n = 0; n <= slots; n += 1) times.push(offsetToMinutes(n / slots, hoursPerDay, end && n > 0));
  return [...new Set(times)];
}

/** A plan's calendar as the date picker asks it: its days off shaded, the times of its working day offered. */
export function dayRules(calendar: ProjectCalendar): DayRules {
  const work = workCalendar(calendar);
  return {
    isWork: (day) => work.isWork(day),
    holidays: calendar.holidays,
    times: (end) => workingTimes(calendar.hoursPerDay, end),
  };
}
