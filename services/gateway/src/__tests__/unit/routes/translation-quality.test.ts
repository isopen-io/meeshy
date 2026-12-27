/**
 * La qualité des traductions se mesure par paire de langues, sans jamais garder un
 * contenu ni une personne (#26319).
 *
 * @jest-environment node
 */
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { Prisma, type PrismaClient } from '@meeshy/shared/prisma/client';
import type { TranslationRequest } from '@meeshy/shared/types/translation-request';
import { translationQualityAdminRoutes, translationQualityRoutes } from '../../../routes/translation-quality';
import { TranslationQualityCounters } from '../../../services/translation-quality/TranslationQualityCounters';

const mockNativeClient = jest.fn<() => unknown>(() => null);
jest.mock('../../../services/CacheStore', () => ({
  ...(jest.requireActual('../../../services/CacheStore') as object),
  getCacheStore: () => ({ getNativeClient: mockNativeClient }),
}));

const READER = '507f1f77bcf86cd799439001';
const REPORT = { signal: 'incorrect', sourceLanguage: 'en', targetLanguage: 'fr', engine: 'meeshy', kind: 'message' };

type Row = Record<string, string | number>;
type Upsert = { where: Record<string, Row>; create: Row; update: Record<string, { increment: number }> };

const makePrisma = () => {
  const rows = new Map<string, Row>();
  const upsert = jest.fn(async ({ where, create, update }: Upsert) => {
    const id = JSON.stringify(Object.values(where)[0]);
    const row = rows.get(id);
    rows.set(id, row
      ? { ...row, ...Object.fromEntries(Object.entries(update).map(([field, { increment }]) => [field, Number(row[field] ?? 0) + increment])) }
      : create);
    return {};
  });
  const aggregateRaw = jest.fn(async () => [{ _id: 'fr', accounts: 3 }]);
  const groupBy = jest.fn(async (_args: unknown) => [...rows.values()].map((row) => ({ ...row, _sum: row })));
  const prisma = { translationPairDay: { upsert, groupBy }, userPreferences: { aggregateRaw } } as unknown as PrismaClient;
  return { prisma, rows, upsert, groupBy };
};

const apps: FastifyInstance[] = [];
afterEach(() => { mockNativeClient.mockReturnValue(null); });
const buildApp = async (prisma: PrismaClient, role = 'USER') => {
  const app = Fastify({ logger: false });
  app.decorate('prisma', prisma);
  app.decorate('authenticate', async (request: FastifyRequest, _reply: FastifyReply): Promise<void> => {
    Object.assign(request, {
      authContext: {
        type: 'registered', isAuthenticated: true, isAnonymous: false,
        userId: READER, registeredUser: { id: READER, role }, hasFullAccess: true,
      },
    });
  });
  await app.register(translationQualityRoutes);
  await app.register(translationQualityAdminRoutes, { prefix: '/admin' });
  apps.push(app);
  return app;
};
const report = (app: FastifyInstance, payload: object) => app.inject({ method: 'POST', url: '/translation-quality', payload });

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

describe('POST /translation-quality', () => {
  it('compte un signalement par paire, moteur et type de contenu, sans dire de qui il vient', async () => {
    const world = makePrisma();
    const app = await buildApp(world.prisma);
    expect((await report(app, REPORT)).json()).toMatchObject({ success: true, data: { counted: true } });
    await report(app, { ...REPORT, sourceLanguage: 'en-US' });

    expect([...world.rows.values()]).toEqual([
      { day: expect.any(String), sourceLanguage: 'en', targetLanguage: 'fr', engine: 'meeshy', kind: 'message', incorrect: 2 },
    ]);
    expect(JSON.stringify(world.upsert.mock.calls)).not.toContain(READER);
  });

  it('une langue d’origine inconnue se compte à part', async () => {
    const world = makePrisma();
    await report(await buildApp(world.prisma), { ...REPORT, sourceLanguage: null });
    expect([...world.rows.values()][0]).toMatchObject({ sourceLanguage: 'und', incorrect: 1 });
  });

  it.each([
    ['un texte joint', { ...REPORT, text: 'bonjour' }],
    ['un identifiant de contenu', { ...REPORT, messageId: READER }],
    ['une langue inventée', { ...REPORT, targetLanguage: 'zz-invent' }],
    ['un signal inconnu', { ...REPORT, signal: 'praise' }],
    ['un moteur tiers', { ...REPORT, engine: 'autre' }],
  ])('refuse %s, et n’écrit rien', async (_what, payload) => {
    const world = makePrisma();
    expect((await report(await buildApp(world.prisma), payload)).statusCode).toBe(400);
    expect(world.upsert).not.toHaveBeenCalled();
  });
});

