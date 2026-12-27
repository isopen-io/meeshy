/**
 * Extended tests for getUserStats in preferences.ts — covers:
 *   - Achievement unlock branches (isUnlocked=true) when counts exceed thresholds
 *   - $runCommandRaw returning no `n` field → `r.n ?? 0` right-side branch
 *   - languagesRaw.filter(Boolean) — falsy entry filtered out
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { FastifyInstance, FastifyRequest } from 'fastify';

// ─── Mocks ────────────────────────────────────────────────────────────────────

// Le `CacheStore` partagé n'est pas monté ici : chaque témoin relit l'audience (#19368).
jest.mock('../../../../services/CacheStore', () => ({ getCacheStore: () => undefined }));

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    child: jest.fn(() => ({
      info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn(),
    })),
  },
}));

jest.mock('../../../../utils/logger', () => ({
  logError: jest.fn(),
}));

// ─── Import after mocks ───────────────────────────────────────────────────────

import { getUserStats } from '../../../../routes/users/preferences';

// ─── Constants ────────────────────────────────────────────────────────────────

const TARGET_USER_ID  = '507f1f77bcf86cd799439022';

// ─── App factory ──────────────────────────────────────────────────────────────

async function buildApp(prismaOverrides: Record<string, any> = {}): Promise<FastifyInstance> {
  const prisma = {
    user: {
      findRaw: jest.fn(async () => []),
      findMany: jest.fn(async () => []),
      findFirst: jest.fn<any>().mockResolvedValue({
        id: TARGET_USER_ID,
        createdAt: new Date('2020-01-01'),
      }),
      // `computeUserStats` relit `createdAt` par `findUnique`, DANS le même
      // `Promise.all` que les comptages. Sans cette surface, l'accès lève
      // SYNCHRONEMENT pendant la construction du tableau : les promesses de
      // comptage déjà créées ne reçoivent alors jamais de gestionnaire, et le
      // processus tombe en `UnhandledPromiseRejection` au lieu de rendre 500.
      findUnique: jest.fn<any>().mockResolvedValue({ createdAt: new Date('2020-01-01') }),
    },
    message: {
      count:   jest.fn<any>().mockResolvedValue(0),
      groupBy: jest.fn<any>().mockResolvedValue([]),
    },
    participant: {
      findMany: jest.fn<any>(async () => [{ id: "p1" }]),
      count: jest.fn<any>().mockResolvedValue(0),
    },
    friendRequest: {
      count: jest.fn<any>().mockResolvedValue(0),
    },
    post: {
      count: jest.fn<any>().mockResolvedValue(0),
    },
    $runCommandRaw: jest.fn<any>().mockResolvedValue({ n: 0 }),
    ...prismaOverrides,
  } as any;

  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('prisma', prisma);
  // Le viewer est le PROPRIÉTAIRE de la cible.
  //
  // Ces témoins portent sur le CALCUL des compteurs, pas sur leur autorisation :
  // depuis #4161, les quatre compteurs privés (`totalMessages`,
  // `totalConversations`, `totalTranslations`, `friendRequestsReceived`) ne
  // partent qu'à soi et à l'administration. Un viewer TIERS — ce qu'ils
  // utilisaient — ne les reçoit plus, et ces témoins mesuraient alors une
  // charge amputée sans le dire.
  //
  // La garde d'autorisation a ses propres témoins :
  // `stats-private-counters.test.ts`, qui exerce précisément le cas tiers.
  app.decorate('authenticate', async (req: FastifyRequest) => {
    (req as any).authContext = {
      isAuthenticated: true,
      userId: TARGET_USER_ID,
      registeredUser: { id: TARGET_USER_ID },
    };
  });

  await getUserStats(app);
  await app.ready();
  return app;
}

// ─── Achievement unlock: isUnlocked=true branches ─────────────────────────────

describe('GET /users/:userId/stats — achievements unlocked when counts exceed thresholds', () => {
  it('marks bavard unlocked when totalMessages >= 1000', async () => {
    const app = await buildApp({
      message: {
        count:   jest.fn<any>().mockResolvedValue(1500),
        groupBy: jest.fn<any>().mockResolvedValue([{ originalLanguage: 'fr' }, { originalLanguage: 'en' }]),
      },
      participant: { findMany: jest.fn<any>(async () => [{ id: "p1" }]), count: jest.fn<any>().mockResolvedValue(15) },
      friendRequest: { count: jest.fn<any>().mockResolvedValue(60) },
      $runCommandRaw: jest.fn<any>().mockResolvedValue({ n: 150 }),
    });
    const res = await app.inject({ method: 'GET', url: `/users/${TARGET_USER_ID}/stats` });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    const achievements = body.data.achievements as Array<{ id: string; isUnlocked: boolean; progress: number }>;
    const bavard = achievements.find(a => a.id === 'bavard');
    expect(bavard?.isUnlocked).toBe(true);
    expect(bavard?.progress).toBe(1);
    const connecteur = achievements.find(a => a.id === 'connecteur');
    expect(connecteur?.isUnlocked).toBe(true);
    const populaire = achievements.find(a => a.id === 'populaire');
    expect(populaire?.isUnlocked).toBe(true);
    await app.close();
  });

  it('marks polyglotte unlocked when languagesUsed >= 5', async () => {
    const app = await buildApp({
      message: {
        count:   jest.fn<any>().mockResolvedValue(10),
        groupBy: jest.fn<any>().mockResolvedValue([
          { originalLanguage: 'fr' },
          { originalLanguage: 'en' },
          { originalLanguage: 'es' },
          { originalLanguage: 'de' },
          { originalLanguage: 'pt' },
          { originalLanguage: '' },  // falsy — filtered out by filter(Boolean)
        ]),
      },
    });
    const res = await app.inject({ method: 'GET', url: `/users/${TARGET_USER_ID}/stats` });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    const achievements = body.data.achievements as Array<{ id: string; isUnlocked: boolean }>;
    const polyglotte = achievements.find(a => a.id === 'polyglotte');
    expect(polyglotte?.isUnlocked).toBe(true);
    // Empty language string is filtered out
    expect(body.data.languages).not.toContain('');
    await app.close();
  });

  it('marks fidele unlocked when memberDays >= 30 (old account)', async () => {
    const oldDate = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000);
    const app = await buildApp({
      user: {
        findRaw: jest.fn(async () => []),
        findMany: jest.fn(async () => []),
        findFirst: jest.fn<any>().mockResolvedValue({
          id: TARGET_USER_ID,
          createdAt: oldDate,
        }),
        // L'ancienneté se calcule sur CETTE lecture — c'est elle que le témoin
        // pilote, la première ne servant qu'à résoudre id-ou-pseudo.
        findUnique: jest.fn<any>().mockResolvedValue({ createdAt: oldDate }),
      },
    });
    const res = await app.inject({ method: 'GET', url: `/users/${TARGET_USER_ID}/stats` });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    const fidele = (body.data.achievements as Array<{ id: string; isUnlocked: boolean }>)
      .find(a => a.id === 'fidele');
    expect(fidele?.isUnlocked).toBe(true);
    await app.close();
  });
});

// ─── totalConversations counts only ACTIVE memberships ────────────────────────

describe('GET /users/:userId/stats — totalConversations excludes left/banned/removed conversations', () => {
  it('filters participant.count by isActive: true', async () => {
    const participantCount = jest.fn<any>().mockResolvedValue(5);
    const app = await buildApp({
      participant: { findMany: jest.fn<any>(async () => [{ id: "p1" }]), count: participantCount },
    });
    const res = await app.inject({ method: 'GET', url: `/users/${TARGET_USER_ID}/stats` });
    expect(res.statusCode).toBe(200);
    // Participant rows are soft-deactivated on leave/ban/delete-for-me, never
    // deleted — the count MUST be scoped to active memberships or it inflates
    // totalConversations with conversations the user is no longer in.
    expect(participantCount).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ isActive: true }),
      })
    );
    expect(res.json().data.totalConversations).toBe(5);
    await app.close();
  });
});

// ─── Les traductions se comptent sur la BONNE colonne ────────────────────────

describe('GET /users/:userId/stats — le comptage des traductions', () => {
  it('interroge `Message.translations`, et jamais un chemin imbriqué inexistant', async () => {
    // Ce témoin remplace celui du repli `r.n ?? 0` d'une commande brute que la
    // route n'exécute plus. Il garde ce qui avait RÉELLEMENT cassé : la copie
    // inline comptait par `$runCommandRaw` sur `{'sender.userId': …}` — or
    // `sender` est une RELATION Prisma, pas un document imbriqué. Le filtre ne
    // matchait rien, et `totalTranslations` valait 0 pour tout le monde
    // (mesuré en intégration : 37 par `/users/me/stats`, 0 ici, même compte).
    const count = jest.fn<any>().mockResolvedValue(42);
    const app = await buildApp({
      message: { count, groupBy: jest.fn<any>().mockResolvedValue([]) },
    });

    const res = await app.inject({ method: 'GET', url: `/users/${TARGET_USER_ID}/stats` });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.totalTranslations).toBe(42);

    const appels = count.mock.calls.map(([args]: [any]) => args?.where ?? {});
    const traductions = appels.filter((w: any) => w.translations !== undefined);
    expect(traductions).toHaveLength(1);
    // Par `senderId` — les identités du compte lues d'abord — et plus jamais
    // par la relation `sender`, que MongoDB paie d'un `$lookup` par message.
    expect(traductions[0].sender).toBeUndefined();
    expect(traductions[0].senderId).toEqual({ in: ['p1'] });
    await app.close();
  });
});

// ─── Lines 473-474: getUserStats catch block ──────────────────────────────────

describe('GET /users/:userId/stats — catch block (lines 473-474)', () => {
  it('returns 500 when prisma.message.count throws', async () => {
    const app = await buildApp({
      message: {
        count:   jest.fn<any>().mockRejectedValue('DB error string'),
        groupBy: jest.fn<any>().mockResolvedValue([]),
      },
    });
    const res = await app.inject({ method: 'GET', url: `/users/${TARGET_USER_ID}/stats` });
    expect(res.statusCode).toBe(500);
    await app.close();
  });
});
