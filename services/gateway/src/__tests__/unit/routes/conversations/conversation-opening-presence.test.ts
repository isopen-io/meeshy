/**
 * La présence d'un membre dans la réponse de `POST /conversations` suit la loi
 * de présence, pour les trois façons d'ouvrir : naître, rouvrir, rejouer.
 *
 * La loi est RÉELLE (`resolvePresenceVisibility`) ; le double du service ne fait
 * que nommer le lien entre le lecteur et l'autre membre. L'activité d'un inscrit
 * vit sur son COMPTE, et le double n'en rend que les colonnes demandées.
 *
 * @jest-environment node
 */
import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import Fastify, { type FastifyRequest } from 'fastify';

jest.mock('../../../../services/messaging/messageRequests', () => ({
  ...jest.requireActual<object>('../../../../services/messaging/messageRequests'),
  decideOpenings: jest.fn(async () => new Map()),
}));
jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ error: () => undefined, info: () => undefined, warn: () => undefined, debug: () => undefined }) },
}));
jest.mock('../../../../services/EncryptionService', () => ({
  getEncryptionService: jest.fn(async () => ({ activationKeyId: async () => 'server-key' })),
}));
jest.mock('../../../../services/achievements/CerclesAchievements', () => ({
  CerclesAchievements: jest.fn<any>().mockImplementation(() => ({ recordEvent: jest.fn<any>().mockResolvedValue(undefined) })),
}));
jest.mock('../../../../utils/blocking', () => ({
  ...jest.requireActual<object>('../../../../utils/blocking'),
  isBlockedBetween: async () => false,
}));
const mockResolveForTargets = jest.fn<any>();
jest.mock('../../../../services/PresenceVisibilityService', () => ({
  getPresenceVisibilityService: () => ({ resolveForTargets: (...args: unknown[]) => mockResolveForTargets(...args) }),
}));

import type { RelationLevel } from '@meeshy/shared/types/relation';
import { resolvePresenceVisibility } from '@meeshy/shared/utils/presence-visibility';
import { registerCreateConversationRoute } from '../../../../routes/conversations/core-lifecycle';
import { registerClientMutationIdHook } from '../../../../middleware/clientMutationId';
import { inMemoryMutationLog } from '../../../helpers/inMemoryMutationLog';
import { sharedParticipations } from '../../../helpers/direct-pair-world';

const ADA = '507f1f77bcf86cd799439021';
const BOB = '507f1f77bcf86cd799439022';
const EXISTING = '507f1f77bcf86cd7994390a1';
const SEEN = new Date(Date.now() - 30_000);
const JOINED = new Date('2026-09-01T08:00:00.000Z');

type Row = Record<string, any>;
type Door = 'naître' | 'rouvrir' | 'rejouer';

const linkedAs = (relationLevel: RelationLevel) =>
  mockResolveForTargets.mockImplementation(async (viewer: { userId: string; role: string } | null, ids: readonly string[]) =>
    new Map(ids.map((id) => [id, resolvePresenceVisibility({
      isSelf: viewer?.userId === id,
      viewerRole: (viewer?.role ?? 'USER') as never,
      relationLevel,
      targetShowOnlineStatus: true,
      targetShowLastSeen: true,
      targetIsDeactivated: false,
      isBlockedEitherWay: false,
    })])));

const account = (id: string, name: string) => ({
  id, username: name, displayName: name, firstName: name, lastName: 'Test', avatar: null, banner: null, isOnline: true, lastActiveAt: SEEN,
});
const ACCOUNTS: Row = { [ADA]: account(ADA, 'ada'), [BOB]: account(BOB, 'bob') };

const seat = (userId: string, role: string) => ({
  id: `507f1f77bcf86cd7994391${userId.slice(-2)}`, userId, role, type: 'user', displayName: ACCOUNTS[userId].username,
  isActive: true, isOnline: true, lastActiveAt: JOINED, joinedAt: JOINED,
});

/** Les membres tels que la base les rend : du compte, les seules colonnes demandées. */
const asked = (conversation: Row, args: Row): Row => {
  const columns = args.include?.participants?.include?.user?.select ?? {};
  return {
    ...conversation,
    participants: conversation.participants.map((row: Row) => ({
      ...row,
      user: Object.fromEntries(Object.entries(ACCOUNTS[row.userId]).filter(([column]) => columns[column])),
    })),
  };
};

