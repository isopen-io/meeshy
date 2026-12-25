import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    child: () => ({
      info: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
      debug: jest.fn(),
    }),
  },
}));

// Les collaborateurs de la passe de destruction : le service les appelle AVANT
// toute suppression et laisse volontairement remonter leurs échecs (sans
// relation ni cascade côté Mongo, détruire après un échec laisserait des liens
// que plus aucun chemin n'atteindrait). Un double qui les ignore fait donc
// lever la passe entière — silencieusement, elle est en try/catch — et aucune
// des suppressions mesurées ici n'a lieu.
jest.mock('../../../services/posts/deactivatePostTrackingLinks', () => ({
  deactivatePostTrackingLinks: jest.fn<any>().mockResolvedValue(undefined),
}));

jest.mock('../../../services/posts/retractPostNotifications', () => ({
  retractPostNotifications: jest.fn<any>().mockResolvedValue({ retracted: 0 }),
}));

jest.mock('../../../services/notifications/notification-service-registry', () => ({
  getSharedNotificationService: () => undefined,
}));

jest.mock('../../../services/posts/SoundCaptureService', () => ({
  SoundCaptureService: jest.fn().mockImplementation(() => ({
    releasePosts: jest.fn<any>().mockResolvedValue(undefined),
  })),
}));

import { ExpiredStoriesCleanupService } from '../../../services/ExpiredStoriesCleanupService';
import { SWEPT_POST_TYPES } from '../../../services/posts/ephemeralPosts';
import { NOT_DELETED } from '../../../services/posts/softDelete';

function makePrisma(opts: { toHardDelete?: { id: string }[]; reposts?: { id: string }[] } = {}) {
  return {
    post: {
      updateMany: jest.fn<any>().mockResolvedValue({ count: 0 }),
      findMany: jest.fn<any>().mockImplementation(({ where }: { where?: { repostOfId?: unknown } }) => {
        if (where?.repostOfId) return Promise.resolve(opts.reposts ?? []);
        return Promise.resolve(opts.toHardDelete ?? []);
      }),
      deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }),
    },
    postComment: {
      findMany: jest.fn<any>().mockResolvedValue([]),
      updateMany: jest.fn<any>().mockResolvedValue({ count: 0 }),
      deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }),
    },
    // `PostMedia.post`/`.comment` sont en `onDelete: SetNull` : sans purge
    // explicite, chaque story détruite laissait ses lignes média orphelines
    // pour toujours.
    postMedia: {
      // Lue AVANT la purge : c'est par elle que la passe retrouve les fichiers
      // à effacer (`reclaimPostMediaBytes`).
      findMany: jest.fn<any>().mockResolvedValue([]),
      deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }),
    },
    // Ce que les posts détruits ont rapporté à leurs lecteurs (#9569) : le
    // retrait gouverne la passe — sans ce double elle rejette.
    engagementPostPoints: {
      deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }),
    },
  };
}

