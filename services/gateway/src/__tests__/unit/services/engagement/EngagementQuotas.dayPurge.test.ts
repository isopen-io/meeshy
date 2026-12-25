/**
 * LA PURGE DES COMPTEURS DU JOUR — un compteur d'un jour passé n'est plus relu ; tout seau qui empêche de créditer deux
 * fois reste. La purge n'efface que si elle est armée.
 *
 * @jest-environment node
 */
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { cleanupExpiredData } from '../../../../services/cleanupExpiredData';
import { EngagementQuotas } from '../../../../services/engagement/EngagementQuotas';
import { fakeGameDb, USER } from '../../../../services/game/__tests__/fakeGameDb';

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-12-20T12:00:00Z');
const FLAG = 'ENGAGEMENT_DAY_PURGE_ENABLED';

const seeded = () => {
  const db = fakeGameDb();
  const row = (id: string, operationKey: string, bucket: string, days: number) =>
    db.engagementQuota.rows.push({ id, userId: USER, operationKey, bucket, count: 1, createdAt: new Date(NOW.getTime() - days * DAY), updatedAt: NOW });
  row('jour-ancien', 'message.sent', 'day:2026-12-15', 5);
  row('geste-ancien', 'gesture:reaction', 'post:day:2026-12-15', 5);
  row('jour-courant', 'message.sent', 'day:2026-12-20', 0);
  row('geste-de-la-veille', 'gesture:comment', 'post:day:2026-12-19', 1);
  ['target:x', 'content:x', 'account', 'link:x', 'streak:x', 'receipt:x|y', 'call:x'].forEach((bucket) => row(bucket, 'social.any', bucket, 400));
  return { db, ids: () => db.engagementQuota.rows.map(({ id }) => id) };
};

describe('EngagementQuotas.purgeDayBuckets', () => {
  it('retire les compteurs des jours passés, et eux seuls', async () => {
    const { db, ids } = seeded();

    expect(await new EngagementQuotas(db.prisma).purgeDayBuckets({ olderThanMs: 3 * DAY, apply: true, now: NOW })).toBe(2);
    expect(ids()).toEqual(['jour-courant', 'geste-de-la-veille', 'target:x', 'content:x', 'account', 'link:x', 'streak:x', 'receipt:x|y', 'call:x']);
  });
});

describe('le nettoyage journalier et les compteurs du jour', () => {
  const previous = process.env[FLAG];
  beforeEach(() => { jest.useFakeTimers({ now: NOW, doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] }); });
  afterEach(() => {
    jest.useRealTimers();
    if (previous === undefined) delete process.env[FLAG];
    else process.env[FLAG] = previous;
  });

  it.each([
    [undefined, true],
    ['1', true],
    ['true', false],
  ])('interrupteur à %s : les compteurs anciens restent = %s', async (value, kept) => {
    if (value === undefined) delete process.env[FLAG];
    else process.env[FLAG] = value;
    const { db, ids } = seeded();
    await cleanupExpiredData(db.prisma);

    expect(ids().includes('jour-ancien')).toBe(kept);
    expect(ids().includes('geste-ancien')).toBe(kept);
    expect(ids()).toContain('target:x');
  });
});
