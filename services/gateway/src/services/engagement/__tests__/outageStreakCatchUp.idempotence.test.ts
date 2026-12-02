/**
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import { neutralDaysIn } from '@meeshy/shared/utils/neutral-days';
import { catchUpOutageStreaks, restoredAcrossOutage, type BackupRow } from '../outageStreakCatchUp';

type UserRow = { readonly id: string; readonly timezone: string | null };
type ConversationRow = { readonly userId: string; readonly conversationId: string; readonly streakDays: number; readonly longestStreakDays: number; readonly day: Date | null };
type ActRow = { readonly userId: string; readonly act: string; readonly currentDays: number; readonly longestDays: number; readonly lastDay: string };

type Seed = { readonly users: readonly UserRow[]; readonly conversations: readonly ConversationRow[]; readonly acts: readonly ActRow[] };

const USER_UTC = 'a'.repeat(24);
const USER_TOKYO = 'b'.repeat(24);
const CONVERSATION = 'c'.repeat(24);
const OTHER_CONVERSATION = 'd'.repeat(24);

const marker = (dayKey: string): Date => new Date(`${dayKey}T00:00:00.000Z`);

const conversationKey = (userId: string, conversationId: string): string => `${userId}:${conversationId}`;
const actKey = (userId: string, act: string): string => `${userId}:${act}`;

function fakeDb(seed: Seed) {
  const state = {
    conversations: new Map(seed.conversations.map((row) => [conversationKey(row.userId, row.conversationId), row] as const)),
    acts: new Map(seed.acts.map((row) => [actKey(row.userId, row.act), row] as const)),
  };
  const db = {
    user: {
      findMany: async (args: { where: { id?: { in: readonly string[] } } }) =>
        args.where.id ? seed.users.filter((user) => args.where.id?.in.includes(user.id)) : [],
    },
    conversationEngagement: {
      findUnique: async (args: { where: { userId_conversationId: { userId: string; conversationId: string } } }) => {
        const { userId, conversationId } = args.where.userId_conversationId;
        return state.conversations.get(conversationKey(userId, conversationId)) ?? null;
      },
      updateMany: async (args: { where: { userId: string; conversationId: string; streakDays: number; day: Date | null }; data: { streakDays: number; longestStreakDays: number } }) => {
        const key = conversationKey(args.where.userId, args.where.conversationId);
        const row = state.conversations.get(key);
        if (!row || row.streakDays !== args.where.streakDays || row.day?.getTime() !== args.where.day?.getTime()) return { count: 0 };
        state.conversations = new Map([...state.conversations, [key, { ...row, ...args.data }]]);
        return { count: 1 };
      },
    },
    engagementActStreak: {
      findUnique: async (args: { where: { userId_act: { userId: string; act: string } } }) => {
        const { userId, act } = args.where.userId_act;
        return state.acts.get(actKey(userId, act)) ?? null;
      },
      updateMany: async (args: { where: { userId: string; act: string; currentDays: number; lastDay: string }; data: { currentDays: number; longestDays: number } }) => {
        const key = actKey(args.where.userId, args.where.act);
        const row = state.acts.get(key);
        if (!row || row.currentDays !== args.where.currentDays || row.lastDay !== args.where.lastDay) return { count: 0 };
        state.acts = new Map([...state.acts, [key, { ...row, ...args.data }]]);
        return { count: 1 };
      },
    },
  };
  return {
    // Le faux ne porte que les trois délégués et les quatre méthodes que la loi appelle.
    db: db as unknown as Parameters<typeof catchUpOutageStreaks>[0],
    conversationDays: (userId: string, conversationId: string): number | undefined => state.conversations.get(conversationKey(userId, conversationId))?.streakDays,
    actDays: (userId: string, act: string): number | undefined => state.acts.get(actKey(userId, act))?.currentDays,
  };
}

const users: readonly UserRow[] = [
  { id: USER_UTC, timezone: 'UTC' },
  { id: USER_TOKYO, timezone: 'Asia/Tokyo' },
];

const backupConversations: readonly BackupRow[] = [
  { userId: USER_UTC, key: CONVERSATION, days: 6, lastDay: '2026-11-22' },
  { userId: USER_UTC, key: OTHER_CONVERSATION, days: 6, lastDay: '2026-11-22' },
];

const backupActs: readonly BackupRow[] = [
  { userId: USER_UTC, key: 'post', days: 1, lastDay: '2026-11-22' },
  { userId: USER_TOKYO, key: 'post', days: 7, lastDay: '2026-11-22' },
  { userId: USER_TOKYO, key: 'story', days: 1, lastDay: '2026-11-22' },
];

const brokenSeed = (): Seed => ({
  users,
  conversations: [
    { userId: USER_UTC, conversationId: CONVERSATION, streakDays: 1, longestStreakDays: 6, day: marker('2026-11-30') },
    { userId: USER_UTC, conversationId: OTHER_CONVERSATION, streakDays: 3, longestStreakDays: 6, day: marker('2026-12-02') },
  ],
  acts: [
    { userId: USER_UTC, act: 'post', currentDays: 1, longestDays: 1, lastDay: '2026-11-30' },
    { userId: USER_TOKYO, act: 'post', currentDays: 1, longestDays: 7, lastDay: '2026-12-01' },
    { userId: USER_TOKYO, act: 'story', currentDays: 1, longestDays: 1, lastDay: '2026-12-01' },
  ],
});

const backup = { conversations: backupConversations, acts: backupActs };

describe('catchUpOutageStreaks — deux passes avec écriture laissent les valeurs de la première (#21187)', () => {
  it('la première passe rend les séries, la seconde ne trouve ni n’écrit rien', async () => {
    const fake = fakeDb(brokenSeed());

    const first = await catchUpOutageStreaks(fake.db, { apply: true, backup });
    expect(first.written).toBe(5);
    expect(fake.conversationDays(USER_UTC, CONVERSATION)).toBe(7);
    expect(fake.conversationDays(USER_UTC, OTHER_CONVERSATION)).toBe(9);
    expect(fake.actDays(USER_UTC, 'post')).toBe(2);
    expect(fake.actDays(USER_TOKYO, 'post')).toBe(8);
    expect(fake.actDays(USER_TOKYO, 'story')).toBe(2);

    const second = await catchUpOutageStreaks(fake.db, { apply: true, backup });
    expect(second.findings).toEqual([]);
    expect(second.written).toBe(0);
    expect(fake.conversationDays(USER_UTC, CONVERSATION)).toBe(7);
    expect(fake.conversationDays(USER_UTC, OTHER_CONVERSATION)).toBe(9);
    expect(fake.actDays(USER_UTC, 'post')).toBe(2);
    expect(fake.actDays(USER_TOKYO, 'post')).toBe(8);
    expect(fake.actDays(USER_TOKYO, 'story')).toBe(2);
  });

  it('une troisième passe non plus : la loi ne dérive pas de passe en passe', async () => {
    const fake = fakeDb(brokenSeed());
    await catchUpOutageStreaks(fake.db, { apply: true, backup });
    await catchUpOutageStreaks(fake.db, { apply: true, backup });

    const third = await catchUpOutageStreaks(fake.db, { apply: true, backup });

    expect(third.written).toBe(0);
    expect(fake.actDays(USER_TOKYO, 'story')).toBe(2);
  });
});

describe('relance sur l’état écrit en production le 2026-11-30 (#21187) — sans effet', () => {
  it('les séries déjà rendues (6→7, 1→2, 5→6, 7→8, à la reprise du 30) ne sont plus proposées', async () => {
    const fake = fakeDb({
      users,
      conversations: [
        { userId: USER_UTC, conversationId: CONVERSATION, streakDays: 7, longestStreakDays: 7, day: marker('2026-11-30') },
        { userId: USER_UTC, conversationId: OTHER_CONVERSATION, streakDays: 6, longestStreakDays: 6, day: marker('2026-11-30') },
      ],
      acts: [
        { userId: USER_UTC, act: 'post', currentDays: 2, longestDays: 2, lastDay: '2026-11-30' },
        { userId: USER_UTC, act: 'story', currentDays: 8, longestDays: 8, lastDay: '2026-11-30' },
        { userId: USER_TOKYO, act: 'post', currentDays: 8, longestDays: 8, lastDay: '2026-11-30' },
        { userId: USER_TOKYO, act: 'story', currentDays: 2, longestDays: 2, lastDay: '2026-12-01' },
      ],
    });

    const report = await catchUpOutageStreaks(fake.db, {
      apply: false,
      backup: {
        conversations: [
          { userId: USER_UTC, key: CONVERSATION, days: 6, lastDay: '2026-11-22' },
          { userId: USER_UTC, key: OTHER_CONVERSATION, days: 5, lastDay: '2026-11-22' },
        ],
        acts: [
          { userId: USER_UTC, key: 'post', days: 1, lastDay: '2026-11-22' },
          { userId: USER_UTC, key: 'story', days: 7, lastDay: '2026-11-22' },
          { userId: USER_TOKYO, key: 'post', days: 7, lastDay: '2026-11-22' },
          { userId: USER_TOKYO, key: 'story', days: 1, lastDay: '2026-11-22' },
        ],
      },
    });

    expect(report.findings).toEqual([]);
  });

  it('les mêmes séries, prolongées par un jour joué depuis, ne sont pas proposées non plus', async () => {
    const fake = fakeDb({
      users,
      conversations: [{ userId: USER_UTC, conversationId: CONVERSATION, streakDays: 8, longestStreakDays: 8, day: marker('2026-12-01') }],
      acts: [{ userId: USER_UTC, act: 'post', currentDays: 3, longestDays: 3, lastDay: '2026-12-01' }],
    });

    const report = await catchUpOutageStreaks(fake.db, {
      apply: false,
      backup: {
        conversations: [{ userId: USER_UTC, key: CONVERSATION, days: 6, lastDay: '2026-11-22' }],
        acts: [{ userId: USER_UTC, key: 'post', days: 1, lastDay: '2026-11-22' }],
      },
    });

    expect(report.findings).toEqual([]);
  });
});

describe('restoredAcrossOutage — une série déjà rendue n’est plus éligible (#21187)', () => {
  const utc = neutralDaysIn('UTC');
  const tokyo = neutralDaysIn('Asia/Tokyo');

  it('le cas nominal reste rendu : 6 au 22, 1 au 30 ⇒ 7', () => {
    expect(restoredAcrossOutage({ before: { days: 6, lastDay: '2026-11-22' }, after: { days: 1, lastDay: '2026-11-30' }, neutral: utc })).toBe(7);
  });

  it('une reprise qui tomberait DANS la coupure n’est pas une reprise : 7 au 30 n’est pas repris', () => {
    expect(restoredAcrossOutage({ before: { days: 6, lastDay: '2026-11-22' }, after: { days: 7, lastDay: '2026-11-30' }, neutral: utc })).toBeNull();
  });

  it('à Tokyo, 1 au 22 puis reprise le 1er décembre ⇒ 2, et 2 au 1er décembre n’est pas repris', () => {
    expect(restoredAcrossOutage({ before: { days: 1, lastDay: '2026-11-22' }, after: { days: 1, lastDay: '2026-12-01' }, neutral: tokyo })).toBe(2);
    expect(restoredAcrossOutage({ before: { days: 1, lastDay: '2026-11-22' }, after: { days: 2, lastDay: '2026-12-01' }, neutral: tokyo })).toBeNull();
  });

  it('dans le doute entre une série rendue et une série reprise le jour de la réouverture, la loi ne rend rien', () => {
    expect(restoredAcrossOutage({ before: { days: 1, lastDay: '2026-11-22' }, after: { days: 2, lastDay: '2026-12-01' }, neutral: utc })).toBeNull();
  });
});
