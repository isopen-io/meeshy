/**
 * #26132 — les jetons push inactifs sont purgés chaque jour, et comptés.
 *
 * @jest-environment node
 */
import { describe, expect, it, jest } from '@jest/globals';

import { PUSH_TOKEN_RETENTION_DAYS, purgeInactivePushTokens, pushTokenPurgeArmed, type PushTokenPurgeStore } from '../../../jobs/push-token-purge';

const NOW = new Date('2026-12-23T12:00:00.000Z');
const daysAgo = (days: number): Date => new Date(NOW.getTime() - days * 86_400_000);

type Token = { readonly id: string; readonly isActive: boolean; readonly updatedAt: Date; readonly lastUsedAt?: Date };
type Where = { readonly isActive: boolean; readonly updatedAt: { readonly lt: Date } };

const store = (tokens: readonly Token[]) => {
  let rows = tokens;
  const matches = (where: Where) => (row: Token): boolean =>
    Object.keys(where).every((key) => key === 'isActive' || key === 'updatedAt') && row.isActive === where.isActive && row.updatedAt < where.updatedAt.lt;
  const deleteMany = jest.fn(async ({ where }: { where: Where }) => {
    const kept = rows.filter((row) => !matches(where)(row));
    const count = rows.length - kept.length;
    rows = kept;
    return { count };
  });
  const prisma = { pushToken: { count: async ({ where }: { where: Where }) => rows.filter(matches(where)).length, deleteMany } };
  return { prisma: prisma as unknown as PushTokenPurgeStore, deleteMany, ids: () => rows.map((row) => row.id) };
};

const TOKENS: readonly Token[] = [
  { id: 'retire-ancien', isActive: false, updatedAt: daysAgo(PUSH_TOKEN_RETENTION_DAYS + 1) },
  { id: 'retire-recent', isActive: false, updatedAt: daysAgo(PUSH_TOKEN_RETENTION_DAYS - 1) },
  { id: 'voip-jamais-sonne', isActive: true, updatedAt: daysAgo(200), lastUsedAt: daysAgo(200) },
];

describe('purgeInactivePushTokens', () => {
  it('armée, efface les seuls jetons retirés depuis plus de 90 jours', async () => {
    const world = store(TOKENS);
    expect(await purgeInactivePushTokens(world.prisma, { apply: true, now: NOW })).toEqual({ applied: true, inactiveTokens: 1 });
    expect(world.ids()).toEqual(['retire-recent', 'voip-jamais-sonne']);
  });

  it('désarmée, compte sans rien effacer', async () => {
    const world = store(TOKENS);
    expect(await purgeInactivePushTokens(world.prisma, { apply: false, now: NOW })).toEqual({ applied: false, inactiveTokens: 1 });
    expect(world.deleteMany).not.toHaveBeenCalled();
  });

  it('ne s’arme que par la valeur exacte true', () => {
    expect(pushTokenPurgeArmed({ PUSH_TOKEN_PURGE_ENABLED: 'true' })).toBe(true);
    for (const value of [undefined, '', '1', 'TRUE', 'false']) expect(pushTokenPurgeArmed({ PUSH_TOKEN_PURGE_ENABLED: value })).toBe(false);
  });
});
