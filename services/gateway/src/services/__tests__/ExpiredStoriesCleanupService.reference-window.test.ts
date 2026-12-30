/**
 * #20576 — la fenêtre de référence (24 h après la première vue consommée)
 * se réévalue au balayage horaire, sur les salles OCCUPÉES du nœud : un post
 * expiré dont la mention a été consommée il y a plus de 24 h éjecte ses
 * lecteurs de `post:<id>`. Une
 * mention jamais consommée (`expiredViewAt` absent) ou encore dans sa
 * fenêtre ne touche personne ; sans fournisseur d'accès, le balayage est
 * un no-op.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, afterEach } from '@jest/globals';
import { ROOMS } from '@meeshy/shared/types/socketio-events';
import { ExpiredStoriesCleanupService } from '../ExpiredStoriesCleanupService';
import { setPostRoomAccessProvider } from '../../socketio/postRoomAccess';
import { noBlockUserDelegate } from '../../__tests__/helpers/separation-double';

const AUTHOR = '507f1f77bcf86cd799439011';
const READER = '507f1f77bcf86cd799439012';
const POST = '507f1f77bcf86cd799439021';
const HOUR = 3600_000;

type Socket = { readonly rooms: Set<string>; readonly leave: jest.Mock };

function makeSocket(userId: string): Socket {
  const rooms = new Set([ROOMS.user(userId), ROOMS.post(POST)]);
  const leave = jest.fn((room: string) => { rooms.delete(room); });
  return { rooms, leave };
}

function buildWorld(mention: { expiredViewAt: Date | null } | null, postExpiresAt: Date, visibility = 'FRIENDS', album: { ownerId: string; storyIds: string[] } | null = null) {
  const reader = makeSocket(READER);
  const author = makeSocket(AUTHOR);
  const sockets = [reader, author];
  const io = {
    in: (room: string) => ({
      fetchSockets: async () => sockets.filter((socket) => socket.rooms.has(room)),
    }),
    sockets: { adapter: { rooms: new Map(sockets.flatMap((socket) => [...socket.rooms]).map((room) => [room, new Set(['s'])])) } },
  };
  const aclPrisma = {
    post: {
      findFirst: async () => ({
        id: POST, authorId: AUTHOR, visibility, visibilityUserIds: visibility === 'ONLY' ? [READER] : [],
        expiresAt: postExpiresAt, communityId: null, type: 'STORY',
        isQuote: false, repostOfId: null, originalRepostOfId: null, commentsDisabled: false,
      }),
      findMany: async ({ where }: { where: { id: { in: string[] }; expiresAt?: { lte: Date }; OR?: unknown } }) =>
        where.expiresAt && where.id.in.includes(POST) && postExpiresAt.getTime() <= where.expiresAt.lte.getTime() ? [{ id: POST }] : [],
    },
    postMention: {
      findUnique: async () => (mention ? { expiredViewAt: mention.expiredViewAt } : null),
    },
    user: {
      ...noBlockUserDelegate(),
      findMany: async ({ where }: { where?: { id?: { in?: string[] } } } = {}) =>
        (where?.id?.in ?? []).map((id) => ({ id })),
    },
    storyHighlight: {
      findFirst: async ({ where }: { where: { ownerId: string; storyIds: { has: string } } }) =>
        album !== null && album.ownerId === where.ownerId && album.storyIds.includes(where.storyIds.has) ? { id: 'album' } : null,
    },
    userRelation: { findUnique: async () => null },
    friendRequest: { findFirst: async () => null },
    participant: { findMany: async () => [], findFirst: async () => null },
    communityMember: { findMany: async () => [], findFirst: async () => null },
    community: { findFirst: async () => null },
  };
  const cleanupPrisma = {
    post: {
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      findMany: jest.fn().mockResolvedValue([]),
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    postComment: {
      findMany: jest.fn().mockResolvedValue([]),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    postMedia: {
      findMany: jest.fn().mockResolvedValue([]),
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    trackingLink: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
    engagementPostPoints: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
    soundUsage: {
      findMany: jest.fn().mockResolvedValue([]),
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      count: jest.fn().mockResolvedValue(0),
    },
    sound: { update: jest.fn().mockResolvedValue({}) },
    $runCommandRaw: jest.fn().mockResolvedValue({ cursor: { firstBatch: [] } }),
    notification: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
  };
  return { cleanupPrisma, aclPrisma, io, reader, author };
}

const settle = async () => { for (let i = 0; i < 10; i += 1) await new Promise((resolve) => setImmediate(resolve)); };

afterEach(() => {
  setPostRoomAccessProvider(undefined);
});

describe('ExpiredStoriesCleanupService — échéance de la fenêtre de référence', () => {
  it('fenêtre écoulée (vue consommée il y a plus de 24 h, post expiré) : le lecteur sort, l’auteur reste', async () => {
    const now = new Date();
    const world = buildWorld({ expiredViewAt: new Date(now.getTime() - 25 * HOUR) }, new Date(now.getTime() - HOUR));
    setPostRoomAccessProvider(() => ({ io: world.io as never, prisma: world.aclPrisma as never }));

    await new ExpiredStoriesCleanupService(world.cleanupPrisma as never).cleanup();
    await settle();

    expect(world.reader.leave).toHaveBeenCalledWith(ROOMS.post(POST));
    expect(world.author.leave).not.toHaveBeenCalledWith(ROOMS.post(POST));
  });

  it('vue consommée il y a moins de 24 h : personne ne sort', async () => {
    const now = new Date();
    const world = buildWorld({ expiredViewAt: new Date(now.getTime() - HOUR) }, new Date(now.getTime() - HOUR));
    setPostRoomAccessProvider(() => ({ io: world.io as never, prisma: world.aclPrisma as never }));

    await new ExpiredStoriesCleanupService(world.cleanupPrisma as never).cleanup();
    await settle();

    expect(world.reader.leave).not.toHaveBeenCalled();
    expect(world.author.leave).not.toHaveBeenCalled();
  });

  it('expiredViewAt absent : le droit est encore ouvert, personne ne sort', async () => {
    const now = new Date();
    const world = buildWorld({ expiredViewAt: null }, new Date(now.getTime() - HOUR));
    setPostRoomAccessProvider(() => ({ io: world.io as never, prisma: world.aclPrisma as never }));

    await new ExpiredStoriesCleanupService(world.cleanupPrisma as never).cleanup();
    await settle();

    expect(world.reader.leave).not.toHaveBeenCalled();
    expect(world.author.leave).not.toHaveBeenCalled();
  });

  it('lecteur jamais nommé d’une story expirée : il sort, l’auteur reste', async () => {
    const world = buildWorld(null, new Date(Date.now() - HOUR));
    setPostRoomAccessProvider(() => ({ io: world.io as never, prisma: world.aclPrisma as never }));

    await new ExpiredStoriesCleanupService(world.cleanupPrisma as never).cleanup();
    await settle();

    expect(world.reader.leave).toHaveBeenCalledWith(ROOMS.post(POST));
    expect(world.author.leave).not.toHaveBeenCalled();
  });

  // L'audience ne survit pas à l'échéance : sans elle, qui a DROIT à la story vivante y restait pour toujours.
  it.each(['PUBLIC', 'ONLY'])('story %s expirée, lecteur DANS l’audience mais jamais nommé : il sort, l’auteur reste', async (visibility) => {
    const world = buildWorld(null, new Date(Date.now() - HOUR), visibility);
    setPostRoomAccessProvider(() => ({ io: world.io as never, prisma: world.aclPrisma as never }));

    await new ExpiredStoriesCleanupService(world.cleanupPrisma as never).cleanup();
    await settle();

    expect(world.reader.leave).toHaveBeenCalledWith(ROOMS.post(POST));
    expect(world.author.leave).not.toHaveBeenCalled();
  });

  // Mise à la une, la story se lit et se commente encore : sa salle suit, sous la même audience.
  it.each([
    ['PUBLIC, à la une de son auteur', 'PUBLIC', { ownerId: AUTHOR, storyIds: [POST] }, false],
    ['FRIENDS, à la une, lecteur hors audience', 'FRIENDS', { ownerId: AUTHOR, storyIds: [POST] }, true],
    ['PUBLIC, rangée dans l’album d’un autre', 'PUBLIC', { ownerId: READER, storyIds: [POST] }, true],
    ['PUBLIC, retirée de l’album', 'PUBLIC', { ownerId: AUTHOR, storyIds: [] }, true],
  ])('story expirée %s', async (_cas, visibility, album, leaves) => {
    const world = buildWorld(null, new Date(Date.now() - HOUR), visibility, album);
    setPostRoomAccessProvider(() => ({ io: world.io as never, prisma: world.aclPrisma as never }));

    await new ExpiredStoriesCleanupService(world.cleanupPrisma as never).cleanup();
    await settle();

    expect(world.reader.leave.mock.calls.length > 0).toBe(leaves);
    expect(world.author.leave).not.toHaveBeenCalled();
  });

  it('story PUBLIC expirée, lecteur nommé dans sa fenêtre : il reste', async () => {
    const world = buildWorld({ expiredViewAt: null }, new Date(Date.now() - HOUR), 'PUBLIC');
    setPostRoomAccessProvider(() => ({ io: world.io as never, prisma: world.aclPrisma as never }));

    await new ExpiredStoriesCleanupService(world.cleanupPrisma as never).cleanup();
    await settle();

    expect(world.reader.leave).not.toHaveBeenCalled();
  });

  it('post pas encore expiré : personne ne sort', async () => {
    const now = new Date();
    const world = buildWorld({ expiredViewAt: new Date(now.getTime() - 25 * HOUR) }, new Date(now.getTime() + HOUR));
    setPostRoomAccessProvider(() => ({ io: world.io as never, prisma: world.aclPrisma as never }));

    await new ExpiredStoriesCleanupService(world.cleanupPrisma as never).cleanup();
    await settle();

    expect(world.reader.leave).not.toHaveBeenCalled();
    expect(world.author.leave).not.toHaveBeenCalled();
  });

  it('fournisseur d’accès absent : no-op, le balayage ne lève pas', async () => {
    const now = new Date();
    const world = buildWorld({ expiredViewAt: new Date(now.getTime() - 25 * HOUR) }, new Date(now.getTime() - HOUR));
    setPostRoomAccessProvider(undefined);

    await expect(new ExpiredStoriesCleanupService(world.cleanupPrisma as never).cleanup()).resolves.toBeDefined();

    expect(world.reader.leave).not.toHaveBeenCalled();
  });
});
