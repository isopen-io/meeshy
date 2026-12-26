import { describe, it, expect, jest } from '@jest/globals';
import { assistantQuota } from '../assistantQuota';

const sharedCounter = () => {
  const totals = new Map<string, number>();
  return {
    totals,
    get: async (key: string) => (totals.has(key) ? String(totals.get(key)) : null),
    multi: () => {
      let reply = 0;
      const chain = {
        incrby: (key: string, by: number) => {
          reply = (totals.get(key) ?? 0) + by;
          totals.set(key, reply);
          return chain;
        },
        expire: () => chain,
        exec: async () => [[null, reply], [null, 1]],
      };
      return chain;
    },
  };
};

const downRedis = () => ({ get: async () => { throw new Error('down'); }, multi: () => { throw new Error('down'); } });

const quotaOn = (redis: unknown, day = '2026-12-26', limit = 2) => {
  const report = jest.fn();
  return { report, quota: assistantQuota({ redis: redis as never, now: () => new Date(`${day}T10:00:00Z`), limit, report }) };
};

describe('assistantQuota — les questions du jour (#24284)', () => {
  it('admits the daily number of questions, then refuses', async () => {
    const { quota } = quotaOn(sharedCounter());
    expect([await quota.spend('u'), await quota.spend('u'), await quota.spend('u')]).toEqual([true, true, false]);
    expect(await quota.remaining('u')).toBe(0);
    expect(await quota.spend('someone-else')).toBe(true);
  });

  it('counts across gateways', async () => {
    const redis = sharedCounter();
    await quotaOn(redis).quota.spend('u');
    const other = quotaOn(redis).quota;
    expect(await other.remaining('u')).toBe(1);
    expect([await other.spend('u'), await other.spend('u')]).toEqual([true, false]);
  });

  it('gives a question back when the agent could not answer', async () => {
    const { quota } = quotaOn(sharedCounter());
    await quota.spend('u');
    await quota.giveBack('u');
    expect(await quota.remaining('u')).toBe(2);
  });

  it('never gives more than was taken', async () => {
    const { quota } = quotaOn(null);
    await quota.giveBack('u');
    expect(await quota.remaining('u')).toBe(2);
  });

  it('starts again the next day', async () => {
    const redis = sharedCounter();
    const today = quotaOn(redis).quota;
    await today.spend('u');
    await today.spend('u');
    expect(await quotaOn(redis, '2026-12-27').quota.spend('u')).toBe(true);
  });

  it('still bounds a person when Redis is down, and says so', async () => {
    const { quota, report } = quotaOn(downRedis());
    expect([await quota.spend('u'), await quota.spend('u'), await quota.spend('u')]).toEqual([true, true, false]);
    expect(await quota.remaining('u')).toBe(0);
    expect(report).toHaveBeenCalled();
  });
});
