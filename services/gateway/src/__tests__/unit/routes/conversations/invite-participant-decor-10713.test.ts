/**
 * #10713 — le participant SERVI par une invitation porte son contour équipé.
 *
 * `POST /conversations/:id/invite` relit le nouvel adhérent avec
 * `INVITED_MEMBER_INCLUDE`, qui ne charge pas `equippedAvatarRing`, puis le
 * sérialise sans composer `profileDecor` : l'invité arrive sans contour,
 * alors que la liste et la fiche de conversation le servent. Deux lectures,
 * comme pour `/sync` : un témoin de VALEUR sur la réponse, un témoin de
 * PROJECTION sur la relecture qui l'a produite.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach } from '@jest/globals';

const mockResolveConversationId = jest.fn<any>();
const mockSendSuccess = jest.fn<any>((reply: any) => reply);

jest.mock('../../../../services/messaging/messageRequests', () => ({
  ...jest.requireActual<object>('../../../../services/messaging/messageRequests'),
  decideDirectOpening: jest.fn(async () => ({ kind: 'direct' })),
}));
jest.mock('../../../../utils/conversation-id-cache', () => ({
  resolveConversationId: (...args: any[]) => mockResolveConversationId(...args),
}));
jest.mock('../../../../utils/response', () => ({
  sendSuccess: (...args: any[]) => mockSendSuccess(...args),
  sendBadRequest: jest.fn<any>((reply: any) => reply),
  sendUnauthorized: jest.fn<any>((reply: any) => reply),
  sendForbidden: jest.fn<any>((reply: any) => reply),
  sendNotFound: jest.fn<any>((reply: any) => reply),
  sendConflict: jest.fn<any>((reply: any) => reply),
  sendInternalError: jest.fn<any>((reply: any) => reply),
  sendError: jest.fn<any>((reply: any) => reply),
}));
jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    child: jest.fn<any>().mockReturnValue({
      error: jest.fn<any>(), info: jest.fn<any>(), warn: jest.fn<any>(), debug: jest.fn<any>(),
    }),
  },
}));
jest.mock('../../../../utils/participant-lookup-cache', () => ({ invalidateParticipantLookup: jest.fn<any>() }));
jest.mock('../../../../services/PresenceVisibilityService', () => ({
  getPresenceVisibilityService: jest.fn<any>().mockReturnValue({
    resolveForTarget: jest.fn<any>().mockResolvedValue({ showOnline: false, showLastActive: false }),
    filterPresenceForViewer: jest.fn<any>((_viewer: any, rows: any) => rows),
  }),
}));
jest.mock('../../../../services/achievements/CerclesAchievements', () => ({
  CerclesAchievements: jest.fn().mockImplementation(() => ({ recordEvent: jest.fn<any>().mockResolvedValue(undefined) })),
}));

import { registerInviteRoute } from '../../../../routes/conversations/sharing-invite';

const CONV_ID = '507f1f77bcf86cd799439011';
const ACTOR_ID = '507f1f77bcf86cd799439022';
const TARGET_ID = '507f1f77bcf86cd799439033';
const ACTOR_ROW_ID = '507f1f77bcf86cd799439077';
const OTHER_ID = '507f1f77bcf86cd799439044';

const targetUser = (contour: string | null) => ({
  id: TARGET_ID, username: 'target', displayName: 'Target', avatar: 'https://cdn/target.png',
  systemLanguage: 'es', regionalLanguage: null, customDestinationLanguage: null, deviceLocale: null,
  firstName: 'T', lastName: 'Arget', role: 'USER', deactivatedAt: null,
  createdAt: new Date('2025-01-01'), updatedAt: new Date('2025-01-01'),
  equippedAvatarRing: contour,
});

function buildWorld(contour: string | null) {
  const actorRow = {
    id: ACTOR_ROW_ID, userId: ACTOR_ID, conversationId: CONV_ID, role: 'moderator', type: 'user',
    isActive: true, bannedAt: null, displayName: 'Actor', joinedAt: new Date('2026-01-01'),
    user: { id: ACTOR_ID, username: 'actor', role: 'USER' },
  };
  const otherRow = { ...actorRow, id: 'other-row', userId: OTHER_ID, role: 'member', displayName: 'Other' };
  const rows: any[] = [actorRow, otherRow];
  const created: any[] = [];

  const matches = (row: any, where: any) =>
    (where?.userId === undefined || (typeof where.userId === 'string' ? where.userId === row.userId : !(where.userId.notIn ?? []).includes(row.userId)))
    && (where?.conversationId === undefined || where.conversationId === row.conversationId)
    && (where?.isActive === undefined || where.isActive === row.isActive)
    && (where?.id === undefined || where.id === row.id);

  const prisma = {
    conversation: {
      findUnique: jest.fn<any>(async (args: any) => ({
        id: CONV_ID, type: 'group', title: 'Groupe', isActive: true, closedAt: null, communityId: null,
        encryptionMode: null, createdAt: new Date('2025-01-01'),
        participants: rows.filter((row) => matches(row, args?.include?.participants?.where)),
      })),
      update: jest.fn<any>().mockResolvedValue({ id: CONV_ID }),
    },
    participant: {
      findFirst: jest.fn<any>(async (args: any) => [...rows, ...created].find((row) => matches(row, args?.where)) ?? null),
      findUnique: jest.fn<any>(async (args: any) => {
        const row = [...rows, ...created].find((r) => r.id === args?.where?.id);
        return row ? { ...row, user: targetUser(contour) } : null;
      }),
      findMany: jest.fn<any>(async (args: any) => [...rows, ...created].filter((row) => matches(row, args?.where))),
      create: jest.fn<any>(async (args: any) => {
        const row = { id: 'created-row', isActive: true, ...args?.data };
        created.push(row);
        return { ...row, user: targetUser(contour) };
      }),
      update: jest.fn<any>(async (args: any) => ({ id: args?.where?.id, ...args?.data, user: targetUser(contour) })),
      count: jest.fn<any>().mockResolvedValue(rows.length + 1),
    },
    user: {
      findUnique: jest.fn<any>(async () => targetUser(contour)),
      findFirst: jest.fn<any>(async () => targetUser(contour)),
      findMany: jest.fn<any>().mockResolvedValue([]),
    },
    message: { create: jest.fn<any>(async (args: any) => ({ id: 'sys-row', ...args?.data })) },
  } as any;

  const io = { to: jest.fn<any>(() => ({ emit: jest.fn<any>() })) };
  const manager = {
    getIO: jest.fn<any>().mockReturnValue(io),
    joinUserToConversationRoom: jest.fn<any>().mockResolvedValue(undefined),
    broadcastMessage: jest.fn<any>().mockResolvedValue(undefined),
  };
  const notificationService = {
    createMemberJoinedNotification: jest.fn<any>().mockResolvedValue(undefined),
    createMemberJoinedNotificationsBatch: jest.fn<any>().mockResolvedValue(0),
    createConversationInviteNotification: jest.fn<any>().mockResolvedValue(undefined),
    createAddedToConversationNotification: jest.fn<any>().mockResolvedValue(undefined),
  };
  const routes: { method: string; path: string; handler: any }[] = [];
  const register = (method: string) => jest.fn<any>((path: string, options: any, handler: any) => {
    routes.push({ method, path, handler: handler ?? options.handler ?? options });
  });
  const fastify = {
    routes, prisma, notificationService,
    mentionService: { invalidateCacheForConversation: jest.fn<any>().mockResolvedValue(undefined) },
    socketIOHandler: { getManager: jest.fn<any>().mockReturnValue(manager) },
    get: register('GET'), post: register('POST'), patch: register('PATCH'), delete: register('DELETE'),
  } as any;
  const engagement = { recordActivity: jest.fn<any>().mockResolvedValue(undefined) };

  return { prisma, fastify, manager, notificationService, engagement };
}

async function inviter(contour: string | null) {
  const world = buildWorld(contour);
  registerInviteRoute(world.fastify, world.prisma, world.engagement);
  const route = world.fastify.routes.find((r: any) => r.method === 'POST' && r.path.endsWith(':id/invite'));
  if (!route) throw new Error('POST *:id/invite introuvable');

  const reply: any = { status: jest.fn<any>(), send: jest.fn<any>() };
  reply.status.mockReturnValue(reply);
  await route.handler({
    params: { id: CONV_ID }, body: { userId: TARGET_ID }, headers: {}, ip: '127.0.0.1',
    authContext: {
      type: 'user', userId: ACTOR_ID, isAuthenticated: true, isAnonymous: false,
      registeredUser: { id: ACTOR_ID, role: 'USER' },
    },
    user: { userId: ACTOR_ID },
  }, reply);
  return world;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockResolveConversationId.mockResolvedValue(CONV_ID);
});

describe('#10713 — l’invité porte son contour dans la réponse', () => {
  it('sert `participant.profileDecor.avatarRing` résolu, jamais la colonne', async () => {
    await inviter('contours-essentiels/perle');

    expect(mockSendSuccess).toHaveBeenCalledTimes(1);
    const body = mockSendSuccess.mock.calls[0][1] as { participant: Record<string, unknown> };
    expect(body.participant.profileDecor).toEqual({
      avatarRing: { pack: 'contours-essentiels', item: 'perle', origin: 'builtin', contract: null },
    });
    expect(JSON.stringify(body.participant)).not.toContain('equippedAvatarRing');
  });

  it('demande `equippedAvatarRing` à la relecture du nouvel adhérent', async () => {
    const world = await inviter('contours-essentiels/perle');

    const relecture = world.prisma.participant.findUnique.mock.calls.find(
      (call: any[]) => call[0]?.include?.user?.select,
    );
    expect(relecture).toBeDefined();
    expect(JSON.stringify(relecture![0].include)).toContain('"equippedAvatarRing":true');
  });

  it('sans contour équipé, aucune clé — l’avatar d’avant, sans erreur', async () => {
    await inviter(null);

    expect(mockSendSuccess).toHaveBeenCalledTimes(1);
    const body = mockSendSuccess.mock.calls[0][1] as { participant: Record<string, unknown> };
    expect(body.participant).not.toHaveProperty('profileDecor');
  });
});
