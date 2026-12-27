import { describe, it, expect, jest } from '@jest/globals';

jest.mock('../../utils/logger-enhanced', () => {
  const actual = jest.requireActual('../../utils/logger-enhanced') as {
    enhancedLogger: Record<string, unknown>;
  };
  const child: Record<string, unknown> = {};
  Object.assign(child, {
    trace: jest.fn(),
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    fatal: jest.fn(),
    child: () => child,
  });
  return {
    ...actual,
    enhancedLogger: { ...actual.enhancedLogger, child: () => child },
  };
});

const revokeShareLinkGuests = jest.fn<(...args: unknown[]) => Promise<string[]>>();
jest.mock('../../socketio/revokeShareLinkGuests', () => ({
  revokeShareLinkGuests: (...args: unknown[]) => revokeShareLinkGuests(...args),
}));

import { enhancedLogger } from '../../utils/logger-enhanced';
import { matchesMongoWhere, type MongoDocument } from '../../__tests__/helpers/mongo-where';
import { ExpiredShareLinksCleanupService } from '../ExpiredShareLinksCleanupService';

const sharedLog = enhancedLogger.child({ module: 'test-probe' }) as unknown as {
  warn: jest.Mock;
  info: jest.Mock;
};

/**
 * Un lien de partage qui EXPIRE ne retirait rien à ses invités : seule
 * `POST /anonymous/session/refresh` relisait `expiresAt`, donc l'accès
 * dépendait de si le client de l'invité appelait ce rafraîchissement. Ces
 * tests décrivent le balayage qui manquait — voir #4195 et l'en-tête du
 * service pour la raison de chaque choix.
 */

const NOW = new Date('2026-09-12T12:00:00.000Z');

const EXPIRED_AT = new Date('2026-09-12T11:00:00.000Z');

type LinkRow = { id: string; isActive: boolean; expiresAt: Date | null };

function linkRow(overrides: Partial<LinkRow> = {}): LinkRow {
  return { id: 'link-1', isActive: true, expiresAt: EXPIRED_AT, ...overrides };
}

function buildPrisma(rows: LinkRow[]) {
  const matching = (where: MongoDocument) => rows.filter((row) => matchesMongoWhere(row, where));
  const conversationShareLink = {
    findMany: jest.fn<(args: unknown) => Promise<Array<{ id: string }>>>().mockImplementation(async () => rows.map(({ id }) => ({ id }))),
    count: jest.fn<(args: { where: MongoDocument }) => Promise<number>>().mockImplementation(async ({ where }) => matching(where).length),
    updateMany: jest.fn<(args: { where: MongoDocument; data: Partial<LinkRow> }) => Promise<{ count: number }>>()
      .mockImplementation(async ({ where, data }) => {
        const touched = matching(where);
        touched.forEach((row) => Object.assign(row, data));
        return { count: touched.length };
      }),
  };
  return {
    conversationShareLink,
  } as unknown as import('@meeshy/shared/prisma/client').PrismaClient;
}

const buildService = (rows: LinkRow[], options: { batchSize?: number } = {}) => {
  const prisma = buildPrisma(rows);
  const io = { marker: 'io' };
  const manager = { marker: 'manager' };
  const service = new ExpiredShareLinksCleanupService(prisma, {
    now: () => NOW,
    batchSize: options.batchSize,
    resolveIO: () => io as never,
    resolveManager: () => manager as never,
  });
  return { service, prisma, io, manager };
};

/**
 * Le nombre de passes sur les liens ÉCHUS — chaque passe lit aussi les
 * révocations différées en attente (#10470), une seconde lecture que ce
 * compte ignore.
 */
const expiredSweeps = (prisma: unknown) => () =>
  ((prisma as { conversationShareLink: { findMany: jest.Mock } }).conversationShareLink.findMany.mock.calls as Array<[{ where: Record<string, unknown> }]>)
    .filter(([args]) => 'expiresAt' in args.where).length;

const findManyArgs = (prisma: unknown) =>
  ((prisma as { conversationShareLink: { findMany: jest.Mock } })
    .conversationShareLink.findMany.mock.calls[0][0]) as {
    where: Record<string, unknown>;
    orderBy?: unknown;
    take?: number;
  };

const closeMock = (prisma: unknown) =>
  (prisma as { conversationShareLink: { updateMany: jest.Mock<(args: { where: MongoDocument }) => Promise<{ count: number }>> } })
    .conversationShareLink.updateMany;

