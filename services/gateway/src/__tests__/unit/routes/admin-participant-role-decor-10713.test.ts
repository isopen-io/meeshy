/**
 * #10713 — le changement de rang SOUVERAIN (admin, sans être membre) diffuse
 * le participant relue avec son contour équipé, comme la route de membre.
 *
 * `PATCH /admin/conversations/:conversationId/participants/:userId` relit la
 * ligne avec `participantListUserSelect`, qui charge `equippedAvatarRing`
 * « jamais servi tel quel : composé en `profileDecor` » — or la diffusion
 * `participant:role-updated` part de la sérialisation brute, sans composition :
 * le participant arrive sans `profileDecor`, et son avatar perd le contour
 * jusqu'au prochain rechargement complet. Le témoin lit la diffusion, plus
 * la projection qui l'a produite.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { FastifyInstance, FastifyRequest } from 'fastify';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    child: jest.fn(() => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() })),
  },
}));

const cutTogetherWhere = jest.fn(async (_scope: unknown) => undefined);
jest.mock('../../../services/together/togetherDeps', () => ({
  ...(jest.requireActual('../../../services/together/togetherDeps') as object),
  cutTogetherWhere: (scope: unknown) => cutTogetherWhere(scope),
}));

const ADMIN_ID = '507f1f77bcf86cd799439001';
const CONV_ID = '507f1f77bcf86cd799439aaa';
const MEMBER_ID = '507f1f77bcf86cd799439bbb';
const MOTIF = 'signalement #42 instruit';
const RING = 'contours-essentiels/perle';

type AnyRecord = Record<string, unknown>;

function fauxPrisma(contour: string | null) {
  return {
    conversation: {
      findUnique: jest.fn(async () => ({
        id: CONV_ID, identifier: 'mshy_team', type: 'group', title: 'Team',
        isActive: true, closedAt: null, communityId: null,
      })),
      findFirst: jest.fn(async () => null),
      update: jest.fn(async () => ({})),
    },
    user: {
      findUnique: jest.fn(async (args: { where: { id: string } }) => ({
        role: args.where.id === ADMIN_ID ? 'ADMIN' : 'USER',
      })),
    },
    participant: {
      findFirst: jest.fn(async () => ({
        id: 'pt-member', userId: MEMBER_ID, isActive: true, role: 'member', displayName: 'Bob',
      })),
      findUnique: jest.fn(async () => ({
        id: 'pt-member', userId: MEMBER_ID, conversationId: CONV_ID, type: 'user',
        displayName: 'Bob', avatar: null, role: 'admin', language: 'fr', isActive: true,
        isOnline: false, lastActiveAt: null, joinedAt: new Date('2026-01-01T00:00:00.000Z'),
        permissions: null, anonymousSession: null,
        user: {
          id: MEMBER_ID, username: 'bob', firstName: 'Bob', lastName: null,
          displayName: 'Bob', avatar: null, role: 'USER', isOnline: false,
          lastActiveAt: null, systemLanguage: 'fr', regionalLanguage: 'fr',
          customDestinationLanguage: 'fr', isActive: true,
          createdAt: new Date('2026-01-01T00:00:00.000Z'),
          updatedAt: new Date('2026-01-02T00:00:00.000Z'),
          deactivatedAt: null, equippedAvatarRing: contour,
        },
      })),
      findMany: jest.fn(async () => [
        { id: 'pt-member', userId: MEMBER_ID, isActive: true, role: 'admin', displayName: 'Bob' },
      ]),
      update: jest.fn(async () => ({})),
    },
    adminAuditLog: { create: jest.fn(async (args: { data: AnyRecord }) => ({ id: 'audit-1', ...args.data })) },
    $transaction: jest.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
  };
}

type FauxPrisma = ReturnType<typeof fauxPrisma>;

function fauxSocket() {
  const emissions: Array<{ rooms: string[]; event: string; payload: AnyRecord }> = [];
  const chain = (rooms: string[]): AnyRecord => ({
    to: (room: string) => chain([...rooms, room]),
    except: () => chain(rooms),
    emit: (event: string, payload: AnyRecord) => {
      emissions.push({ rooms, event, payload });
      return true;
    },
  });
  const io = {
    to: (room: string) => chain([room]),
    in: () => ({ fetchSockets: async () => [] }),
  };
  const manager = {
    getIO: () => io,
    invalidateParticipantCache: jest.fn(),
    endLiveLocationForDepartedMember: jest.fn(),
    endCallParticipationForDepartedMember: jest.fn(async () => undefined),
    endLiveLocationsForClosedConversation: jest.fn(),
  };
  return { handler: { getManager: () => manager }, manager, emissions };
}

async function monter(prisma: FauxPrisma) {
  const socket = fauxSocket();
  const app: FastifyInstance = Fastify({ logger: false });
  app.decorate('prisma', prisma as unknown as FastifyInstance['prisma']);
  app.decorate('socketIOHandler', socket.handler as unknown as FastifyInstance['socketIOHandler']);
  app.decorate('authenticate', async (request: FastifyRequest) => {
    (request as unknown as AnyRecord).authContext = {
      type: 'registered',
      isAuthenticated: true,
      isAnonymous: false,
      userId: ADMIN_ID,
      registeredUser: { id: ADMIN_ID, role: 'ADMIN' },
      hasFullAccess: true,
    };
  });
  const { registerConversationSettingsSovereignRoutes } = await import(
    '../../../routes/admin/conversation-settings-sovereign'
  );
  await app.register(async (scope) => registerConversationSettingsSovereignRoutes(scope), { prefix: '/api/v1' });
  await app.ready();
  return { app, socket };
}

const patchRole = (app: FastifyInstance) =>
  app.inject({
    method: 'PATCH',
    url: `/api/v1/admin/conversations/${CONV_ID}/participants/${MEMBER_ID}`,
    payload: { role: 'admin', reason: MOTIF },
  });

describe('#10713 — le rang souverain diffuse le contour du participant', () => {
  it('la diffusion `participant:role-updated` porte `profileDecor.avatarRing` résolu, jamais la colonne', async () => {
    const { app, socket } = await monter(fauxPrisma(RING));
    const res = await patchRole(app);

    expect(res.statusCode).toBe(200);
    const annonce = socket.emissions.find(
      (e) => e.event === SERVER_EVENTS.PARTICIPANT_ROLE_UPDATED && e.rooms.includes(`conversation:${CONV_ID}`),
    );
    expect(annonce).toBeDefined();
    expect((annonce!.payload.participant as AnyRecord).profileDecor).toEqual({
      avatarRing: { pack: 'contours-essentiels', item: 'perle', origin: 'builtin', contract: null },
    });
    expect(JSON.stringify(annonce!.payload.participant)).not.toContain('equippedAvatarRing');
    await app.close();
  });

  it('sans contour équipé, aucune clé — l’avatar d’avant, sans erreur', async () => {
    const { app, socket } = await monter(fauxPrisma(null));
    const res = await patchRole(app);

    expect(res.statusCode).toBe(200);
    const annonce = socket.emissions.find(
      (e) => e.event === SERVER_EVENTS.PARTICIPANT_ROLE_UPDATED && e.rooms.includes(`conversation:${CONV_ID}`),
    );
    expect(annonce).toBeDefined();
    expect(annonce!.payload.participant).not.toHaveProperty('profileDecor');
    await app.close();
  });
});
