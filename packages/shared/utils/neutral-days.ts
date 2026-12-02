import { addDays, dayDiff } from './game/day-prng.js';

export type NeutralWindow = { readonly start: string; readonly end: string };

export const NEUTRAL_WINDOWS: readonly NeutralWindow[] = [
  { start: '2026-11-22T19:55:00.000Z', end: '2026-11-30T10:29:00.000Z' },
];

export type NeutralDayRange = { readonly from: string; readonly until: string };

const utcKey = (instant: Date): string => instant.toISOString().slice(0, 10);

const localDayKey = (instant: Date, timeZone: string | null | undefined): string => {
  if (!timeZone) return utcKey(instant);
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(instant);
    const read = (type: string): string | undefined => parts.find((part) => part.type === type)?.value;
    const [year, month, day] = [read('year'), read('month'), read('day')];
    return year && month && day ? `${year}-${month}-${day}` : utcKey(instant);
  } catch {
    return utcKey(instant);
  }
};

export const neutralDaysIn = (timeZone: string | null | undefined): readonly NeutralDayRange[] =>
  NEUTRAL_WINDOWS.map((window) => ({
    from: localDayKey(new Date(window.start), timeZone),
    until: localDayKey(new Date(window.end), timeZone),
  }));

export const isNeutralDay = (dayKey: string, timeZone: string | null | undefined): boolean =>
  neutralDaysIn(timeZone).some((range) => range.from <= dayKey && dayKey <= range.until);

export const overlapsNeutralWindow = (start: Date, end: Date): boolean =>
  NEUTRAL_WINDOWS.some((window) => start.getTime() < Date.parse(window.end) && Date.parse(window.start) < end.getTime());

const daysOf = (range: NeutralDayRange, after: string, through: string): readonly string[] => {
  const first = range.from > after ? range.from : addDays(after, 1);
  const last = range.until < through ? range.until : through;
  const count = dayDiff(first, last) + 1;
  return count > 0 ? Array.from({ length: count }, (_, index) => addDays(first, index)) : [];
};

export function restedDay(params: {
  readonly day: string | null;
  readonly through: string;
  readonly ranges: readonly NeutralDayRange[];
}): string | null {
  const { day, through, ranges } = params;
  if (day === null || ranges.length === 0) return day;
  const rested = new Set(ranges.flatMap((range) => daysOf(range, day, through))).size;
  return rested > 0 ? addDays(day, rested) : day;
}
