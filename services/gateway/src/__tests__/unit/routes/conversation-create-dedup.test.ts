/**
 * conversation-create-dedup.test.ts
 *
 * Idempotence de POST /conversations pour les DM directes : une conversation
 * `direct` entre deux users est UNIQUE. Le flux « Nouvelle conversation →
 * Créer » renvoyait une NOUVELLE conversation à chaque appel (2 DM identiques
 * atabeth↔jcnm observées en prod le 2026-07-03 pendant les tests d'appel) —
 * la route doit rouvrir l'existante au lieu d'en créer une deuxième.
 * Groupes/public/global : jamais dédupliqués (plusieurs groupes avec les
 * mêmes membres sont légitimes).
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { sharedParticipations } from '../../helpers/direct-pair-world';

const CREATOR_ID = '507f1f77bcf86cd799439001';
const OTHER_ID = '507f1f77bcf86cd799439002';
const EXISTING_DM_ID = '507f1f77bcf86cd7994390bb';

// #14107 — la boîte de demandes a ses propres témoins (`messageRequests.test.ts`) :
// ici, un tête-à-tête s'ouvre direct, comme avant le lot.
jest.mock('../../../services/messaging/messageRequests', () => ({
  ...jest.requireActual<typeof import('../../../services/messaging/messageRequests')>('../../../services/messaging/messageRequests'),
  decideDirectOpening: jest.fn(async () => ({ kind: 'direct' })),
  decideOpenings: jest.fn(async () => new Map()),
}));

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    child: jest.fn(() => ({
      info: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
      debug: jest.fn(),
    })),
  },
}));

// Directive porteur du 2026-11-01 : une conversation naît chiffrée au repos,
// sous une clé obtenue avant sa création.
jest.mock('../../../services/EncryptionService', () => ({
  getEncryptionService: jest.fn(async () => ({ activationKeyId: async () => 'server-key' })),
}));

type PrismaOpts = {
  existingDirect: boolean;
};

function makeExistingDm() {
  return {
    id: EXISTING_DM_ID,
    identifier: 'mshy_existing-dm',
    type: 'direct',
    title: null,
    createdAt: new Date('2026-07-01T10:00:00Z'),
    participants: [
      { userId: CREATOR_ID, isActive: true, user: { id: CREATOR_ID, username: 'creator', displayName: 'Creator', avatar: null, banner: null } },
      { userId: OTHER_ID, isActive: true, user: { id: OTHER_ID, username: 'other', displayName: 'Other', avatar: null, banner: null } },
    ],
  };
}

function createMockPrisma(opts: PrismaOpts) {
  const conversationCreate = jest.fn(async () => ({
    id: '507f1f77bcf86cd7994390aa',
    identifier: 'mshy_new',
    type: 'direct',
    title: null,
    createdAt: new Date(),
    participants: [],
  }));
  // Two distinct findFirst callers on this route: the identifier-uniqueness
  // check (where.identifier) must keep returning null; the direct-dedup
  // lookup (where.type === 'direct') returns the existing DM when opted in.
  const conversationFindFirst = jest.fn(async (args: any) => {
    if (args?.where?.type === 'direct' && opts.existingDirect) return makeExistingDm();
    return null;
  });

  const existing = opts.existingDirect ? [EXISTING_DM_ID] : [];
  const prisma = {
    conversation: {
      findFirst: conversationFindFirst,
      findMany: jest.fn(async () => existing.map((id) => ({ id }))),
      create: conversationCreate,
      // Rouvrir un tête-à-tête sans mode le chiffre au repos (2026-11-01).
      updateMany: jest.fn(async () => ({ count: 1 })),
    },
    user: {
      findMany: jest.fn(async () => [
        { id: CREATOR_ID, displayName: 'Creator', username: 'creator' },
        { id: OTHER_ID, displayName: 'Other', username: 'other' },
      ]),
      findFirst: jest.fn(async () => null), // no block
    },
    participant: { findFirst: jest.fn(async () => null), findMany: jest.fn(sharedParticipations(...existing)) },
    notification: { create: jest.fn(async () => ({})) },
  } as unknown as PrismaClient;

  return { prisma, conversationCreate, conversationFindFirst };
}

async function buildApp(prisma: PrismaClient): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  const optionalAuth = async (request: FastifyRequest, _reply: FastifyReply): Promise<void> => {
    (request as unknown as Record<string, unknown>).authContext = {
      type: 'registered',
      isAuthenticated: true,
      isAnonymous: false,
      userId: CREATOR_ID,
      registeredUser: { id: CREATOR_ID },
      hasFullAccess: true,
    };
  };
  const { registerCoreRoutes } = await import('../../../routes/conversations/core');
  registerCoreRoutes(app, prisma, optionalAuth, optionalAuth);
  await app.ready();
  return app;
}

describe('POST /conversations — direct-DM idempotence', () => {
  it('returns the EXISTING direct DM (200) instead of creating a duplicate', async () => {
    const { prisma, conversationCreate } = createMockPrisma({ existingDirect: true });
    const app = await buildApp(prisma);

    const res = await app.inject({
      method: 'POST',
      url: '/conversations',
      headers: { authorization: 'Bearer x' },
      payload: { type: 'direct', participantIds: [OTHER_ID] },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.success).toBe(true);
    expect(body.data.id).toBe(EXISTING_DM_ID);
    expect(conversationCreate).not.toHaveBeenCalled();

    await app.close();
  });

  it('reopens the MOST RECENTLY ACTIVE DM when several duplicates exist — le RANG, lu par ses deux flux', async () => {
    // 5 DM atabeth↔jcnm observées en prod (doublons historiques d'avant le
    // fix) : sans ordre, findFirst rouvrirait une DM arbitraire — celle que
    // l'utilisateur N'UTILISE PAS. La plus récemment active gagne.
    //
    // #19835 — « active » est le RANG (max(`lastMessageAt`, `lastActivityAt`),
    // #9026), et un `max` de deux colonnes ne s'écrit pas en `orderBy` Prisma :
    // la lecture se fait en DEUX flux bornés, chacun départagé sur `id`. Ce
    // témoin-ci ne garde que la forme des lectures ; la ligne SERVIE, elle, est
    // gardée par `conversation-reopen-most-recently-active.test.ts`, dont le
    // double évalue l'ordre contre des documents en mémoire.
    const { prisma, conversationFindFirst } = createMockPrisma({ existingDirect: true });
    const app = await buildApp(prisma);

    await app.inject({
      method: 'POST',
      url: '/conversations',
      headers: { authorization: 'Bearer x' },
      payload: { type: 'direct', participantIds: [OTHER_ID] },
    });

    const dedupOrders = conversationFindFirst.mock.calls
      .filter((c: any[]) => c[0]?.where?.type === 'direct')
      .map((c: any[]) => c[0].orderBy);
    expect(dedupOrders).toEqual(
      expect.arrayContaining([
        [{ lastMessageAt: 'desc' }, { id: 'desc' }],
        [{ lastActivityAt: 'desc' }, { id: 'desc' }],
      ]),
    );

    await app.close();
  });

  it('creates the direct DM when none exists between the two users', async () => {
    const { prisma, conversationCreate } = createMockPrisma({ existingDirect: false });
    const app = await buildApp(prisma);

    const res = await app.inject({
      method: 'POST',
      url: '/conversations',
      headers: { authorization: 'Bearer x' },
      payload: { type: 'direct', participantIds: [OTHER_ID] },
    });

    expect(res.statusCode).toBe(201);
    expect(conversationCreate).toHaveBeenCalledTimes(1);

    await app.close();
  });

  it('never dedupes GROUP conversations (same members twice is legitimate)', async () => {
    const { prisma, conversationCreate, conversationFindFirst } = createMockPrisma({ existingDirect: true });
    const app = await buildApp(prisma);

    const res = await app.inject({
      method: 'POST',
      url: '/conversations',
      headers: { authorization: 'Bearer x' },
      payload: { type: 'group', title: 'Team', participantIds: [OTHER_ID] },
    });

    expect(res.statusCode).toBe(201);
    expect(conversationCreate).toHaveBeenCalledTimes(1);
    const dedupCalls = conversationFindFirst.mock.calls.filter((c: any[]) => c[0]?.where?.type === 'direct');
    expect(dedupCalls.length).toBe(0);

    await app.close();
  });
});
