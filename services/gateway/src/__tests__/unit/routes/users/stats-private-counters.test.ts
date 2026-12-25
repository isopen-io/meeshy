/**
 * Les compteurs PRIVÉS d'un profil ne partent qu'à son propriétaire (#4161).
 *
 * `GET /users/:userId/stats` servait à **tout compte authentifié** les
 * compteurs privés de n'importe qui — `totalMessages`, `totalConversations`,
 * `totalTranslations`, `friendRequestsReceived` — sans filtre d'amitié ni
 * préférence de confidentialité.
 *
 * Mesuré en intégration, avec un viewer tiers :
 *   totalMessages = 69 · totalConversations = 12 · friendRequestsReceived = 0
 *
 * Ce ne sont pas des statistiques d'audience : combien de messages quelqu'un
 * écrit et dans combien de conversations il est présent décrivent son usage
 * intime du produit.
 *
 * ## Le témoin est posé sur un viewer AUTHENTIFIÉ et NON propriétaire
 *
 * C'est le cas exact d'aujourd'hui, et le seul qui distingue les deux
 * versions : un témoin anonyme passerait au vert sans rien prouver, la route
 * exigeant déjà un compte.
 *
 * @jest-environment node
 */

import { withBlockRawRead } from '../../../helpers/block-raw-read';
import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { FastifyInstance } from 'fastify';

// Le `CacheStore` partagé n'est pas monté ici : chaque témoin relit l'audience (#19368).
jest.mock('../../../../services/CacheStore', () => ({ getCacheStore: () => undefined }));

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ error: jest.fn(), info: jest.fn(), warn: jest.fn() }) },
}));

jest.mock('../../../../middleware/rate-limiter', () => ({
  createDirectoryRouteRateLimitConfig: () => false,
}));

import { getUserStats } from '../../../../routes/users/preferences';

const PREFIXE = '/api/v1';
const PROPRIETAIRE = '507f1f77bcf86cd799439011';
const TIERS = '507f1f77bcf86cd799439022';

/** Ce qui décrit l'usage INTIME du produit — jamais pour un tiers. */
const PRIVES = ['totalMessages', 'totalConversations', 'totalTranslations', 'friendRequestsReceived'] as const;
/** Ce qui décrit une AUDIENCE — public par nature. */
const PUBLICS = ['postsCount', 'reelsCount', 'storiesCount', 'memberDays', 'achievements'] as const;

function buildApp() {
  const prisma = {
    user: withBlockRawRead({
      findMany: jest.fn(async () => []),
      // `hasBlocked` interroge `findFirst` avec `blockedUserIds` : personne n'est bloqué ici.
      findFirst: jest.fn<any>(async (args: any) => args?.where?.blockedUserIds ? null : ({
        id: PROPRIETAIRE,
        username: 'cible',
        createdAt: new Date('2026-01-01T00:00:00Z'),
      })),
      // `computeUserStats` relit la ligne pour son `createdAt` (ancienneté).
      // La route la résout d'abord par `findFirst` (id OU pseudo), puis
      // délègue le calcul : deux lectures, deux méthodes.
      findUnique: jest.fn<any>(async () => ({ createdAt: new Date('2026-01-01T00:00:00Z') })),
    }),
    message: {
      count: jest.fn<any>(async () => 69),
      groupBy: jest.fn<any>(async () => []),
      aggregateRaw: jest.fn<any>(async () => [{ n: 0 }]),
    },
    participant: { findMany: jest.fn<any>(async () => [{ id: "p1" }]), count: jest.fn<any>(async () => 12) },
    friendRequest: { count: jest.fn<any>(async () => 3) },
    post: { count: jest.fn<any>(async () => 7) },
    // `$runCommandRaw` n'est plus appelé : la route délègue à
    // `computeUserStats`, dont le comptage de traductions passe par l'API
    // TYPÉE (`translations: { not: { equals: null } }`). La commande brute que
    // la copie inline utilisait filtrait sur `'sender.userId'` — une RELATION
    // Prisma, pas un document imbriqué — et rendait donc 0 pour tout le monde.
  };
  return prisma;
}

async function monter(prisma: unknown, viewerId: string): Promise<FastifyInstance> {
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('authenticate', async (req: any) => {
    req.user = { userId: viewerId };
    req.authContext = {
      isAuthenticated: true,
      userId: viewerId,
      registeredUser: { id: viewerId, role: 'USER' },
    };
  });
  app.decorate('prisma', prisma as never);
  await app.register(async (i) => { await getUserStats(i); }, { prefix: PREFIXE });
  await app.ready();
  return app;
}

