/**
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import { FlameService, brokenFlame, flameFactsOf, planStreak } from '../FlameService';
import { fakeGameDb, seedUser, USER, type FakeGameDb } from './fakeGameDb';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }) },
}));

const grant = (db: FakeGameDb, balance: number) =>
  db.meeshLedger.rows.push({ id: 'g1', userId: USER, delta: balance, reason: 'grant', requestId: 'octroi-0001' });

const tokyo = (now: Date, fields: Record<string, unknown> = {}) =>
  flameFactsOf(
    {
      currentStreakDays: 76,
      longestStreakDays: 76,
      lastStreakDate: new Date('2026-11-22T00:00:00Z'),
      timezone: 'Asia/Tokyo',
      flameFreezes: 2,
      ...fields,
    },
    now,
  );

describe('la Flamme traverse la coupure de production du 22 au 30 novembre (#21187)', () => {
  it('un compte de Tokyo à 76 jours le 22 reprend le 30 à 77, sans Veilleuse consommée', () => {
    const plan = planStreak(tokyo(new Date('2026-11-30T03:00:00Z')));

    expect(plan).toMatchObject({ outcome: 'continued', streak: 77 });
    expect(plan.data).toMatchObject({ currentStreakDays: 77 });
    expect(plan.data).not.toHaveProperty('flameFreezes');
    expect(plan.data).not.toHaveProperty('brokenStreakDays');
  });

  it('se lit à risque le 1er décembre, pas éteinte', () => {
    const facts = tokyo(new Date('2026-12-01T03:00:00Z'));

    expect(facts).toMatchObject({ lastActiveDay: '2026-11-30', lastGestureDay: '2026-11-22' });
    expect(brokenFlame(facts)).toBeNull();
  });

  it('à Tokyo le 22 n’est pas neutre : l’avoir manqué consomme une Veilleuse', () => {
    const plan = planStreak(tokyo(new Date('2026-11-30T03:00:00Z'), { lastStreakDate: new Date('2026-11-21T00:00:00Z') }));

    expect(plan).toMatchObject({ outcome: 'protected', streak: 77 });
    expect(plan.data).toMatchObject({ flameFreezes: 1 });
  });

  it('une Flamme éteinte juste avant la coupure garde sa fenêtre de rallumage à la reprise', async () => {
    const db = fakeGameDb();
    seedUser(db, { currentStreakDays: 12, longestStreakDays: 12, lastStreakDate: new Date('2026-11-19T00:00:00Z'), timezone: 'UTC' });
    grant(db, 3);

    const issue = await new FlameService(db.prisma).relight({ userId: USER, requestId: 'rallume-coupure', now: new Date('2026-12-01T12:00:00Z') });

    expect(issue).toEqual({ status: 'relit', streak: 12, balance: 0 });
  });

  it('la série perdue gardée avant la coupure se rallume encore à la reprise', () => {
    const facts = flameFactsOf(
      {
        currentStreakDays: 1,
        longestStreakDays: 30,
        lastStreakDate: new Date('2026-11-21T00:00:00Z'),
        timezone: 'UTC',
        brokenStreakDays: 30,
        brokenStreakLastDay: '2026-11-19',
      },
      new Date('2026-12-01T12:00:00Z'),
    );

    expect(brokenFlame(facts)).toEqual({ streak: 30, lastActiveDay: '2026-11-28' });
  });

  it('une rupture après la coupure garde le jour du dernier geste, que la lecture avance une seule fois', () => {
    const row = { currentStreakDays: 12, longestStreakDays: 12, lastStreakDate: new Date('2026-11-19T00:00:00Z'), timezone: 'UTC' };
    const plan = planStreak(flameFactsOf(row, new Date('2026-12-05T12:00:00Z')));

    expect(plan).toMatchObject({ outcome: 'broken', streak: 1 });
    expect(plan.data).toMatchObject({ brokenStreakDays: 12, brokenStreakLastDay: '2026-11-19' });

    const after = flameFactsOf({ ...row, currentStreakDays: 1, lastStreakDate: new Date('2026-12-05T00:00:00Z'), brokenStreakDays: 12, brokenStreakLastDay: '2026-11-19' }, new Date('2026-12-05T12:00:00Z'));
    expect(brokenFlame(after)).toEqual({ streak: 12, lastActiveDay: '2026-11-28' });
  });
});