describe('ExpiredStoriesCleanupService', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  // ---------------------------------------------------------------------------
  // start
  // ---------------------------------------------------------------------------
  describe('start', () => {
    it('calls cleanup immediately on start', async () => {
      const prisma = makePrisma();
      const service = new ExpiredStoriesCleanupService(prisma as any);

      service.start();
      // Let the fire-and-forget cleanup promise resolve
      await Promise.resolve();
      await Promise.resolve();

      expect(prisma.post.updateMany).toHaveBeenCalled();
    });

    it('sets an interval after start', () => {
      const prisma = makePrisma();
      const service = new ExpiredStoriesCleanupService(prisma as any);

      service.start(1000);

      expect(jest.getTimerCount()).toBeGreaterThanOrEqual(1);

      service.stop();
    });
  });

  // ---------------------------------------------------------------------------
  // stop
  // ---------------------------------------------------------------------------
  describe('stop', () => {
    it('clears interval without throwing', () => {
      const prisma = makePrisma();
      const service = new ExpiredStoriesCleanupService(prisma as any);

      service.start(1000);
      expect(() => service.stop()).not.toThrow();
    });

    it('double-stop is safe (no throw)', () => {
      const prisma = makePrisma();
      const service = new ExpiredStoriesCleanupService(prisma as any);

      service.start(1000);
      service.stop();
      expect(() => service.stop()).not.toThrow();
    });
  });

  // ---------------------------------------------------------------------------
  // cleanup — soft-delete phase
  // ---------------------------------------------------------------------------
  describe('cleanup — soft-delete phase', () => {
    it('calls post.updateMany with correct where clause', async () => {
      const prisma = makePrisma();
      const service = new ExpiredStoriesCleanupService(prisma as any);

      await service.cleanup();

      // `NOT_DELETED` (`isSet: false`) et JAMAIS `deletedAt: null` : sur le
      // connecteur MongoDB, le filtre nul ne matche que les documents
      // présent-et-null, or `post.create` n'écrit jamais cette colonne. Cette
      // attente-là — le `null` — décrivait le défaut qui faisait que la passe
      // n'appariait AUCUN post. Et le balayage ne porte plus que les types
      // SWEPT (les STATUS) : les stories ne sont plus jamais détruites
      // (archive auteur, 2026-08-12).
      expect(prisma.post.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            type: { in: [...SWEPT_POST_TYPES] },
            expiresAt: { not: null, lt: expect.any(Date) },
            deletedAt: NOT_DELETED,
          }),
        }),
      );
    });

    it('returns { softDeleted: 0, hardDeleted: 0 } when no expired stories', async () => {
      const prisma = makePrisma();
      const service = new ExpiredStoriesCleanupService(prisma as any);

      const result = await service.cleanup();

      expect(result).toEqual({ softDeleted: 0, hardDeleted: 0 });
    });

    it('returns softDeleted count from updateMany result', async () => {
      const prisma = makePrisma();
      prisma.post.updateMany.mockResolvedValue({ count: 3 } as any);
      const service = new ExpiredStoriesCleanupService(prisma as any);

      const result = await service.cleanup();

      expect(result.softDeleted).toBe(3);
    });

    it('soft-delete phase error is caught silently', async () => {
      const prisma = makePrisma();
      prisma.post.updateMany.mockRejectedValue(new Error('DB error') as any);
      const service = new ExpiredStoriesCleanupService(prisma as any);

      await expect(service.cleanup()).resolves.toBeDefined();
    });
  });

  // ---------------------------------------------------------------------------
  // cleanup — hard-delete phase
  // ---------------------------------------------------------------------------
  describe('cleanup — hard-delete phase', () => {
    it('calls post.findMany for hard-delete candidates', async () => {
      const prisma = makePrisma();
      const service = new ExpiredStoriesCleanupService(prisma as any);

      await service.cleanup();

      expect(prisma.post.findMany).toHaveBeenCalled();
    });

    it('skips postComment.deleteMany when no hard-delete candidates found', async () => {
      const prisma = makePrisma({ toHardDelete: [] });
      const service = new ExpiredStoriesCleanupService(prisma as any);

      await service.cleanup();

      expect(prisma.postComment.deleteMany).not.toHaveBeenCalled();
    });

    it('deletes comments before posts when hard-delete candidates found', async () => {
      const prisma = makePrisma({ toHardDelete: [{ id: 'story-1' }] });
      const service = new ExpiredStoriesCleanupService(prisma as any);

      await service.cleanup();

      const postCommentDeleteOrder = prisma.postComment.deleteMany.mock.invocationCallOrder[0];
      const postDeleteOrder = prisma.post.deleteMany.mock.invocationCallOrder[0];
      expect(postCommentDeleteOrder).toBeLessThan(postDeleteOrder);
    });

    it('calls postComment.deleteMany for allPostIds when hard-deleting', async () => {
      const prisma = makePrisma({ toHardDelete: [{ id: 'story-1' }] });
      const service = new ExpiredStoriesCleanupService(prisma as any);

      await service.cleanup();

      expect(prisma.postComment.deleteMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            postId: expect.objectContaining({ in: expect.arrayContaining(['story-1']) }),
          }),
        }),
      );
    });

    it('calls final post.deleteMany with the story IDs', async () => {
      const prisma = makePrisma({ toHardDelete: [{ id: 'story-1' }] });
      prisma.post.deleteMany.mockResolvedValue({ count: 1 } as any);
      const service = new ExpiredStoriesCleanupService(prisma as any);

      const result = await service.cleanup();

      expect(prisma.post.deleteMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            id: { in: ['story-1'] },
          }),
        }),
      );
      expect(result.hardDeleted).toBe(1);
    });

    it('hard-delete phase error is caught silently', async () => {
      const prisma = makePrisma();
      prisma.post.findMany.mockRejectedValue(new Error('findMany DB error') as any);
      const service = new ExpiredStoriesCleanupService(prisma as any);

      await expect(service.cleanup()).resolves.toBeDefined();
    });
  });

  // ---------------------------------------------------------------------------
  // constructor options
  // ---------------------------------------------------------------------------
  describe('constructor options', () => {
    it('accepts softDeleteRetentionMs and hardDeleteAgeMs options without throwing', () => {
      const prisma = makePrisma();

      expect(
        () =>
          new ExpiredStoriesCleanupService(prisma as any, {
            softDeleteRetentionMs: 1000,
            hardDeleteAgeMs: 2000,
          }),
      ).not.toThrow();
    });
  });
});
