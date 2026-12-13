/**
 * #23280 — `GET /users/identities?ids=` ne permet plus de balayer les inscrits.
 *
 * Le débit par minute (60 requêtes de 100 identifiants) laissait passer environ
 * 6 000 identifiants par minute et par compte. Un budget d'identifiants
 * DISTINCTS par compte et par 24 heures le borne : redemander une personne déjà
 * demandée ne coûte rien (un client cache-first revalide ce qu'il connaît), un
 * identifiant inconnu coûte autant qu'un connu (c'est le balayage qu'on compte),
 * et Redis muet REFUSE au lieu de laisser passer.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import Fastify from 'fastify';

import { getUserIdentities } from '../identities';
import { IDENTITY_LOOKUP_BUDGET } from '../../../utils/identity-lookup-budget';

const VIEWER = '64b000000000000000000001';
const OTHER_VIEWER = '64b000000000000000000002';

const fakePrisma = () => ({
  user: { findMany: jest.fn(async () => [] as Record<string, unknown>[]) },
});

const viewer = (id: string) => ({ isAuthenticated: true, isAnonymous: false, registeredUser: { id }, type: 'user' });

const app = async (options: { redis?: unknown } = {}) => {
  const prisma = fakePrisma();
  const fastify = Fastify({ logger: false });
  fastify.decorate('prisma', prisma as never);
  fastify.decorate('redis', (options.redis ?? undefined) as never);
  fastify.decorateRequest('viewerId', '');
  fastify.decorate('authenticate', async (request: { headers: Record<string, unknown>; authContext?: unknown }) => {
    request.authContext = viewer(String(request.headers['x-viewer'] ?? VIEWER));
  });
  await getUserIdentities(fastify as never);
  await fastify.ready();
  return { fastify, prisma };
};

const idAt = (n: number) => n.toString(16).padStart(24, '0');
const batch = (from: number, size = 100) => Array.from({ length: size }, (_, i) => idAt(from + i));

const ask = (fastify: Awaited<ReturnType<typeof app>>['fastify'], ids: readonly string[], who = VIEWER) =>
  fastify.inject({ method: 'GET', url: `/users/identities?ids=${ids.join(',')}`, headers: { 'x-viewer': who } });

const spend = async (fastify: Awaited<ReturnType<typeof app>>['fastify'], distinct: number, who = VIEWER) => {
  for (let from = 1; from <= distinct; from += 100) {
    const res = await ask(fastify, batch(from, Math.min(100, distinct - from + 1)), who);
    expect(res.statusCode).toBe(200);
  }
};

describe('GET /users/identities — le budget journalier d’identifiants distincts (#23280)', () => {
  it('le budget couvre au moins le cache entier d’un client (4 000 personnes) et coupe le balayage', () => {
    expect(IDENTITY_LOOKUP_BUDGET.distinctPerDay).toBeGreaterThanOrEqual(4_000);
    expect(IDENTITY_LOOKUP_BUDGET.distinctPerDay).toBeLessThanOrEqual(10_000);
  });

  it('au-delà du budget : 429, code dédié, Retry-After, et aucune lecture de la base', async () => {
    const { fastify, prisma } = await app();
    await spend(fastify, IDENTITY_LOOKUP_BUDGET.distinctPerDay);
    const reads = prisma.user.findMany.mock.calls.length;

    const res = await ask(fastify, [idAt(IDENTITY_LOOKUP_BUDGET.distinctPerDay + 1)]);

    expect(res.statusCode).toBe(429);
    expect(res.json()).toMatchObject({ success: false, code: 'IDENTITY_LOOKUP_BUDGET_EXCEEDED' });
    expect(typeof res.json().error).toBe('string');
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
    expect(prisma.user.findMany.mock.calls.length).toBe(reads);
    await fastify.close();
  });

  it('redemander des personnes déjà demandées ne coûte rien, même budget épuisé', async () => {
    const { fastify } = await app();
    await spend(fastify, IDENTITY_LOOKUP_BUDGET.distinctPerDay);

    const again = await ask(fastify, batch(1));

    expect(again.statusCode).toBe(200);
    await fastify.close();
  });

  it('un lot qui ferait déborder est refusé en entier, et ne consomme rien', async () => {
    const { fastify } = await app();
    await spend(fastify, IDENTITY_LOOKUP_BUDGET.distinctPerDay - 1);
    const overflowing = [idAt(IDENTITY_LOOKUP_BUDGET.distinctPerDay), idAt(IDENTITY_LOOKUP_BUDGET.distinctPerDay + 1)];

    expect((await ask(fastify, overflowing)).statusCode).toBe(429);
    expect((await ask(fastify, [idAt(IDENTITY_LOOKUP_BUDGET.distinctPerDay + 1)])).statusCode).toBe(200);
    await fastify.close();
  });

  it('le budget est par compte : un autre lecteur n’est pas touché', async () => {
    const { fastify } = await app();
    await spend(fastify, IDENTITY_LOOKUP_BUDGET.distinctPerDay);

    expect((await ask(fastify, [idAt(IDENTITY_LOOKUP_BUDGET.distinctPerDay + 1)], OTHER_VIEWER)).statusCode).toBe(200);
    await fastify.close();
  });

  it('Redis muet : la route REFUSE (503, code dédié) sans lire la base — fail-closed', async () => {
    const redis = { eval: jest.fn(async () => { throw new Error('Connection is closed.'); }) };
    const { fastify, prisma } = await app({ redis });

    const res = await ask(fastify, [idAt(1)]);

    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({ success: false, code: 'IDENTITY_LOOKUP_BUDGET_UNAVAILABLE' });
    expect(prisma.user.findMany).not.toHaveBeenCalled();
    await fastify.close();
  });
});
