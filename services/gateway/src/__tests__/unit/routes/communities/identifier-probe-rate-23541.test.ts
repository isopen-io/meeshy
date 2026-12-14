/**
 * #23541 — sonder des identifiants LISIBLES de communauté est borné, par compte.
 *
 * #21978 a fermé l'oracle par ObjectId : une communauté privée répond à un
 * étranger comme un identifiant inventé. Restait le chemin qu'on DEVINE
 * (« club-xyz ») : `GET /communities/check-identifier/:identifier` dit
 * `available: false` pour un identifiant pris, et `POST /communities` rend 409.
 * Aucun débit dédié ne bornait la sonde — seul le plafond global par ADRESSE.
 *
 * La disponibilité d'un identifiant reste nécessaire à la création (comme un
 * nom d'utilisateur) : la réponse n'est pas retirée, elle est BORNÉE, par
 * compte (deux personnes derrière une même sortie NAT ne se gênent pas).
 *
 * Pourquoi DEUX comptes : à un seul, un plafond par adresse et un plafond par
 * compte rendent le même verdict. C'est le second compte qui prouve la clé.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { FastifyRequest } from 'fastify';
import rateLimit from '@fastify/rate-limit';

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    child: jest.fn(() => ({ info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() })),
  },
}));

jest.mock('../../../../utils/sanitize', () => ({
  SecuritySanitizer: {
    sanitizeText: jest.fn((text: string) => text),
    sanitizePlainText: jest.fn((text: string) => text),
  },
}));

import { communityRoutes } from '../../../../routes/communities/index';
import {
  COMMUNITY_IDENTIFIER_PROBE_RATE,
  COMMUNITY_CREATION_RATE,
  communityIdentifierRateLimit,
} from '../../../../routes/communities/identifier-rate-limit';

const COMPTE_A = '507f1f77bcf86cd799439011';
const COMPTE_B = '507f1f77bcf86cd7994390b2';

type Monde = { readonly identifiantPris: boolean };

function prismaDouble(monde: Monde) {
  return {
    community: {
      findUnique: jest.fn(async () => (monde.identifiantPris ? { id: 'c1', identifier: 'mshy_pris' } : null)),
      findFirst: jest.fn(async () => null),
      findMany: jest.fn(async () => []),
      count: jest.fn(async () => 0),
    },
    communityMember: { findFirst: jest.fn(async () => null), findMany: jest.fn(async () => []) },
    conversation: { findMany: jest.fn(async () => []), count: jest.fn(async () => 0) },
    user: { findUnique: jest.fn(async () => null) },
    messageAttachment: { findFirst: jest.fn(async () => null) },
  };
}

async function monter(monde: Monde) {
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  const prisma = prismaDouble(monde);
  app.decorate('prisma', prisma as unknown);
  app.decorate('authenticate', async (request: FastifyRequest) => {
    const userId = String(request.headers['x-compte']);
    (request as unknown as { authContext: unknown }).authContext = {
      isAuthenticated: true,
      userId,
      registeredUser: { id: userId },
    };
  });
  await app.register(rateLimit, {
    global: false,
    skipOnError: true,
    keyGenerator: (request) => `global:${request.ip}`,
  });
  await app.register(communityRoutes);
  await app.ready();
  return { app, prisma };
}

async function sondes(app: Awaited<ReturnType<typeof monter>>['app'], compte: string, nombre: number) {
  const statuts: number[] = [];
  for (let i = 0; i < nombre; i += 1) {
    const reponse = await app.inject({
      method: 'GET',
      url: `/communities/check-identifier/mshy_club${i}`,
      headers: { 'x-compte': compte },
    });
    statuts.push(reponse.statusCode);
  }
  return statuts;
}

async function creations(app: Awaited<ReturnType<typeof monter>>['app'], compte: string, nombre: number) {
  const statuts: number[] = [];
  for (let i = 0; i < nombre; i += 1) {
    const reponse = await app.inject({
      method: 'POST',
      url: '/communities',
      headers: { 'x-compte': compte },
      payload: { name: `Club ${i}`, identifier: `mshy_club${i}` },
    });
    statuts.push(reponse.statusCode);
  }
  return statuts;
}

describe('GET /communities/check-identifier — la sonde est bornée par compte', () => {
  const MAX = COMMUNITY_IDENTIFIER_PROBE_RATE.max;

  it('au-delà du plafond, le compte reçoit 429 ; son voisin d’adresse garde son crédit entier', async () => {
    const { app } = await monter({ identifiantPris: true });
    const a = await sondes(app, COMPTE_A, MAX + 1);
    const b = await sondes(app, COMPTE_B, MAX);
    await app.close();

    expect(a.slice(0, MAX)).toEqual(Array(MAX).fill(200));
    expect(a[MAX]).toBe(429);
    expect(b).toEqual(Array(MAX).fill(200));
  }, 30_000);

  it('une sonde refusée ne lit pas la base et ne dit rien de l’identifiant', async () => {
    const { app, prisma } = await monter({ identifiantPris: true });
    await sondes(app, COMPTE_A, MAX);
    const lecturesAvant = prisma.community.findUnique.mock.calls.length;
    const refus = await app.inject({
      method: 'GET',
      url: '/communities/check-identifier/mshy_secret',
      headers: { 'x-compte': COMPTE_A },
    });
    await app.close();

    expect(refus.statusCode).toBe(429);
    expect(prisma.community.findUnique.mock.calls.length).toBe(lecturesAvant);
    const corps = refus.json() as Record<string, unknown>;
    expect(corps.code).toBe('RATE_LIMIT_EXCEEDED');
    expect(typeof corps.error).toBe('string');
    expect(JSON.stringify(corps)).not.toContain('mshy_secret');
    expect(corps).not.toHaveProperty('data');
  }, 30_000);

  it('un usage de création ordinaire (quelques vérifications pendant la frappe) ne touche jamais le plafond', () => {
    expect(MAX).toBeGreaterThanOrEqual(20);
  });
});

describe('POST /communities — le 409 « identifiant pris » est borné par compte', () => {
  const MAX = COMMUNITY_CREATION_RATE.max;

  it('au-delà du plafond, le compte reçoit 429 ; son voisin d’adresse garde son crédit entier', async () => {
    const { app } = await monter({ identifiantPris: true });
    const a = await creations(app, COMPTE_A, MAX + 1);
    const b = await creations(app, COMPTE_B, MAX);
    await app.close();

    expect(a.slice(0, MAX)).toEqual(Array(MAX).fill(409));
    expect(a[MAX]).toBe(429);
    expect(b).toEqual(Array(MAX).fill(409));
  }, 30_000);
});

describe('Les configs déclarent ce qu’elles font, au lieu de l’hériter', () => {
  it('la sonde compte le compte, après l’authentification, et échoue FERMÉ', () => {
    const config = communityIdentifierRateLimit('probe', COMMUNITY_IDENTIFIER_PROBE_RATE, 'ferme') as unknown as Record<string, unknown>;
    expect(config.hook).toBe('preHandler');
    expect(config.skipOnError).toBe(false);
  });

  it('la création échoue OUVERT : une panne du compteur ne ferme pas la création de communautés', () => {
    const config = communityIdentifierRateLimit('create', COMMUNITY_CREATION_RATE, 'ouvert') as unknown as Record<string, unknown>;
    expect(config.hook).toBe('preHandler');
    expect(config.skipOnError).toBe(true);
  });
});
