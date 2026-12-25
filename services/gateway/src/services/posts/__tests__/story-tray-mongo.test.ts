/**
 * Le plateau de stories sur un MongoDB réel : ce qu'il SERT, et ce qu'il LIT
 * quand l'historique est long. Une story n'est jamais détruite ; une lecture qui
 * les relit toutes coûte chaque jour un peu plus (#26460).
 *
 * @jest-environment node
 */
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../../__tests__/helpers/mongod-suite';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { CacheStore } from '../../CacheStore';
import { PostFeedService } from '../../PostFeedService';

jest.setTimeout(120_000);

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const HISTORY = 400;
const NOW = Date.now();
const ago = (ms: number): Date => new Date(NOW - ms);
const id = (n: number): string => n.toString(16).padStart(24, '0');
const READER = id(1);
const AUTHOR = id(2);

type Row = { readonly author?: string; readonly type?: string; readonly created: number; readonly expires?: number | null; readonly deleted?: number };
type Extended = { readonly $date: string };
const extended = (at: Date): Extended => ({ $date: at.toISOString() });

/** Écrit tel quel : `expires` absent reste un champ ABSENT, `null` reste un `null`. */
const document = (n: number, row: Row) => ({
  _id: { $oid: id(1000 + n) },
  authorId: { $oid: row.author ?? AUTHOR },
  type: row.type ?? 'STORY',
  visibility: 'PUBLIC',
  createdAt: extended(ago(row.created)),
  updatedAt: extended(ago(row.deleted ?? row.created)),
  ...(row.expires === undefined ? {} : { expiresAt: row.expires === null ? null : extended(ago(row.expires)) }),
  ...(row.deleted === undefined ? {} : { deletedAt: extended(ago(row.deleted)) }),
});

const ROWS: Record<string, Row> = {
  active: { created: HOUR, expires: -19 * HOUR },
  'ancienne, encore visible': { created: 30 * DAY, expires: -DAY },
  'expirée hier': { created: 2 * DAY, expires: DAY },
  'la mienne, expirée depuis trois jours': { author: READER, created: 4 * DAY, expires: 3 * DAY },
  'la mienne, hors de l’archive': { author: READER, created: 10 * DAY, expires: 9 * DAY },
  'sans échéance, champ absent': { created: 100 * DAY },
  'sans échéance, champ nul': { created: 200 * DAY, expires: null },
  'une publication': { type: 'POST', created: HOUR },
  'retirée, encore visible': { created: 2 * HOUR, expires: -18 * HOUR, deleted: 1000 },
  'retirée, la mienne, ancienne': { author: READER, created: 60 * DAY, expires: 59 * DAY, deleted: 1000 },
  'retirée, sans échéance': { created: 60 * DAY, deleted: 1000 },
  'retirée, ancienne': { created: 60 * DAY, expires: 59 * DAY, deleted: 1000 },
};
const NAMES = Object.keys(ROWS);
const nameOf = (postId: string): string => NAMES[Number.parseInt(postId, 16) - 1000] ?? `ligne ${Number.parseInt(postId, 16) - 1000}`;
const named = (posts: readonly { id: string }[]): string[] => posts.map((post) => nameOf(post.id));

const memoryCache = (): CacheStore => {
  const store = new Map<string, string>();
  return {
    get: async (key: string) => store.get(key) ?? null,
    set: async (key: string, value: string) => void store.set(key, value),
  } as unknown as CacheStore;
};

const POST_INDEXES = [
  { authorId: 1, type: 1, createdAt: 1 },
  { type: 1, visibility: 1, createdAt: 1 },
  { expiresAt: 1 },
  { type: 1, createdAt: 1 },
].map((key) => ({ key, name: Object.keys(key).join('_') }));

const SERVED = [
  'active',
  'la mienne, expirée depuis trois jours',
  'ancienne, encore visible',
  'sans échéance, champ absent',
  'sans échéance, champ nul',
];

describeWithMongod('le plateau de stories, sur un MongoDB réel', () => {
  let mongo: ReplicaSet;
  let prisma: PrismaClient;

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('story_tray'));
    for (const [n, who] of [READER, AUTHOR].entries()) {
      await prisma.user.create({ data: { id: who, username: `u${n}`, email: `u${n}@example.org`, password: 'x', firstName: 'A', lastName: 'B' } });
    }
    const history = Array.from({ length: HISTORY }, (_, n) => document(NAMES.length + n, { created: 20 * DAY + n * HOUR, expires: 19 * DAY + n * HOUR }));
    await prisma.$runCommandRaw({ insert: 'Post', documents: [...NAMES.map((name, n) => document(n, ROWS[name])), ...history] });
    await prisma.$runCommandRaw({ createIndexes: 'Post', indexes: POST_INDEXES });
  });
  afterAll(async () => {
    await prisma?.$disconnect();
    await mongo?.stop();
  });

  /** Les documents `Post` lus par `act`, d'après le profileur du serveur. */
  const postsRead = async (act: () => Promise<unknown>): Promise<number> => {
    await prisma.$runCommandRaw({ profile: 0 });
    await prisma.$runCommandRaw({ drop: 'system.profile' }).catch(() => undefined);
    await prisma.$runCommandRaw({ profile: 2 });
    await act();
    await prisma.$runCommandRaw({ profile: 0 });
    const answer = await prisma.$runCommandRaw({ find: 'system.profile', filter: { ns: 'story_tray.Post' }, batchSize: 1000 }) as unknown as { cursor: { firstBatch: { docsExamined?: number }[] } };
    expect(answer.cursor.firstBatch.length).toBeGreaterThan(0);
    return answer.cursor.firstBatch.reduce((sum, op) => sum + (op.docsExamined ?? 0), 0);
  };

  it.each([['avec', memoryCache()], ['sans', undefined]])('sert, %s cache, les stories visibles, les miennes récentes et celles sans échéance', async (_label, cache) => {
    const service = new PostFeedService(prisma, cache);

    expect(named((await service.getStories(READER)).items)).toEqual(SERVED);
    expect(named((await service.getStories(READER)).items)).toEqual(SERVED);
  });

  it('ne relit pas l’historique des stories expirées à chaque ouverture', async () => {
    const service = new PostFeedService(prisma, memoryCache());
    await service.getStories(READER);

    expect(await postsRead(() => service.getStories(READER))).toBeLessThan(50);
  });

  it('ne le relit pas non plus à la synchronisation, et annonce les disparitions que le client peut encore tenir', async () => {
    const service = new PostFeedService(prisma, memoryCache());
    await service.getStories(READER);
    const updatedSince = ago(HOUR / 2);
    const delta = await service.getStories(READER, { updatedSince });

    expect(delta.items).toEqual([]);
    expect(named(delta.deletedIds.map((gone) => ({ id: gone }))).sort()).toEqual(['retirée, encore visible', 'retirée, la mienne, ancienne', 'retirée, sans échéance']);
    expect(await postsRead(() => service.getStories(READER, { updatedSince }))).toBeLessThan(50);
  });

  it('garde à l’auteur tout son historique dans « Mes stories »', async () => {
    const service = new PostFeedService(prisma, memoryCache());

    expect(named((await service.getStories(READER, { archiveOfAuthor: true })).items)).toEqual(['la mienne, expirée depuis trois jours', 'la mienne, hors de l’archive']);
  });
});