describe('la part d’une personne', () => {
  it('ne compte plus au-delà d’un nombre de gestes par jour, et la clé ne la nomme pas', async () => {
    const counts = new Map<string, number>();
    const redis = {
      incr: jest.fn(async (key: string) => { counts.set(key, (counts.get(key) ?? 0) + 1); return counts.get(key) ?? 0; }),
      pexpire: jest.fn(async (_key: string, _ms: number, _mode?: string) => 1),
      pttl: jest.fn(async () => 1000),
    };
    mockNativeClient.mockReturnValue(redis);
    const world = makePrisma();
    const app = await buildApp(world.prisma);
    for (const _ of Array.from({ length: 31 })) await report(app, REPORT);
    expect([...world.rows.values()][0]).toMatchObject({ incorrect: 30 });
    expect((await report(app, REPORT)).json()).toMatchObject({ success: true, data: { counted: false } });
    expect((await report(app, { ...REPORT, targetLanguage: 'es' })).json()).toMatchObject({ data: { counted: true } });
    expect([...counts.keys()].join()).not.toContain(READER);
    // Deux paires, deux fenêtres : reposée à chaque geste, `NX` interdit de repousser celle qui court.
    expect(new Set(redis.pexpire.mock.calls.map(([key]) => key)).size).toBe(2);
    expect(redis.pexpire.mock.calls.every(([, , mode]) => mode === 'NX')).toBe(true);
  });
});

describe('GET /admin/translation-quality', () => {
  it('rend les nombres par paire et les comptes en traduction automatique', async () => {
    const world = makePrisma();
    const app = await buildApp(world.prisma, 'ADMIN');
    await report(app, { ...REPORT, signal: 'returned' });
    const served = (await app.inject({ method: 'GET', url: '/admin/translation-quality?days=7' })).json().data;
    expect(served.pairs).toEqual([expect.objectContaining({ sourceLanguage: 'en', targetLanguage: 'fr', returned: 1, incorrect: 0, requested: 0 })]);
    expect(served.automaticAccounts).toEqual([{ targetLanguage: 'fr', accounts: 3 }]);
  });

  it('refuse un compte sans rang d’administration', async () => {
    const world = makePrisma();
    const app = await buildApp(world.prisma, 'USER');
    expect((await app.inject({ method: 'GET', url: '/admin/translation-quality' })).statusCode).toBe(403);
    expect(world.groupBy).not.toHaveBeenCalled();
  });
});

describe('une demande conclue compte dans sa paire', () => {
  const settled = (over: Partial<TranslationRequest> = {}): TranslationRequest => ({
    target: { kind: 'attachment', id: READER },
    sourceLanguage: 'es',
    targetLanguage: 'fr',
    contentVersion: 'v1',
    engine: 'meeshy',
    stages: [{ kind: 'text', state: 'ready' }],
    state: 'ready',
    failure: null,
    requestedAt: '2026-12-24T10:00:00.000Z',
    updatedAt: '2026-12-24T10:00:02.500Z',
    ...over,
  });
  const counted = async (request: TranslationRequest) => {
    const world = makePrisma();
    await new TranslationQualityCounters(world.prisma, (error) => { throw error; }, () => new Date('2026-12-24T23:00:00Z')).settled(request);
    return [...world.rows.values()];
  };

  it('avec son délai, au jour UTC', async () => {
    expect(await counted(settled())).toEqual([
      { day: '2026-12-24', sourceLanguage: 'es', targetLanguage: 'fr', engine: 'meeshy', kind: 'voice', requested: 1, ready: 1, within3s: 1 },
    ]);
  });

  it('un échec du moteur compte ; un refus, non', async () => {
    expect(await counted(settled({ state: 'failed', failure: 'timeout' }))).toEqual([expect.objectContaining({ requested: 1, failed: 1 })]);
    expect(await counted(settled({ state: 'failed', failure: 'consent-required' }))).toEqual([]);
    expect(await counted(settled({ state: 'cancelled' }))).toEqual([]);
  });

  it('deux premières écritures du jour qui se croisent comptent toutes les deux', async () => {
    const world = makePrisma();
    world.upsert.mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x' }));
    const errors: unknown[] = [];
    await new TranslationQualityCounters(world.prisma, (error) => void errors.push(error)).settled(settled());
    expect(world.rows.size).toBe(1);
    expect(errors).toEqual([]);
  });

  it('une base en panne se dit, sans gêner la demande', async () => {
    const world = makePrisma();
    world.upsert.mockRejectedValue(new Error('injoignable'));
    const errors: unknown[] = [];
    await new TranslationQualityCounters(world.prisma, (error) => void errors.push(error)).settled(settled());
    expect(errors).toHaveLength(1);
  });
});
