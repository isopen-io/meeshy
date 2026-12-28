/**
 * #21414 — l'ACCEPTATION d'une demande pose, pour celui qui a l'autre dans son
 * carnet d'adresses, le nom du carnet sur la conversation directe qu'elle ouvre.
 *
 * Témoin de CÂBLAGE : il traverse la vraie route et lit l'écriture de la
 * préférence. La loi elle-même (nom déjà choisi, fiche vide, échec) est tenue
 * par `services/friendship/address-book-name.test.ts`.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import Fastify from 'fastify';

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ error: jest.fn(), info: jest.fn(), warn: jest.fn(), debug: jest.fn() }) },
}));

// Directive porteur du 2026-11-01 : une conversation naît chiffrée au repos,
// sous une clé obtenue avant sa création.
jest.mock('../../../../services/EncryptionService', () => ({
  getEncryptionService: jest.fn(async () => ({ activationKeyId: async () => 'server-key' })),
}));
jest.mock('../../../../utils/logger', () => ({ logError: jest.fn() }));
jest.mock('../../../../utils/socket-broadcast', () => ({ broadcastToUser: jest.fn() }));
jest.mock('../../../../utils/rate-limiter.js', () => ({
  createCustomRateLimiter: () => ({ middleware: () => async () => undefined }),
}));
jest.mock('../../../../utils/withMutationLog', () => ({
  ...(jest.requireActual('../../../../utils/withMutationLog') as object),
  withMutationLog: jest.fn(async (args: any) => args.op()),
}));
jest.mock('../../../../services/PresenceVisibilityService', () => ({
  getPresenceVisibilityService: () => ({
    resolveForTargets: async () => new Map(),
  }),
}));

import { directoryFriendRequestsRoutes } from '../../../../routes/directory/friend-requests';

const PREFIXE = '/api/v1/directory';
const MOI = '507f1f77bcf86cd799439011';
const AUTRE = '507f1f77bcf86cd799439022';
const FR_ID = 'aaaaaaaaaaaaaaaaaaaaaaaa';

const PARTIE = {
  id: AUTRE, username: 'alice', firstName: 'Alice', lastName: 'A', displayName: 'Alice', avatar: null,
  isOnline: false, lastActiveAt: null,
};

function prismaDouble(carnet: Record<string, string>) {
  return {
    contactAlias: { findMany: jest.fn<any>(async () => []) },
    userContact: {
      findMany: jest.fn<any>(async (args: any) =>
        carnet[args.where.ownerId] ? [{ matchedUserId: args.where.matchedUserId.in[0], displayName: carnet[args.where.ownerId] }] : []
      ),
    },
    userConversationPreferences: {
      findUnique: jest.fn<any>(async () => null),
      upsert: jest.fn<any>(async (args: any) => ({ ...args.create, tags: [], version: 1 })),
    },
    participant: { findFirst: jest.fn<any>(async () => ({ id: 'p1' })), findMany: jest.fn<any>(async () => []) },
    user: {
      // #13933 — « l'un a-t-il bloqué l'autre ? », relu avant d'accepter (`isBlockedBetween`).
      findFirst: jest.fn<any>(async () => null),
      // Rend ce que le `select` DEMANDE (#9711) — sinon une requête qui ne
      // ramène pas les colonnes du Prisme passerait au vert.
      findUnique: jest.fn<any>(async (args: any) => {
        const ligne: Record<string, unknown> = args?.where?.id === MOI
          ? { id: MOI, blockedUserIds: [], displayName: 'Moi', username: 'moi', deactivatedAt: null, systemLanguage: 'de', regionalLanguage: null, customDestinationLanguage: null, deviceLocale: null }
          : { id: AUTRE, blockedUserIds: [], displayName: 'Alice', username: 'alice', deactivatedAt: null, systemLanguage: '', regionalLanguage: 'es', customDestinationLanguage: null, deviceLocale: null };
        return args?.select
          ? Object.fromEntries(Object.keys(args.select).filter((k) => args.select[k]).map((k) => [k, ligne[k]]))
          : ligne;
      }),
    },
    friendRequest: {
      findFirst: jest.fn<any>(async () => null),
      findUnique: jest.fn<any>(async (args: any) =>
        args?.select
          ? { id: FR_ID, senderId: AUTRE, receiverId: MOI, status: 'pending' }
          : { id: FR_ID, senderId: AUTRE, receiverId: MOI, status: 'accepted', sender: PARTIE, receiver: PARTIE }
      ),
      update: jest.fn<any>(async () => ({ id: FR_ID, senderId: AUTRE, receiverId: MOI, status: 'accepted', sender: PARTIE, receiver: PARTIE })),
      deleteMany: jest.fn<any>(async () => ({ count: 1 })),
      findMany: jest.fn<any>(async () => []),
      create: jest.fn<any>(async () => ({ id: FR_ID })),
    },
    // Depuis les crans (#13933), accepter rejuge la demande sur le lien de la paire, même
    // sans niveau visé : les deux sont déjà Connaissances, le cran qui précède Ami.
    userRelation: {
      findUnique: jest.fn<any>(async () => ({
        id: 'aa0000000000000000000099', userLowId: MOI, userHighId: AUTRE,
        grantedByLow: 'ACQUAINTANCE', grantedByHigh: 'ACQUAINTANCE', transitions: [],
      })),
      findMany: jest.fn<any>(async () => []),
      updateMany: jest.fn<any>(async () => ({ count: 1 })),
    },
    pairInteractionDay: { findMany: jest.fn<any>(async () => []) },
    conversation: {
      // Aucune conversation directe préexistante : l'acceptation en CRÉE une,
      // et c'est cette création qui porte la table de droits.
      findFirst: jest.fn<any>(async () => null),
      create: jest.fn<any>(async () => ({ id: 'convid00000000000000001', identifier: 'abc', type: 'direct' })),
    },
  };
}

let dernierCorps: any = null;

async function accepter(carnet: Record<string, string>) {
  const prisma = prismaDouble(carnet);
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('prisma', prisma as never);
  app.decorate('notificationService', null);
  app.decorate('socialEvents', null);
  app.decorate('authenticate', async (req: any) => {
    req.user = { userId: MOI };
    req.authContext = { isAuthenticated: true, type: 'user', userId: MOI, registeredUser: { id: MOI, role: 'USER' } };
  });
  await app.register(directoryFriendRequestsRoutes, { prefix: PREFIXE });
  await app.ready();

  const res = await app.inject({
    method: 'PATCH',
    url: `${PREFIXE}/friend-requests/${FR_ID}`,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'accept' }),
  });
  await app.close();

  expect(res.statusCode).toBe(200);
  dernierCorps = res.json();
  return prisma.userConversationPreferences.upsert.mock.calls.map(([args]: any[]) => ({
    userId: args.where.userId_conversationId.userId,
    conversationId: args.where.userId_conversationId.conversationId,
    customName: args.create.customName,
  }));
}

describe("#21414 — accepter une demande nomme la conversation d'après le carnet d'adresses", () => {
  it("écrit le nom du carnet pour celui qui accepte, sur la conversation que l'acceptation ouvre", async () => {
    const ecritures = await accepter({ [MOI]: 'Alice Boulangerie' });

    expect(ecritures).toEqual([{ userId: MOI, conversationId: 'convid00000000000000001', customName: 'Alice Boulangerie' }]);
  });

  it("écrit aussi celui de l'émetteur de la demande, d'après SON carnet", async () => {
    const ecritures = await accepter({ [AUTRE]: 'Le voisin du 3e' });

    expect(ecritures).toEqual([{ userId: AUTRE, conversationId: 'convid00000000000000001', customName: 'Le voisin du 3e' }]);
  });

  it('sert au lecteur le nom personnel de chaque partie (`contactName`), et null sans nom', async () => {
    await accepter({ [MOI]: 'Alice Boulangerie' });
    expect(dernierCorps.data.sender.contactName).toBe('Alice Boulangerie');

    await accepter({});
    expect(dernierCorps.data.sender.contactName).toBeNull();
  });

  it("n'écrit aucune préférence quand aucun des deux n'a l'autre dans son carnet", async () => {
    expect(await accepter({})).toEqual([]);
  });
});
