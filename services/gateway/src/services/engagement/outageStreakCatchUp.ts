import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { addDays, dayDiff, isDayKey } from '@meeshy/shared/utils/game/day-prng';
import { neutralDaysIn, restedDay, type NeutralDayRange } from '@meeshy/shared/utils/neutral-days';
import { civilDayKey } from './civilDay';

export type SeriesPoint = { readonly days: number; readonly lastDay: string };

const insideOutage = (day: string, neutral: readonly NeutralDayRange[]): boolean =>
  neutral.some((range) => range.from < day && day < range.until);

const resumesAcross = (lastDay: string, restart: string, neutral: readonly NeutralDayRange[]): boolean => {
  if (dayDiff(lastDay, restart) < 2 || insideOutage(restart, neutral)) return false;
  const eve = addDays(restart, -1);
  return restedDay({ day: lastDay, through: eve, ranges: neutral }) === eve;
};

export function restoredAcrossOutage(params: {
  readonly before: SeriesPoint;
  readonly after: SeriesPoint;
  readonly neutral: readonly NeutralDayRange[];
}): number | null {
  const { before, after, neutral } = params;
  if (!(before.days > 0 && after.days > 0) || !isDayKey(before.lastDay) || !isDayKey(after.lastDay)) return null;
  const restart = addDays(after.lastDay, -(after.days - 1));
  if (!resumesAcross(before.lastDay, restart, neutral)) return null;
  const restartIfRestored = addDays(restart, before.days);
  const alreadyRestored = dayDiff(restartIfRestored, after.lastDay) >= 0 && resumesAcross(before.lastDay, restartIfRestored, neutral);
  return alreadyRestored ? null : before.days + after.days;
}

export type BackupRow = { readonly userId: string; readonly key: string; readonly days: number; readonly lastDay: string };

const OBJECT_ID = /^[0-9a-f]{24}$/;

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === 'object' && value !== null && !Array.isArray(value);

const idOf = (value: unknown): string | null => {
  const raw = isRecord(value) ? value.$oid : value;
  return typeof raw === 'string' && OBJECT_ID.test(raw) ? raw : null;
};

const dayOf = (value: unknown): string | null => {
  const raw = isRecord(value) ? value.$date : value;
  if (typeof raw === 'string' && isDayKey(raw)) return raw;
  const parsed = typeof raw === 'string' || typeof raw === 'number' ? new Date(raw) : null;
  return parsed !== null && Number.isFinite(parsed.getTime()) ? civilDayKey(parsed) : null;
};

const intOf = (value: unknown): number | null => (typeof value === 'number' && Number.isInteger(value) ? value : null);

const backupRowOf = (raw: unknown): BackupRow | null => {
  if (!isRecord(raw)) return null;
  const userId = idOf(raw.userId);
  const key = idOf(raw.conversationId) ?? (typeof raw.act === 'string' ? raw.act : null);
  const days = intOf(raw.streakDays) ?? intOf(raw.currentDays);
  const lastDay = dayOf(raw.day ?? raw.lastDay);
  return userId !== null && key !== null && days !== null && lastDay !== null ? { userId, key, days, lastDay } : null;
};

export function parseBackupRows(text: string): readonly BackupRow[] {
  const parsed: unknown = JSON.parse(text);
  if (!Array.isArray(parsed)) return [];
  return parsed.map(backupRowOf).filter((row): row is BackupRow => row !== null);
}

export type OutageFinding = {
  readonly kind: 'flame' | 'conversation' | 'act';
  readonly userId: string;
  readonly key: string;
  readonly from: number;
  readonly to: number;
};

export type OutageCatchUpReport = { readonly findings: readonly OutageFinding[]; readonly written: number };

type CatchUpDb = Pick<PrismaClient, 'user' | 'conversationEngagement' | 'engagementActStreak'>;

async function timezonesOf(db: CatchUpDb, userIds: readonly string[]): Promise<ReadonlyMap<string, string | null>> {
  if (userIds.length === 0) return new Map();
  const users = await db.user.findMany({ where: { id: { in: [...new Set(userIds)] } }, select: { id: true, timezone: true } });
  return new Map(users.map((user) => [user.id, user.timezone ?? null] as const));
}

