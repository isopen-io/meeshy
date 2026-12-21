export type ClickPeriod = 'week' | 'month' | 'all';

export type ClickDay = { readonly day: Date; readonly count: number };

const PERIOD_DAYS: Readonly<Record<Exclude<ClickPeriod, 'all'>, number>> = { week: 7, month: 30 };
const LONGEST_SPAN = 365;
const DAY_MS = 86_400_000;

const startOfDay = (date: Date): Date => new Date(date.getFullYear(), date.getMonth(), date.getDate());
const dayKey = (date: Date): string => `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
const daysBack = (from: Date, offset: number): Date => new Date(from.getFullYear(), from.getMonth(), from.getDate() - offset);

const spanOf = (period: ClickPeriod, days: readonly Date[], today: Date): number | null => {
  if (period !== 'all') return PERIOD_DAYS[period];
  if (days.length === 0) return null;
  const first = days.reduce((min, day) => (day < min ? day : min));
  const elapsed = Math.round((today.getTime() - first.getTime()) / DAY_MS);
  return Math.min(Math.max(elapsed, 0) + 1, LONGEST_SPAN);
};

export function clickDays(clicks: readonly { readonly clickedAt: string }[], period: ClickPeriod, now: Date): readonly ClickDay[] {
  const today = startOfDay(now);
  const days = clicks.map((click) => startOfDay(new Date(click.clickedAt))).filter((day) => !Number.isNaN(day.getTime()));
  const span = spanOf(period, days, today);
  if (span === null) return [];
  const counts = days.reduce((map, day) => map.set(dayKey(day), (map.get(dayKey(day)) ?? 0) + 1), new Map<string, number>());
  return Array.from({ length: span }, (_, index) => daysBack(today, span - 1 - index)).map((day) => ({ day, count: counts.get(dayKey(day)) ?? 0 }));
}
