/**
 * @jest-environment node
 *
 * Les plafonds de l'annuaire et des écritures sociales se rouvrent TOUJOURS au bout de leur fenêtre.
 * L'échéance n'était posée qu'au premier passage : cette pose ratée, le compte restait refusé pour
 * de bon, et seule une suppression à la main le débloquait.
 */
import { describe, expect, it } from '@jest/globals';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';

import { BUDGET_ENVOIS_PAR_JOUR, creerGardesFriendRequests } from '../../../../routes/directory/friend-requests';
import { BUDGET_LIGNES_PAR_JOUR, directoryPeopleRoutes } from '../../../../routes/directory/people';
import { checkSharedRateLimit } from '../../../../routes/posts/socialRateLimit';
import { FakeRedisCounter } from '../../../helpers/fake-redis-counter';

const USER = '507f1f77bcf86cd799439011';
const DAY = 24 * 60 * 60 * 1000;
const MINUTE = 60_000;
const SENDS_KEY = `dir:fr:budget:u:${USER}`;
const ROWS_KEY = `dir:people:rows:u:${USER}`;

/** Une clé laissée sans échéance par une panne, à un compte donné. */
const stuckAt = async (key: string, count: number): Promise<FakeRedisCounter> => {
  const redis = new FakeRedisCounter();
  await redis.set(key, String(count));
  return redis;
};

const sendsBudget = (redis: FakeRedisCounter) => creerGardesFriendRequests({ redis } as unknown as FastifyInstance).budgetEpuise;

async function peopleApp(redis: FakeRedisCounter): Promise<FastifyInstance> {
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('authenticate', async (request: FastifyRequest) => {
    Object.assign(request, { user: { userId: USER }, authContext: { isAuthenticated: true, userId: USER, registeredUser: { id: USER } } });
  });
  app.decorate('prisma', {
    userPreferences: { findMany: async () => [] },
    user: { findMany: async () => [], findUnique: async () => ({ blockedUserIds: [] }), findRaw: async () => [], aggregateRaw: async () => [] },
  } as never);
  app.decorate('redis', redis as never);
  await app.register(directoryPeopleRoutes, { prefix: '/directory' });
  await app.ready();
  return app;
}

describe('le budget quotidien d’envois de demandes', () => {
  it('un compte dont le compteur a perdu son échéance retrouve son budget le lendemain', async () => {
    const redis = await stuckAt(SENDS_KEY, BUDGET_ENVOIS_PAR_JOUR);
    const exhausted = sendsBudget(redis);

    expect(await exhausted(USER)).toBe(true);
    redis.avancer(DAY);

    expect(await exhausted(USER)).toBe(false);
  });

  it('la fenêtre part du premier envoi : les suivants ne la repoussent pas', async () => {
    const redis = new FakeRedisCounter();
    const exhausted = sendsBudget(redis);

    await exhausted(USER);
    redis.avancer(DAY - 1);
    await exhausted(USER);
    expect(await redis.get(SENDS_KEY)).toBe('2');
    redis.avancer(1);

    expect(await redis.get(SENDS_KEY)).toBeNull();
  });
});

describe('le budget quotidien de la recherche de personnes', () => {
  it('une recherche refusée par un compteur sans échéance repasse le lendemain', async () => {
    const redis = await stuckAt(ROWS_KEY, BUDGET_LIGNES_PAR_JOUR);
    const app = await peopleApp(redis);
    const search = () => app.inject({ method: 'GET', url: '/directory/people?q=jean' });

    const refused = await search();
    expect([refused.statusCode, refused.json().code]).toEqual([429, 'SEARCH_BUDGET_EXCEEDED']);
    redis.avancer(DAY);

    expect((await search()).statusCode).toBe(200);
    await app.close();
  });
});

describe('le plafond partagé des écritures sociales', () => {
  it('un compteur sans échéance se rouvre au bout de sa fenêtre', async () => {
    const redis = await stuckAt('social:write:u', 10);
    const write = () => checkSharedRateLimit({ redis, key: 'social:write:u', max: 10, windowMs: MINUTE });

    expect((await write()).allowed).toBe(false);
    redis.avancer(MINUTE);

    expect(await write()).toEqual({ allowed: true });
  });

  it('les écritures ne repoussent pas la fenêtre ouverte', async () => {
    const redis = new FakeRedisCounter();
    const write = () => checkSharedRateLimit({ redis, key: 'social:write:u', max: 1, windowMs: MINUTE });

    expect((await write()).allowed).toBe(true);
    redis.avancer(MINUTE - 1_000);
    expect(await write()).toEqual({ allowed: false, retryAfterSeconds: 1 });
    redis.avancer(1_000);

    expect((await write()).allowed).toBe(true);
  });
});
