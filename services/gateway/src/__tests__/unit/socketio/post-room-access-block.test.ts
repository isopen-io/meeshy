/**
 * #7416 — le blocage rejuge les salles de publication des deux personnes : le
 * lecteur d'une publication réservée aux Proches de l'auteur en sort quand
 * l'auteur le bloque.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import Fastify from 'fastify';
import { ROOMS } from '@meeshy/shared/types/socketio-events';
import { pairInteractionStore } from '../../helpers/pair-interaction-store';
import { ritualSharesStore } from '../../helpers/ritual-shares-store';

jest.mock('../../../utils/rate-limiter.js', () => ({
  createCustomRateLimiter: () => ({ middleware: () => async () => undefined }),
}));
jest.mock('../../../services/CacheStore', () => ({
  getCacheStore: () => ({ del: jest.fn(async () => undefined) }),
}));
jest.mock('../../../utils/withMutationLog', () => ({
  ...(jest.requireActual('../../../utils/withMutationLog') as object),
  withMutationLog: jest.fn(async (args: { op: () => Promise<unknown> }) => args.op()),
}));

import { directoryBlocksRoutes } from '../../../routes/directory/blocks';
import { resolveConsumptionTarget, type PostAclPrisma } from '../../../services/posts/postVisibility';

const AUTHOR = '5f0000000000000000000001';
const READER = '5f0000000000000000000002';
const POST = '5f0000000000000000000031';
const ADULT = new Date('1990-01-01T00:00:00Z');

const settle = async () => {
  for (let i = 0; i < 10; i += 1) await new Promise((resolve) => setImmediate(resolve));
};

const closeFriendsPost = {
  id: POST, authorId: AUTHOR, visibility: 'CLOSE', visibilityUserIds: [], expiresAt: null, communityId: null,
  type: 'POST', isQuote: false, repostOfId: null, originalRepostOfId: null, commentsDisabled: false,
};

describe('PUT /directory/blocks/:userId — les salles de publication se rejugent', () => {
  it('le Proche bloqué sort de la salle d’une publication réservée aux Proches de l’auteur', async () => {
    const store = pairInteractionStore({
      users: [
        { id: AUTHOR, birthDate: ADULT, blockedUserIds: [], isActive: true },
        { id: READER, birthDate: ADULT, blockedUserIds: [], isActive: true },
      ] as never,
      relations: [{
        id: 'aa0000000000000000000099', userLowId: AUTHOR, userHighId: READER, grantedByLow: 'CLOSE', grantedByHigh: 'CLOSE',
        origin: 'request', levelSince: new Date('2026-08-01T00:00:00Z'), transitions: [],
      }] as never,
    });
    const prisma = {
      ...store.prisma,
      relationFeatureSetting: ritualSharesStore([]).relationFeatureSetting,
      post: { findFirst: jest.fn(async () => closeFriendsPost) },
    };
    expect(await resolveConsumptionTarget(prisma as unknown as PostAclPrisma, POST, READER)).not.toBeNull();

    const rooms = new Set([ROOMS.user(READER), ROOMS.post(POST)]);
    const leave = jest.fn((room: string) => { rooms.delete(room); });
    const socket = { rooms, leave };
    const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    app.decorate('prisma', prisma as never);
    app.decorate('socketIOHandler', {
      getManager: () => ({ getIO: () => ({ in: (room: string) => ({ fetchSockets: async () => (rooms.has(room) ? [socket] : []) }) }) }),
    } as never);
    app.decorate('authenticate', async (req: unknown) => {
      (req as { authContext: unknown }).authContext = {
        isAuthenticated: true, type: 'user', userId: AUTHOR, registeredUser: { id: AUTHOR, role: 'USER' },
      };
    });
    await app.register(directoryBlocksRoutes, { prefix: '/api/v1/directory' });
    await app.ready();

    const response = await app.inject({ method: 'PUT', url: `/api/v1/directory/blocks/${READER}` });
    await settle();
    await app.close();

    expect(response.statusCode).toBe(200);
    expect(leave).toHaveBeenCalledWith(ROOMS.post(POST));
  });
});
