/**
 * `GET /conversations/:id` sert `openCommunity` (#24603) : le salon appartient-il
 * à une communauté NON PRIVÉE et vivante ? C'est l'option que la loi partagée
 * `mentionableScope(type, { openCommunity })` lit (#24377) ; sans elle, un client
 * calcule `members` là où la passerelle accepte l'annuaire, et filtre en local
 * des contacts que la recherche distante rend ensuite.
 *
 * La lecture est celle de la portée côté passerelle (`SALON_COMMUNITY_SELECT`) :
 * privée, désactivée, supprimée ou absente ⇒ `false` (fail-closed). Rien d'autre
 * de la communauté ne part à côté.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { type FastifyInstance } from 'fastify';

const USER_ID = '507f1f77bcf86cd799439011';
const CONV_ID = '507f1f77bcf86cd799439aaa';
const COMMUNITY_ID = '507f1f77bcf86cd799439ccc';

jest.mock('../../../../utils/conversation-id-cache', () => ({
  resolveConversationId: async () => CONV_ID,
}));

jest.mock('../../../../routes/conversations/utils/access-control', () => ({
  canAccessConversation: async () => true,
  resolveCallerParticipant: async () => ({ id: 'p-1', role: 'member' }),
}));

jest.mock('../../../../services/MessageReadStatusService', () => ({
  MessageReadStatusService: class {
    getUnreadCount() { return Promise.resolve(0); }
  },
}));

jest.mock('../../../../services/PresenceVisibilityService', () => ({
  getPresenceVisibilityService: () => ({ resolveForTargets: async () => new Map() }),
}));

jest.mock('../../../../routes/users/presence-gate', () => ({
  viewerFromRequest: () => ({ id: USER_ID, role: 'USER' }),
  presenceFor: () => ({ showOnline: false, showLastSeenTimestamp: false }),
}));

import { registerConversationDetailRoute } from '../../../../routes/conversations/core-detail';

type CommunityRow = { readonly isPrivate: boolean; readonly isActive: boolean; readonly deletedAt: Date | null } | null;

const row = (community: CommunityRow) => ({
  id: CONV_ID,
  identifier: 'mee_salon',
  type: 'group',
  title: 'Le salon',
  communityId: community === null ? null : COMMUNITY_ID,
  community,
  isActive: true,
  createdAt: new Date('2026-07-01T10:00:00Z'),
  updatedAt: new Date('2026-08-01T10:00:00Z'),
  participants: [],
  _count: { participants: 3 },
});

async function buildApp(community: CommunityRow) {
  const findFirst = jest.fn(async (_args: unknown) => row(community));
  const prisma = {
    conversation: { findFirst },
    participant: { findFirst: jest.fn(async () => null) },
    user: { findUnique: jest.fn(async () => ({ birthDate: null })) },
  };
  const app: FastifyInstance = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('notificationService', { markConversationNotificationsAsRead: async () => undefined } as never);
  app.decorate('presenceChecker', undefined as never);
  const optionalAuth = async (req: { authContext?: unknown }) => {
    req.authContext = { isAuthenticated: true, isAnonymous: false, type: 'user', userId: USER_ID, registeredUser: { id: USER_ID, role: 'USER' } };
  };
  registerConversationDetailRoute(app, prisma as never, optionalAuth);
  await app.ready();
  return { app, findFirst };
}

const OPEN = { isPrivate: false, isActive: true, deletedAt: null };

async function served(community: CommunityRow, query = '') {
  const { app, findFirst } = await buildApp(community);
  const res = await app.inject({ method: 'GET', url: `/conversations/${CONV_ID}${query}` });
  await app.close();
  return { status: res.statusCode, data: res.json().data as Record<string, unknown>, findFirst };
}

describe('GET /conversations/:id — openCommunity (#24603)', () => {
  it('un salon d’une communauté non privée et vivante : true', async () => {
    const { status, data } = await served(OPEN);
    expect(status).toBe(200);
    expect(data.openCommunity).toBe(true);
  });

  it('une communauté privée : false', async () => {
    expect((await served({ ...OPEN, isPrivate: true })).data.openCommunity).toBe(false);
  });

  it('une communauté désactivée ou supprimée : false (la date décide, quoi que dise l’autre colonne)', async () => {
    expect((await served({ ...OPEN, isActive: false, deletedAt: new Date('2026-12-01T00:00:00Z') })).data.openCommunity).toBe(false);
    expect((await served({ ...OPEN, deletedAt: new Date('2026-12-01T00:00:00Z') })).data.openCommunity).toBe(false);
  });

  it('une conversation sans communauté : false', async () => {
    expect((await served(null)).data.openCommunity).toBe(false);
  });

  it('rien de la communauté ne part à côté', async () => {
    const { data } = await served(OPEN);
    expect(data.community).toBeUndefined();
    expect(JSON.stringify(data)).not.toContain('isPrivate');
  });

  it('la lecture projette les seules colonnes que la portée lit', async () => {
    const { findFirst } = await served(OPEN);
    const args = findFirst.mock.calls[0]?.[0] as { select: Record<string, unknown> };
    expect(args.select.community).toEqual({ select: { isPrivate: true, deletedAt: true } });
  });

  it('`?fields=id` ne lit pas la communauté et ne sert pas le champ', async () => {
    const { data, findFirst } = await served(OPEN, '?fields=id');
    const args = findFirst.mock.calls[0]?.[0] as { select: Record<string, unknown> };
    expect(args.select.community).toBeUndefined();
    expect(data.openCommunity).toBeUndefined();
  });

  it('`?fields=openCommunity` le sert', async () => {
    const { status, data } = await served(OPEN, '?fields=openCommunity');
    expect(status).toBe(200);
    expect(data.openCommunity).toBe(true);
  });
});
