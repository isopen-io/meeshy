/**
 * Les deux passes d'un message échu partent et s'arrêtent ensemble (#26334,
 * #26336). Oublier la seconde ne casserait rien de visible : le contenu que
 * plus personne ne voit resterait en clair dans la base, pour toujours.
 */
import { LIFETIME_TO_SETTLE } from '../../../services/evidence/unsettledMessages';
import { LIFETIME_TO_ANNOUNCE } from '../../../services/messaging/lapsedMessages';
import { messageLifetimeJobs } from '../../../services/messaging/messageLifetimeJobs';

const MINUTE = 60_000;

const aBase = () => {
  const asked: unknown[] = [];
  const nothing = { findMany: async () => [], groupBy: async () => [], updateMany: async () => ({ count: 0 }) };
  const prisma = {
    message: { ...nothing, findRaw: async ({ filter }: { filter: unknown }) => { asked.push(filter); return []; } },
    sealedMessageCopy: nothing,
    report: nothing,
  };
  const count = (mark: 'lifetimeEndsAt' | 'lifetimeSettledAt') => asked.filter((filter) => mark in (filter as object)).length;
  return { prisma: prisma as never, announced: () => count('lifetimeEndsAt'), settled: () => count('lifetimeSettledAt') };
};

describe('les passes de la durée de vie', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('la fin s’annonce chaque minute, le contenu quitte la base toutes les cinq minutes, et l’arrêt vaut pour les deux', async () => {
    expect(Object.keys(LIFETIME_TO_ANNOUNCE)).toContain('lifetimeEndsAt');
    expect(Object.keys(LIFETIME_TO_SETTLE)).toContain('lifetimeSettledAt');
    const { prisma, announced, settled } = aBase();
    const jobs = messageLifetimeJobs(prisma, { resolveManager: () => null });

    jobs.start();
    await jest.advanceTimersByTimeAsync(0);
    expect([announced(), settled()]).toEqual([1, 1]);
    await jest.advanceTimersByTimeAsync(5 * MINUTE);
    expect([announced(), settled()]).toEqual([6, 2]);

    jobs.stop();
    await jest.advanceTimersByTimeAsync(30 * MINUTE);
    expect([announced(), settled()]).toEqual([6, 2]);
  });
});
