import { describe, it, expect, jest } from '@jest/globals';
import { assistantQuota, type AskedQuestion, type AssistantQuota } from '../assistantQuota';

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
  const clock = { at: new Date(`${day}T10:00:00Z`) };
  return { report, clock, quota: assistantQuota({ redis: redis as never, now: () => clock.at, limit, returnsLimit: 2, report }) };
};

const admitted = async (quota: AssistantQuota, userId = 'u'): Promise<boolean> => (await quota.spend(userId)) !== null;
const taken = async (quota: AssistantQuota): Promise<AskedQuestion> => {
  const question = await quota.spend('u');
  if (!question) throw new Error('refused');
  return question;
};

describe('assistantQuota — les questions du jour (#24284)', () => {
  it('admits the daily number of questions, then refuses', async () => {
    const { quota } = quotaOn(sharedCounter());
    expect([await admitted(quota), await admitted(quota), await admitted(quota)]).toEqual([true, true, false]);
    expect(await quota.remaining('u')).toBe(0);
    expect(await admitted(quota, 'someone-else')).toBe(true);
  });

  it('counts across gateways', async () => {
    const redis = sharedCounter();
    await quotaOn(redis).quota.spend('u');
    const other = quotaOn(redis).quota;
    expect(await other.remaining('u')).toBe(1);
    expect([await admitted(other), await admitted(other)]).toEqual([true, false]);
  });

  it('gives a question back when the agent could not answer', async () => {
    const { quota } = quotaOn(sharedCounter());
    await quota.giveBack(await taken(quota));
    expect(await quota.remaining('u')).toBe(2);
  });

  it('gives a question back to the day it was taken, never to the next one', async () => {
    const { quota, clock } = quotaOn(sharedCounter());
    const asked = await taken(quota);
    clock.at = new Date('2026-12-27T00:00:05Z');
    await taken(quota);
    await quota.giveBack(asked);
    expect(await quota.remaining('u')).toBe(1);
  });

  it('stops giving questions back after a few failures: an outage is not an open bar', async () => {
    const { quota } = quotaOn(sharedCounter());
    for (const _round of [1, 2, 3, 4]) await quota.giveBack(await taken(quota));
    expect(await admitted(quota)).toBe(false);
  });

  it('counts what was given back across gateways', async () => {
    const redis = sharedCounter();
    const [one, two] = [quotaOn(redis).quota, quotaOn(redis).quota];
    await one.giveBack(await taken(one));
    await two.giveBack(await taken(two));
    await two.giveBack(await taken(two));
    expect(await one.remaining('u')).toBe(1);
  });

  it('never credits the shared counter with a question it did not count', async () => {
    const redis = sharedCounter();
    const flaky = { ...redis, multi: jest.fn(redis.multi).mockImplementationOnce(() => { throw new Error('down'); }) };
    const [here, there] = [quotaOn(flaky).quota, quotaOn(redis).quota];
    const uncounted = await taken(here);
    await taken(there);
    await here.giveBack(uncounted);
    expect(await quotaOn(redis).quota.remaining('u')).toBe(1);
  });

  it('starts again the next day', async () => {
    const redis = sharedCounter();
    const today = quotaOn(redis).quota;
    await today.spend('u');
    await today.spend('u');
    expect(await admitted(quotaOn(redis, '2026-12-27').quota)).toBe(true);
  });

  it('still bounds a person when Redis is down, and says so', async () => {
    const { quota, report } = quotaOn(downRedis());
    expect([await admitted(quota), await admitted(quota), await admitted(quota)]).toEqual([true, true, false]);
    expect(await quota.remaining('u')).toBe(0);
    expect(report).toHaveBeenCalled();
  });
});