async function flameFindings(db: CatchUpDb, apply: boolean): Promise<{ findings: OutageFinding[]; written: number }> {
  const users = await db.user.findMany({
    where: { brokenStreakDays: { gt: 0 } },
    select: { id: true, timezone: true, currentStreakDays: true, longestStreakDays: true, lastStreakDate: true, brokenStreakDays: true, brokenStreakLastDay: true },
  });
  const findings: OutageFinding[] = [];
  let written = 0;
  for (const user of users) {
    const broken = user.brokenStreakDays ?? 0;
    const current = user.currentStreakDays ?? 0;
    if (user.brokenStreakLastDay == null || user.lastStreakDate == null) continue;
    const to = restoredAcrossOutage({
      before: { days: broken, lastDay: user.brokenStreakLastDay },
      after: { days: current, lastDay: civilDayKey(user.lastStreakDate) },
      neutral: neutralDaysIn(user.timezone),
    });
    if (to === null) continue;
    findings.push({ kind: 'flame', userId: user.id, key: 'flame', from: current, to });
    if (!apply) continue;
    const result = await db.user.updateMany({
      where: { id: user.id, currentStreakDays: current, brokenStreakDays: broken, brokenStreakLastDay: user.brokenStreakLastDay, lastStreakDate: user.lastStreakDate },
      data: { currentStreakDays: to, longestStreakDays: Math.max(user.longestStreakDays ?? 0, to), brokenStreakDays: null, brokenStreakLastDay: null },
    });
    written += result.count;
  }
  return { findings, written };
}

async function conversationFindings(db: CatchUpDb, rows: readonly BackupRow[], apply: boolean): Promise<{ findings: OutageFinding[]; written: number }> {
  const zones = await timezonesOf(db, rows.map((row) => row.userId));
  const findings: OutageFinding[] = [];
  let written = 0;
  for (const row of rows) {
    const current = await db.conversationEngagement.findUnique({
      where: { userId_conversationId: { userId: row.userId, conversationId: row.key } },
      select: { streakDays: true, longestStreakDays: true, day: true },
    });
    if (current === null || current.day === null) continue;
    const to = restoredAcrossOutage({
      before: { days: row.days, lastDay: row.lastDay },
      after: { days: current.streakDays, lastDay: civilDayKey(current.day) },
      neutral: neutralDaysIn(zones.get(row.userId)),
    });
    if (to === null) continue;
    findings.push({ kind: 'conversation', userId: row.userId, key: row.key, from: current.streakDays, to });
    if (!apply) continue;
    const result = await db.conversationEngagement.updateMany({
      where: { userId: row.userId, conversationId: row.key, streakDays: current.streakDays, day: current.day },
      data: { streakDays: to, longestStreakDays: Math.max(current.longestStreakDays, to) },
    });
    written += result.count;
  }
  return { findings, written };
}

async function actFindings(db: CatchUpDb, rows: readonly BackupRow[], apply: boolean): Promise<{ findings: OutageFinding[]; written: number }> {
  const zones = await timezonesOf(db, rows.map((row) => row.userId));
  const findings: OutageFinding[] = [];
  let written = 0;
  for (const row of rows) {
    const current = await db.engagementActStreak.findUnique({
      where: { userId_act: { userId: row.userId, act: row.key } },
      select: { currentDays: true, longestDays: true, lastDay: true },
    });
    if (current === null) continue;
    const to = restoredAcrossOutage({
      before: { days: row.days, lastDay: row.lastDay },
      after: { days: current.currentDays, lastDay: current.lastDay },
      neutral: neutralDaysIn(zones.get(row.userId)),
    });
    if (to === null) continue;
    findings.push({ kind: 'act', userId: row.userId, key: row.key, from: current.currentDays, to });
    if (!apply) continue;
    const result = await db.engagementActStreak.updateMany({
      where: { userId: row.userId, act: row.key, currentDays: current.currentDays, lastDay: current.lastDay },
      data: { currentDays: to, longestDays: Math.max(current.longestDays, to) },
    });
    written += result.count;
  }
  return { findings, written };
}

export async function catchUpOutageStreaks(
  db: CatchUpDb,
  options: {
    readonly apply: boolean;
    readonly backup: { readonly conversations: readonly BackupRow[]; readonly acts: readonly BackupRow[] };
  },
): Promise<OutageCatchUpReport> {
  const parts = [
    await flameFindings(db, options.apply),
    await conversationFindings(db, options.backup.conversations, options.apply),
    await actFindings(db, options.backup.acts, options.apply),
  ];
  return { findings: parts.flatMap((part) => part.findings), written: parts.reduce((sum, part) => sum + part.written, 0) };
}
