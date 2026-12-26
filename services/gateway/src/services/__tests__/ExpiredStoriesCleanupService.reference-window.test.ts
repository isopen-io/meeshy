/**
 * #20576 — la fenêtre de référence (24 h après la première vue consommée)
 * se réévalue au balayage horaire : un post expiré dont la mention a été
 * consommée il y a plus de 24 h éjecte ses lecteurs de `post:<id>`. Une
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

function buildWorld(now: Date, mention: { expiredViewAt: Date | null }, postExpiresAt: Date) {
  const reader = makeSocket(READER);
  const author = makeSocket(AUTHOR);
  const sockets = [reader, author];
  const io = {
    in: (room: string) => ({
      fetchSockets: async () => sockets.filter((socket) => socket.rooms.has(room)),
    }),
  };
  const aclPrisma = {
    post: {
      findFirst: async () => ({
        id: POST, authorId: AUTHOR, visibility: 'FRIENDS', visibilityUserIds: [],
        expiresAt: postExpiresAt, communityId: null, type: 'STORY',
        isQuote: false, repostOfId: null, originalRepostOfId: null, commentsDisabled: false,
      }),
      findMany: async () => [],
    },
    postMention: {
      findUnique: async () => ({ expiredViewAt: mention.expiredViewAt }),
    },
    user: {
      ...noBlockUserDelegate(),
      findMany: async ({ where }: { where?: { id?: { in?: string[] } } } = {}) =>
        (where?.id?.in ?? []).map((id) => ({ id })),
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
    postMention: {
      findMany: jest.fn(async ({ where }: { where?: Record<string, unknown> } = {}) => {
        const viewCutoff = (where?.expiredViewAt as { lte?: Date } | undefined)?.lte;
        const postCutoff = ((where?.post as { expiresAt?: { lte?: Date } } | undefined)?.expiresAt?.lte);
        if (!viewCutoff || !postCutoff) return [];
        if (!(mention.expiredViewAt && mention.expiredViewAt.getTime() <= viewCutoff.getTime())) return [];
        if (!(postExpiresAt.getTime() <= postCutoff.getTime())) return [];
        return [{ postId: POST, expiredViewAt: mention.expiredViewAt, post: { expiresAt: postExpiresAt } }];
      }),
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
  void now;
  return { cleanupPrisma, aclPrisma, io, reader, author };
}

afterEach(() => {
  setPostRoomAccessProvider(undefined);
});

describe('ExpiredStoriesCleanupService — échéance de la fenêtre de référence', () => {
  it('fenêtre écoulée (vue consommée il y a plus de 24 h, post expiré) : le lecteur sort, l’auteur reste', async () => {
    const now = new Date();
    const world = buildWorld(now, { expiredViewAt: new Date(now.getTime() - 25 * HOUR) }, new Date(now.getTime() - HOUR));
    setPostRoomAccessProvider(() => ({ io: world.io as never, prisma: world.aclPrisma as never }));

    await new ExpiredStoriesCleanupService(world.cleanupPrisma as never).cleanup();

    expect(world.reader.leave).toHaveBeenCalledWith(ROOMS.post(POST));
    expect(world.author.leave).not.toHaveBeenCalledWith(ROOMS.post(POST));
  });

  it('vue consommée il y a moins de 24 h : personne ne sort', async () => {
    const now = new Date();
    const world = buildWorld(now, { expiredViewAt: new Date(now.getTime() - HOUR) }, new Date(now.getTime() - HOUR));
    setPostRoomAccessProvider(() => ({ io: world.io as never, prisma: world.aclPrisma as never }));

    await new ExpiredStoriesCleanupService(world.cleanupPrisma as never).cleanup();

    expect(world.reader.leave).not.toHaveBeenCalled();
    expect(world.author.leave).not.toHaveBeenCalled();
  });

  it('expiredViewAt absent : le droit est encore ouvert, personne ne sort', async () => {
    const now = new Date();
    const world = buildWorld(now, { expiredViewAt: null }, new Date(now.getTime() - HOUR));
    setPostRoomAccessProvider(() => ({ io: world.io as never, prisma: world.aclPrisma as never }));

    await new ExpiredStoriesCleanupService(world.cleanupPrisma as never).cleanup();

    expect(world.reader.leave).not.toHaveBeenCalled();
    expect(world.author.leave).not.toHaveBeenCalled();
  });

  it('post pas encore expiré : personne ne sort', async () => {
    const now = new Date();
    const world = buildWorld(now, { expiredViewAt: new Date(now.getTime() - 25 * HOUR) }, new Date(now.getTime() + HOUR));
    setPostRoomAccessProvider(() => ({ io: world.io as never, prisma: world.aclPrisma as never }));

    await new ExpiredStoriesCleanupService(world.cleanupPrisma as never).cleanup();

    expect(world.reader.leave).not.toHaveBeenCalled();
    expect(world.author.leave).not.toHaveBeenCalled();
  });

  it('fournisseur d’accès absent : no-op, le balayage ne lève pas', async () => {
    const now = new Date();
    const world = buildWorld(now, { expiredViewAt: new Date(now.getTime() - 25 * HOUR) }, new Date(now.getTime() - HOUR));
    setPostRoomAccessProvider(undefined);

    await expect(new ExpiredStoriesCleanupService(world.cleanupPrisma as never).cleanup()).resolves.toBeDefined();

    expect(world.reader.leave).not.toHaveBeenCalled();
  });
});
