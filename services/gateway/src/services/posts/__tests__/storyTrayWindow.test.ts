/**
 * La liste des stories sans échéance : lue une fois, bornée, et jamais une
 * raison de faire disparaître une story (#26460).
 *
 * @jest-environment node
 */
import { findManyIn, matchesMongoWhere, type MongoDocument } from '../../../__tests__/helpers/mongo-where';
import type { CacheStore } from '../../CacheStore';
import { STORIES_WITHOUT_EXPIRY_KEY, STORIES_WITHOUT_EXPIRY_MAX, storyTrayWindow } from '../storyTrayWindow';

const NOW = new Date('2026-12-25T12:00:00.000Z');
const HOUR = 3_600_000;
const story = (id: string, extra: MongoDocument = {}): MongoDocument => ({ id, type: 'STORY', authorId: 'author', ...extra });
const PERPETUAL = story('sans-echeance');
const ACTIVE = story('active', { expiresAt: new Date(NOW.getTime() + HOUR) });
const EXPIRED = story('expiree', { expiresAt: new Date(NOW.getTime() - HOUR) });

const world = (rows: readonly MongoDocument[]) => {
  const { findMany, calls } = findManyIn(rows);
  return { calls, prisma: { post: { findMany } } as never };
};
const memory = (entries: Record<string, string> = {}) => {
  const store = new Map(Object.entries(entries));
  return { store, cache: { get: async (key: string) => store.get(key) ?? null, set: async (key: string, value: string) => void store.set(key, value) } as unknown as CacheStore };
};
const servedIn = async (rows: readonly MongoDocument[], reads: Pick<Parameters<typeof storyTrayWindow>[0], 'prisma' | 'cache'>) => {
  const { served } = await storyTrayWindow({ ...reads, userId: 'reader', now: NOW });
  return rows.filter((row) => matchesMongoWhere(row, served as MongoDocument)).map((row) => row.id);
};

describe('storyTrayWindow', () => {
  it('cherche les stories sans échéance une seule fois, puis les sert depuis le cache', async () => {
    const rows = [PERPETUAL, ACTIVE, EXPIRED];
    const { prisma, calls } = world(rows);
    const { cache } = memory();

    await expect(servedIn(rows, { prisma, cache })).resolves.toEqual(['sans-echeance', 'active']);
    await expect(servedIn(rows, { prisma, cache })).resolves.toEqual(['sans-echeance', 'active']);
    expect(calls).toHaveLength(1);
  });

  it('ne sert plus une story qui a reçu une échéance, passée, depuis que la liste est en cache', async () => {
    const { prisma } = world([]);
    const { cache } = memory({ [STORIES_WITHOUT_EXPIRY_KEY]: JSON.stringify(['expiree']) });

    await expect(servedIn([ACTIVE, EXPIRED], { prisma, cache })).resolves.toEqual(['active']);
  });

  it('au-delà du plafond, sert toutes les stories sans échéance et ne les recherche plus', async () => {
    const rows = Array.from({ length: STORIES_WITHOUT_EXPIRY_MAX + 5 }, (_, n) => story(`s-${n}`));
    const { prisma, calls } = world(rows);
    const { cache } = memory();

    await expect(servedIn(rows, { prisma, cache })).resolves.toHaveLength(rows.length);
    await expect(servedIn(rows, { prisma, cache })).resolves.toHaveLength(rows.length);
    expect(calls).toHaveLength(1);
  });

  it.each([
    ['la recherche échoue', { post: { findMany: async () => { throw new Error('base en panne'); } } } as never, memory().cache],
    ['le cache échoue', world([PERPETUAL]).prisma, { get: async () => { throw new Error('cache en panne'); }, set: async () => { throw new Error('cache en panne'); } } as unknown as CacheStore],
    ['le cache porte autre chose qu’une liste', world([PERPETUAL]).prisma, memory({ [STORIES_WITHOUT_EXPIRY_KEY]: '{"a":1}' }).cache],
    ['le cache porte un texte illisible', world([PERPETUAL]).prisma, memory({ [STORIES_WITHOUT_EXPIRY_KEY]: 'illisible' }).cache],
    ['il n’y a pas de cache', world([]).prisma, undefined],
  ])('garde une story sans échéance visible quand %s', async (_label, prisma, cache) => {
    await expect(servedIn([PERPETUAL, ACTIVE, EXPIRED], { prisma, cache })).resolves.toEqual(['sans-echeance', 'active']);
  });
});
