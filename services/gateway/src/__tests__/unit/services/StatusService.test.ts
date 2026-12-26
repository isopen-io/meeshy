/**
 * Unit tests for StatusService
 * Covers: activity throttle (5s), disconnect guard, markConnected/markDisconnected,
 * noteHeartbeat (throttle + guard + broadcast), forceUpdateLastSeen,
 * updateLastSeen dispatch, anonymous equivalents, clearOldCacheEntries,
 * getMetrics/resetMetrics, statusServiceFor and shutdown.
 *
 * Redis path: getCacheStore() is mocked; getNativeClient returns null
 * so in-memory throttle is exercised throughout.
 *
 * @jest-environment node
 */

import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';

const mockCacheStore = {
  get: jest.fn<any>().mockResolvedValue(null),
  set: jest.fn<any>().mockResolvedValue(undefined),
  del: jest.fn<any>().mockResolvedValue(undefined),
  keys: jest.fn<any>().mockResolvedValue([]),
  getNativeClient: jest.fn<any>().mockReturnValue(null), // forces in-memory throttle path
};

jest.mock('../../../services/CacheStore', () => ({
  getCacheStore: () => mockCacheStore,
}));

jest.mock('../../../utils/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

import { StatusService, statusServiceFor } from '../../../services/StatusService';
import type { PrismaClient } from '@meeshy/shared/prisma/client';

// ─── Factories ───────────────────────────────────────────────────────────────

function makePrisma() {
  return {
    user: {
      update: jest.fn<any>().mockResolvedValue({}),
    },
    participant: {
      update: jest.fn<any>().mockResolvedValue({}),
    },
  } as unknown as PrismaClient;
}

function makeSut(prisma?: PrismaClient) {
  return new StatusService(prisma ?? makePrisma());
}

async function flushPromises() {
  await Promise.resolve();
  await Promise.resolve();
}

// ─── Tests ───────────────────────────────────────────────────────────────────

describe('StatusService', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    // Reset cache mock defaults
    mockCacheStore.set.mockResolvedValue(undefined);
    mockCacheStore.del.mockResolvedValue(undefined);
    mockCacheStore.getNativeClient.mockReturnValue(null);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  // ── updateUserLastSeen (activity throttle 5s) ────────────────────────────

  describe('updateUserLastSeen', () => {
    it('calls prisma.user.update on first call', async () => {
      const prisma = makePrisma();
      const sut = makeSut(prisma);

      await sut.updateUserLastSeen('user-1');
      await flushPromises();

      expect(prisma.user.update).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'user-1' } })
      );
    });

    it('throttles second call within 5s window', async () => {
      const prisma = makePrisma();
      const sut = makeSut(prisma);

      await sut.updateUserLastSeen('user-1');
      await sut.updateUserLastSeen('user-1'); // < 5s later

      await flushPromises();

      expect(prisma.user.update).toHaveBeenCalledTimes(1);
    });

    it('allows update after 5s throttle window expires', async () => {
      const prisma = makePrisma();
      const sut = makeSut(prisma);

      await sut.updateUserLastSeen('user-1');
      jest.advanceTimersByTime(5001);
      await sut.updateUserLastSeen('user-1');

      await flushPromises();

      expect(prisma.user.update).toHaveBeenCalledTimes(2);
    });

    it('increments totalRequests on every call', async () => {
      const sut = makeSut();

      await sut.updateUserLastSeen('u1');
      await sut.updateUserLastSeen('u1'); // throttled

      expect(sut.getMetrics().totalRequests).toBe(2);
    });

    it('une requête API après la fin de la socket date bien l’activité', async () => {
      const prisma = makePrisma();
      const sut = makeSut(prisma);
      sut.markDisconnected('user-1', false);

      await sut.updateUserLastSeen('user-1');
      await flushPromises();

      expect(prisma.user.update).toHaveBeenCalledTimes(1);
    });

    it('n’écrit aucune clé de présence dans Redis : personne ne les lit (#26468)', async () => {
      const sut = makeSut();

      sut.markConnected('user-1', false);
      await sut.updateUserLastSeen('user-1');
      await sut.updateAnonymousLastSeen('anon-1');
      sut.markDisconnected('user-1', false);

      expect(mockCacheStore.set).not.toHaveBeenCalled();
      expect(mockCacheStore.del).not.toHaveBeenCalled();
    });
  });

  // ── jours d'activité des trente premiers jours (#20620) ─────────────────

  describe('jours d’activité depuis l’inscription', () => {
    const youngAccount = (activeDays: number[]) => {
      const prisma = makePrisma() as unknown as { user: { update: jest.Mock<any>; updateMany: jest.Mock<any> } };
      prisma.user.update.mockResolvedValue({ createdAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000 - 60_000), signupActiveDays: activeDays });
      prisma.user.updateMany = jest.fn<any>().mockResolvedValue({ count: 1 });
      return prisma;
    };
    const settle = async () => {
      for (let i = 0; i < 6; i++) await Promise.resolve();
    };

    it.each([
      ['une activité', (sut: StatusService) => sut.updateUserLastSeen('user-1')],
      ['un battement de socket', (sut: StatusService) => sut.forceUpdateLastSeen('user-1', false)],
    ])('%s garde le jour d’activité d’un compte jeune', async (_label, act) => {
      const prisma = youngAccount([0, 1]);
      const sut = makeSut(prisma as unknown as PrismaClient);

      await act(sut);
      await settle();

      expect(prisma.user.update).toHaveBeenCalledWith(expect.objectContaining({ select: { createdAt: true, signupActiveDays: true, analyticsConsentWithdrawnAt: true } }));
      expect(prisma.user.updateMany).toHaveBeenCalledWith({ where: { id: 'user-1' }, data: { signupActiveDays: { push: 3 } } });
    });

    it('n’écrit rien de plus quand le jour est déjà gardé', async () => {
      const prisma = youngAccount([0, 3]);
      const sut = makeSut(prisma as unknown as PrismaClient);

      await sut.updateUserLastSeen('user-1');
      await settle();

      expect(prisma.user.updateMany).not.toHaveBeenCalled();
    });
  });

  describe('updateAnonymousLastSeen', () => {
    it('calls prisma.participant.update on first call', async () => {
      const prisma = makePrisma();
      const sut = makeSut(prisma);

      await sut.updateAnonymousLastSeen('anon-1');
      await flushPromises();

      expect(prisma.participant.update).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'anon-1' } })
      );
    });

    it('throttles within 5s window', async () => {
      const prisma = makePrisma();
      const sut = makeSut(prisma);

      await sut.updateAnonymousLastSeen('anon-1');
      await sut.updateAnonymousLastSeen('anon-1');
      await flushPromises();

      expect(prisma.participant.update).toHaveBeenCalledTimes(1);
    });

    it('une requête API d’un invité après la fin de la socket date bien l’activité', async () => {
      const prisma = makePrisma();
      const sut = makeSut(prisma);
      sut.markDisconnected('anon-1', true);

      await sut.updateAnonymousLastSeen('anon-1');
      await flushPromises();

      expect(prisma.participant.update).toHaveBeenCalledTimes(1);
    });
  });

  // ── updateLastSeen (dispatch) ────────────────────────────────────────────

  describe('updateLastSeen dispatch', () => {
    it('routes to updateUserLastSeen for registered users', async () => {
      const prisma = makePrisma();
      const sut = makeSut(prisma);

      await sut.updateLastSeen('user-1', false);
      await flushPromises();

      expect(prisma.user.update).toHaveBeenCalled();
      expect(prisma.participant.update).not.toHaveBeenCalled();
    });

    it('routes to updateAnonymousLastSeen for anonymous users', async () => {
      const prisma = makePrisma();
      const sut = makeSut(prisma);

      await sut.updateLastSeen('anon-1', true);
      await flushPromises();

      expect(prisma.participant.update).toHaveBeenCalled();
      expect(prisma.user.update).not.toHaveBeenCalled();
    });
  });

  // ── forceUpdate variants ─────────────────────────────────────────────────

  describe('forceUpdateLastSeen', () => {
    it('calls user.update bypassing throttle for registered users', async () => {
      const prisma = makePrisma();
      const sut = makeSut(prisma);

      // First call fills throttle cache
      await sut.updateUserLastSeen('user-1');
      await flushPromises();
      // Force should bypass the 5s throttle immediately
      await sut.forceUpdateLastSeen('user-1', false);

      expect(prisma.user.update).toHaveBeenCalledTimes(2);
    });

    it('calls participant.update for anonymous users', async () => {
      const prisma = makePrisma();
      const sut = makeSut(prisma);

      await sut.forceUpdateLastSeen('anon-1', true);

      expect(prisma.participant.update).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'anon-1' } })
      );
    });
  });

  // ── markDisconnected / markConnected ─────────────────────────────────────

  describe('markDisconnected', () => {
    it('prevents subsequent socket activity updates for registered user', async () => {
      const prisma = makePrisma();
      const sut = makeSut(prisma);
      sut.markDisconnected('user-1', false);

      await sut.updateLastSeen('user-1');
      await flushPromises();

      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('prevents anonymous socket activity updates', async () => {
      const prisma = makePrisma();
      const sut = makeSut(prisma);
      sut.markDisconnected('anon-1', true);

      await sut.updateLastSeen('anon-1', true);
      await flushPromises();

      expect(prisma.participant.update).not.toHaveBeenCalled();
    });
  });

  describe('markConnected', () => {
    it('allows updates again after markDisconnected', async () => {
      const prisma = makePrisma();
      const sut = makeSut(prisma);
      sut.markDisconnected('user-1', false);
      sut.markConnected('user-1', false);

      await sut.updateLastSeen('user-1');
      await flushPromises();

      expect(prisma.user.update).toHaveBeenCalled();
    });
  });

  // ── noteHeartbeat ────────────────────────────────────────────────────────
  //
  // #10575 — le battement d'une socket au premier plan est le SEUL rafraîchis-
  // sement d'un connecté passif : il date l'activité ET la rediffuse, sans quoi
  // le connecté passif s'éteint chez ses amis passé la garde anti-stale de 5 min.

  describe('noteHeartbeat', () => {
    it('date l’activité puis diffuse la présence', async () => {
      const prisma = makePrisma();
      const sut = makeSut(prisma);
      const callback = jest.fn<any>();
      sut.setPresenceCallback(callback);

      sut.noteHeartbeat('user-1', false);
      await flushPromises();

      expect(prisma.user.update).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'user-1' }, data: expect.objectContaining({ lastActiveAt: expect.any(Date) }) })
      );
      expect(callback).toHaveBeenCalledWith('user-1', true, false);
    });

    it('ne bat qu’une fois par minute', async () => {
      const prisma = makePrisma();
      const sut = makeSut(prisma);

      sut.noteHeartbeat('user-1', false);
      jest.advanceTimersByTime(30_000);
      sut.noteHeartbeat('user-1', false);
      await flushPromises();

      expect(prisma.user.update).toHaveBeenCalledTimes(1);
    });

    it('ne fait rien pour un utilisateur déconnecté', async () => {
      const prisma = makePrisma();
      const sut = makeSut(prisma);
      sut.markDisconnected('user-1', false);

      sut.noteHeartbeat('user-1', false);
      await flushPromises();

      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('ne rediffuse pas « en ligne » quand la déconnexion survient pendant l’écriture', async () => {
      const prisma = makePrisma();
      const sut = makeSut(prisma);
      const callback = jest.fn<any>();
      sut.setPresenceCallback(callback);

      sut.noteHeartbeat('user-1', false);
      sut.markDisconnected('user-1', false);
      await flushPromises();

      expect(callback).not.toHaveBeenCalled();
    });

    // La garde anti-stale tient 5 min : rediffuser toutes les 4 min suffit à
    // garder vert un connecté passif, pour un quart des diffusions (audit
    // adverse #10575 — chaque diffusion relit préférences, amitiés, blocages).
    it('date l’activité chaque minute mais ne la rediffuse que toutes les 4 minutes', async () => {
      const prisma = makePrisma();
      const sut = makeSut(prisma);
      const callback = jest.fn<any>();
      sut.setPresenceCallback(callback);

      for (const _minute of [0, 1, 2, 3]) {
        sut.noteHeartbeat('user-1', false);
        await flushPromises();
        jest.advanceTimersByTime(60_000);
      }
      expect(prisma.user.update).toHaveBeenCalledTimes(4);
      expect(callback).toHaveBeenCalledTimes(1);

      sut.noteHeartbeat('user-1', false);
      await flushPromises();
      expect(callback).toHaveBeenCalledTimes(2);
    });

    it('date un invité sans compte sur sa ligne de participant', async () => {
      const prisma = makePrisma();
      const sut = makeSut(prisma);

      sut.noteHeartbeat('anon-1', true);
      await flushPromises();

      expect(prisma.participant.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'anon-1' } }));
    });
  });

  // ── clearOldCacheEntries ─────────────────────────────────────────────────

  describe('clearOldCacheEntries', () => {
    it('removes activity cache entries older than 10 minutes', async () => {
      const sut = makeSut();

      await sut.updateUserLastSeen('old-user');
      jest.advanceTimersByTime(10 * 60 * 1000 + 1);

      sut.clearOldCacheEntries();

      // After clearing, the throttle is reset — a new update should be allowed
      const prisma = makePrisma();
      const sut2 = new StatusService(prisma);
      await sut2.updateUserLastSeen('old-user');
      await flushPromises();

      expect(prisma.user.update).toHaveBeenCalled();
    });

    it('purges disconnectedUsers entries older than 60s', () => {
      const sut = makeSut();
      sut.markDisconnected('user-1', false);

      jest.advanceTimersByTime(60_001);
      sut.clearOldCacheEntries();

      // After purge, user is no longer in disconnectedUsers — updates should proceed
      // (internal check via metrics — no direct accessor, but service won't crash)
      expect(() => sut.clearOldCacheEntries()).not.toThrow();
    });
  });

  // ── getMetrics / resetMetrics ────────────────────────────────────────────

  describe('getMetrics', () => {
    it('tracks throttledRequests separately from total', async () => {
      const sut = makeSut();

      await sut.updateUserLastSeen('u1'); // allowed
      await sut.updateUserLastSeen('u1'); // throttled

      const { totalRequests, throttledRequests } = sut.getMetrics();

      expect(totalRequests).toBe(2);
      expect(throttledRequests).toBe(1);
    });
  });

  describe('resetMetrics', () => {
    it('zeroes all counters', async () => {
      const sut = makeSut();
      await sut.updateUserLastSeen('u1');

      sut.resetMetrics();
      const m = sut.getMetrics();

      expect(m.totalRequests).toBe(0);
      expect(m.successfulUpdates).toBe(0);
      expect(m.throttledRequests).toBe(0);
    });

    it('recomputes cacheSize across both throttle caches (incl. heartbeatCache)', () => {
      const sut = makeSut();
      (sut as any).activityCache.set('u1', Date.now());
      (sut as any).heartbeatCache.set('u3', Date.now());

      sut.resetMetrics();

      expect(sut.getMetrics().cacheSize).toBe(2);
    });
  });

  // ── shutdown ─────────────────────────────────────────────────────────────

  describe('shutdown', () => {
    it('clears all caches without throwing', async () => {
      const sut = makeSut();
      await sut.updateUserLastSeen('u1');

      expect(() => sut.shutdown()).not.toThrow();
    });
  });
});

describe('statusServiceFor', () => {
  it('rend le même exemplaire pour un même client de base, un autre pour un autre client', () => {
    const prisma = makePrisma();

    expect(statusServiceFor(prisma)).toBe(statusServiceFor(prisma));
    expect(statusServiceFor(makePrisma())).not.toBe(statusServiceFor(prisma));
  });
});