async function peerServedWhen(door: Door, role = 'USER') {
  const written: Row[] = door === 'rouvrir'
    ? [{ id: EXISTING, type: 'direct', title: null, isActive: true, createdAt: JOINED, firstMessageSentAt: JOINED, participants: [seat(ADA, 'creator'), seat(BOB, 'member')] }]
    : [];
  const prisma = {
    conversation: {
      findFirst: async (args: Row) => {
        const found = args.where.identifier === undefined ? written.find((row) => args.where.type === 'direct' || row.id === args.where.id) : undefined;
        return found ? asked(found, args) : null;
      },
      findMany: async () => written.map(({ id }) => ({ id })),
      create: async (args: Row) => {
        const row = { ...args.data, isActive: true, createdAt: JOINED, participants: [seat(ADA, 'creator'), seat(BOB, 'member')] };
        written.push(row);
        return asked(row, args);
      },
      updateMany: async () => ({ count: 0 }),
    },
    participant: { findFirst: async () => null, findMany: door === 'rouvrir' ? sharedParticipations(EXISTING) : async () => [], groupBy: async () => [] },
    user: { findFirst: async () => null, findMany: async () => Object.values(ACCOUNTS) },
  };
  const app = Fastify({ logger: false });
  registerClientMutationIdHook(app);
  app.decorate('mutationLogService', inMemoryMutationLog().service as never);
  registerCreateConversationRoute(app, prisma as never, async (request: FastifyRequest) => {
    (request as any).authContext = { type: 'user', isAuthenticated: true, isAnonymous: false, userId: ADA, registeredUser: { id: ADA, role } };
  });
  const open = () => app.inject({
    method: 'POST', url: '/conversations', headers: { 'x-client-mutation-id': 'cmid_550e8400-e29b-41d4-a716-446655440215' },
    payload: { type: 'direct', participantIds: [BOB] },
  });
  const first = await open();
  const answer = door === 'rejouer' ? await open() : first;
  await app.close();
  expect(answer.statusCode).toBe(door === 'rouvrir' ? 200 : 201);
  const peer = answer.json().data.participants.find((row: Row) => row.userId === BOB);
  return { body: answer.body, peer: { isOnline: peer.isOnline, lastActiveAt: peer.lastActiveAt } };
}

beforeEach(() => { mockResolveForTargets.mockReset(); });

describe.each<[Door]>([['naître'], ['rouvrir'], ['rejouer']])('POST /conversations — %s', (door) => {
  it.each<[string, RelationLevel, string, { isOnline: boolean; lastActiveAt: string | null }]>([
    ['sans amitié : rien', 'PUBLIC', 'USER', { isOnline: false, lastActiveAt: null }],
    ['un modérateur sans amitié : rien', 'PUBLIC', 'MODERATOR', { isOnline: false, lastActiveAt: null }],
    ['Ami : en ligne, sans heure', 'FRIEND', 'USER', { isOnline: true, lastActiveAt: null }],
    ['Proche : le détail', 'CLOSE', 'USER', { isOnline: true, lastActiveAt: SEEN.toISOString() }],
    ['ADMIN : le détail', 'PUBLIC', 'ADMIN', { isOnline: true, lastActiveAt: SEEN.toISOString() }],
  ])('%s', async (_who, level, role, presence) => {
    linkedAs(level);
    const { body, peer } = await peerServedWhen(door, role);
    expect(peer).toEqual(presence);
    // L'heure de l'autre ne sort sous aucune autre clé ; la sienne, le lecteur la voit une fois.
    expect(body.split(SEEN.toISOString()).length - 1).toBe(presence.lastActiveAt === null ? 1 : 2);
  });

  it('une loi illisible tait la présence, et la conversation se sert quand même', async () => {
    mockResolveForTargets.mockRejectedValue(new Error('base injoignable'));
    expect((await peerServedWhen(door)).peer).toEqual({ isOnline: false, lastActiveAt: null });
  });
});