const lire = (app: FastifyInstance) =>
  app.inject({ method: 'GET', url: `${PREFIXE}/users/${PROPRIETAIRE}/stats` });

describe('Un TIERS authentifié ne voit pas les compteurs privés', () => {
  it('ne sert AUCUN des quatre compteurs privés', async () => {
    const app = await monter(buildApp(), TIERS);

    const res = await lire(app);

    expect(res.statusCode).toBe(200);
    const data = res.json().data ?? {};
    const fuites = PRIVES.filter((c) => c in data);
    expect(fuites).toEqual([]);

    await app.close();
  });

  it('sert bien les compteurs PUBLICS — resserrer ne doit pas vider', async () => {
    const app = await monter(buildApp(), TIERS);

    const data = (await lire(app)).json().data ?? {};

    for (const champ of PUBLICS) {
      expect(champ in data).toBe(true);
    }

    await app.close();
  });
});

describe('Le PROPRIÉTAIRE voit tout', () => {
  it('reçoit les quatre compteurs privés', async () => {
    const app = await monter(buildApp(), PROPRIETAIRE);

    const data = (await lire(app)).json().data ?? {};

    for (const champ of PRIVES) {
      expect(champ in data).toBe(true);
    }
    expect(data.totalMessages).toBe(69);

    await app.close();
  });
});

/**
 * #19371 — un PROCHE reçoit « En chiffres » (messages, traductions) sur cette
 * route comme sur `?expand=stats` : même loi, même préférence du sujet. Les
 * fils et les demandes reçues restent à soi.
 */
describe('Un PROCHE reçoit « En chiffres » (#19371)', () => {
  const LOW = PROPRIETAIRE < TIERS ? PROPRIETAIRE : TIERS;
  const HIGH = PROPRIETAIRE < TIERS ? TIERS : PROPRIETAIRE;
  const avecLien = (niveau: string, privacy?: Record<string, boolean>) => ({
    ...buildApp(),
    user: withBlockRawRead({
      ...buildApp().user,
      findMany: jest.fn<any>(async (args: any) =>
        (args?.where?.blockedUserIds ? [] : args?.where?.id?.in ?? []).map((id: string) => ({
          id, role: 'USER', birthDate: null, isActive: true, deletedAt: null, deactivatedAt: null,
        })),
      ),
      findUnique: jest.fn<any>(async () => ({ blockedUserIds: [], createdAt: new Date('2026-01-01T00:00:00Z') })),
    }),
    userRelation: {
      findUnique: jest.fn<any>(async () => ({ id: 'r1', userLowId: LOW, userHighId: HIGH, grantedByLow: niveau, grantedByHigh: niveau, transitions: [] })),
      findMany: jest.fn<any>(async () => []),
    },
    friendRequest: { count: jest.fn<any>(async () => 3), findFirst: jest.fn<any>(async () => null), findMany: jest.fn<any>(async () => []) },
    communityMember: { findMany: jest.fn<any>(async () => []) },
    userPreferences: { findMany: jest.fn<any>(async () => (privacy ? [{ userId: PROPRIETAIRE, privacy }] : [])) },
    userPreference: { findMany: jest.fn<any>(async () => []) },
  });

  it('ne sert rien au Proche d\'un compte qui n\'a RIEN réglé : le défaut reste fermé tant que #19372 n\'est pas tranchée', async () => {
    const app = await monter(avecLien('CLOSE'), TIERS);
    const data = (await lire(app)).json().data ?? {};
    await app.close();
    expect(PRIVES.filter((c) => c in data)).toEqual([]);
  });

  it('sert messages et traductions au Proche d\'un compte qui les a ouverts, jamais les fils ni les demandes reçues', async () => {
    const app = await monter(avecLien('CLOSE', { showProfileFigures: true }), TIERS);
    const data = (await lire(app)).json().data ?? {};
    await app.close();
    expect(data.totalMessages).toBe(69);
    expect('totalTranslations' in data).toBe(true);
    expect(['totalConversations', 'friendRequestsReceived'].filter((c) => c in data)).toEqual([]);
  });

  it("ne sert rien à l'Ami, ni au Proche d'une personne qui a coupé sa préférence", async () => {
    const ami = await monter(avecLien('FRIEND'), TIERS);
    const dataAmi = (await lire(ami)).json().data ?? {};
    await ami.close();
    const coupe = await monter(avecLien('CLOSE', { showProfileFigures: false }), TIERS);
    const dataCoupe = (await lire(coupe)).json().data ?? {};
    await coupe.close();
    expect(PRIVES.filter((c) => c in dataAmi)).toEqual([]);
    expect(PRIVES.filter((c) => c in dataCoupe)).toEqual([]);
  });
});