describe('ExpiredShareLinksCleanupService', () => {
  beforeEach(() => {
    revokeShareLinkGuests.mockReset();
    revokeShareLinkGuests.mockResolvedValue([]);
    sharedLog.warn.mockClear();
  });

  it('ne balaye que les liens actifs dont l’échéance est passée', async () => {
    const { service, prisma } = buildService([linkRow()]);

    await service.cleanup();

    expect(findManyArgs(prisma).where).toEqual({
      isActive: true,
      expiresAt: { not: null, lt: NOW },
    });
  });

  it('borne la fournée et draine les plus anciennes échéances d’abord', async () => {
    const { service, prisma } = buildService([linkRow()], { batchSize: 50 });

    await service.cleanup();

    const args = findManyArgs(prisma);
    expect(args.take).toBe(50);
    expect(args.orderBy).toEqual({ expiresAt: 'asc' });
  });

  it('révoque les invités du lien par l’unité partagée, jamais par une copie locale', async () => {
    const { service, prisma, io, manager } = buildService([linkRow({ id: 'link-1' })]);
    revokeShareLinkGuests.mockResolvedValue(['guest-1', 'guest-2']);

    const result = await service.cleanup();

    expect(revokeShareLinkGuests).toHaveBeenCalledWith({
      prisma,
      io,
      manager,
      shareLinkId: 'link-1',
      revokedAt: NOW,
    });
    expect(result).toEqual({ revokedLinks: 1, revokedGuests: 2 });
  });

  it('pose `isActive: false` — sinon le lien reste candidat à chaque passe, pour toujours', async () => {
    const link = linkRow({ id: 'link-1' });
    const { service } = buildService([link]);

    await service.cleanup();

    expect(link.isActive).toBe(false);
  });

  it('un lien prolongé pendant la passe reste ouvert, et ses invités restent', async () => {
    const first = linkRow({ id: 'link-a' });
    const extended = linkRow({ id: 'link-b' });
    const { service } = buildService([first, extended]);
    const inThirtyDays = new Date(NOW.getTime() + 30 * 24 * 60 * 60 * 1000);
    revokeShareLinkGuests.mockImplementationOnce(async () => {
      extended.expiresAt = inThirtyDays;
      return [];
    });

    const result = await service.cleanup();

    expect(extended).toEqual({ id: 'link-b', isActive: true, expiresAt: inThirtyDays });
    expect(revokeShareLinkGuests).toHaveBeenCalledTimes(1);
    expect(first.isActive).toBe(false);
    expect(result).toEqual({ revokedLinks: 1, revokedGuests: 0 });
  });

  it('un lien prolongé pendant la révocation de ses propres invités n’est pas fermé', async () => {
    const link = linkRow({ id: 'link-1' });
    const { service } = buildService([link]);
    revokeShareLinkGuests.mockImplementationOnce(async () => {
      link.expiresAt = null;
      return ['guest-1'];
    });

    const result = await service.cleanup();

    expect(link.isActive).toBe(true);
    expect(result).toEqual({ revokedLinks: 0, revokedGuests: 1 });
  });

  it('pose `isActive: false` APRÈS la révocation, jamais avant', async () => {
    const { service, prisma } = buildService([linkRow({ id: 'link-1' })]);

    await service.cleanup();

    const revokeOrder = revokeShareLinkGuests.mock.invocationCallOrder[0];
    const updateOrder = closeMock(prisma).mock.invocationCallOrder[0];
    expect(revokeOrder).toBeLessThan(updateOrder);
  });

  it('un lien dont la révocation échoue reste `isActive: true` — repris à la passe suivante', async () => {
    const failed = linkRow({ id: 'link-echoue' });
    const closed = linkRow({ id: 'link-ok' });
    const { service } = buildService([failed, closed]);
    revokeShareLinkGuests
      .mockRejectedValueOnce(new Error('mongo down'))
      .mockResolvedValueOnce([]);

    const result = await service.cleanup();

    expect(failed.isActive).toBe(true);
    expect(closed.isActive).toBe(false);
    expect(result).toEqual({ revokedLinks: 1, revokedGuests: 0 });
    expect(sharedLog.warn).toHaveBeenCalledWith(
      'expired share link revocation failed',
      expect.objectContaining({ shareLinkId: 'link-echoue' }),
    );
  });

  it('un lien dont la mise à jour échoue ne fait pas échouer la passe', async () => {
    const { service, prisma } = buildService([
      linkRow({ id: 'link-1' }),
      linkRow({ id: 'link-2' }),
    ]);
    closeMock(prisma).mockRejectedValueOnce(new Error('write conflict'));

    const result = await service.cleanup();

    expect(result).toEqual({ revokedLinks: 1, revokedGuests: 0 });
    expect(revokeShareLinkGuests).toHaveBeenCalledTimes(2);
  });

  it('aucun lien expiré ⇒ ni requête de révocation, ni écriture', async () => {
    const { service } = buildService([]);

    const result = await service.cleanup();

    expect(revokeShareLinkGuests).not.toHaveBeenCalled();
    expect(result).toEqual({ revokedLinks: 0, revokedGuests: 0 });
  });

  it('une requête en échec rend une passe vide au lieu de propager', async () => {
    const { service, prisma } = buildService([linkRow()]);
    (prisma as unknown as { conversationShareLink: { findMany: jest.Mock } })
      .conversationShareLink.findMany.mockRejectedValueOnce(new Error('mongo down'));

    await expect(service.cleanup()).resolves.toEqual({ revokedLinks: 0, revokedGuests: 0 });
    expect(revokeShareLinkGuests).not.toHaveBeenCalled();
  });

  it('`start` balaye immédiatement puis à intervalle, `stop` désarme', async () => {
    jest.useFakeTimers();
    try {
      const { service, prisma } = buildService([linkRow()]);
      const sweeps = expiredSweeps(prisma);

      service.start(60_000);
      await jest.advanceTimersByTimeAsync(0);
      expect(sweeps()).toBe(1);

      await jest.advanceTimersByTimeAsync(60_000);
      expect(sweeps()).toBe(2);

      service.stop();
      await jest.advanceTimersByTimeAsync(180_000);
      expect(sweeps()).toBe(2);
    } finally {
      jest.useRealTimers();
    }
  });

  it('la période par défaut se compte en heures, pas en secondes', async () => {
    jest.useFakeTimers();
    try {
      const { service, prisma } = buildService([linkRow()]);
      const sweeps = expiredSweeps(prisma);

      service.start();
      await jest.advanceTimersByTimeAsync(0);
      expect(sweeps()).toBe(1);

      await jest.advanceTimersByTimeAsync(60 * 60 * 1000 - 1);
      expect(sweeps()).toBe(1);

      await jest.advanceTimersByTimeAsync(1);
      expect(sweeps()).toBe(2);

      service.stop();
    } finally {
      jest.useRealTimers();
    }
  });

});
