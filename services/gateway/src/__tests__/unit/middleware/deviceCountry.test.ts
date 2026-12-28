/**
 * Unit tests for the deviceCountry middleware.
 *
 * Mirrors deviceLocale.test.ts: persists a continuously-refreshed
 * `User.deviceCountry` from the `X-Meeshy-Country` header (sent by iOS
 * on every request via ClientInfoProvider.buildHeaders()), so the gateway
 * can route CallKit-incompatible push types away from China devices
 * (Guideline 5 / MIIT compliance — see CallEventsHandler.ts).
 */

import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { differsOrUnset } from '../../../utils/prisma-unset';
import type { FastifyRequest, FastifyReply } from 'fastify';
import {
  deviceCountryMiddleware,
  createDeviceCountryMiddleware,
  _resetDeviceCountryCache,
  _seedDeviceCountryCache,
  _deviceCountryCacheSize,
  _DEVICE_COUNTRY_MAX_TRACKED_USERS,
} from '../../../middleware/deviceCountry';

/** Mirror of the production DEBOUNCE_MS (5 min) — kept local to the test. */
const DEBOUNCE_WINDOW_MS = 5 * 60 * 1000;

type MockUser = {
  id?: string;
  userId?: string;
  isAnonymous?: boolean;
  deviceCountry?: string | null;
};

function makeRequest(
  headers: Record<string, string | undefined>,
  user?: MockUser
): FastifyRequest {
  return {
    headers,
    user,
  } as unknown as FastifyRequest;
}

function makeReply(): FastifyReply {
  return {} as FastifyReply;
}

/** Le vrai filtre : une valeur déjà en base n'écrit rien, un champ nul ou absent s'écrit. */
const ecritSiDifferent = (id: string, value: string) => ({ id, ...differsOrUnset('deviceCountry', value) });

type UpdateArgs = { where: { id: string }; data: { deviceCountry: string } };

function makePrismaMock() {
  const update = jest.fn(async (_args: UpdateArgs) => ({} as unknown));
  return {
    update,
    prisma: { user: { updateMany: update } } as unknown as Parameters<typeof deviceCountryMiddleware>[2],
  };
}

describe('deviceCountryMiddleware', () => {
  beforeEach(() => {
    _resetDeviceCountryCache();
  });

  it('is a no-op when the X-Meeshy-Country header is absent', async () => {
    const { prisma, update } = makePrismaMock();

    await deviceCountryMiddleware(
      makeRequest({}, { id: 'u1', deviceCountry: null }),
      makeReply(),
      prisma
    );

    expect(update).not.toHaveBeenCalled();
  });

  it('is a no-op for unauthenticated requests (no req.user)', async () => {
    const { prisma, update } = makePrismaMock();

    await deviceCountryMiddleware(
      makeRequest({ 'x-meeshy-country': 'FR' }, undefined),
      makeReply(),
      prisma
    );

    expect(update).not.toHaveBeenCalled();
  });

  it('persists the normalised deviceCountry on the first authenticated call', async () => {
    const { prisma, update } = makePrismaMock();

    await deviceCountryMiddleware(
      makeRequest({ 'x-meeshy-country': 'fr' }, { id: 'u1', deviceCountry: null }),
      makeReply(),
      prisma
    );

    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith({
      where: ecritSiDifferent('u1', 'FR'),
      data: { deviceCountry: 'FR' },
    });
  });

  it('is a no-op when the normalised value already matches user.deviceCountry', async () => {
    const { prisma, update } = makePrismaMock();

    await deviceCountryMiddleware(
      makeRequest({ 'x-meeshy-country': 'fr' }, { id: 'u1', deviceCountry: 'FR' }),
      makeReply(),
      prisma
    );

    expect(update).not.toHaveBeenCalled();
  });

  it('debounces subsequent writes for the same user within 5 minutes', async () => {
    const { prisma, update } = makePrismaMock();

    // First call → writes
    await deviceCountryMiddleware(
      makeRequest({ 'x-meeshy-country': 'FR' }, { id: 'u1', deviceCountry: null }),
      makeReply(),
      prisma
    );
    expect(update).toHaveBeenCalledTimes(1);

    // Second call within the debounce window with a NEW value → skipped.
    await deviceCountryMiddleware(
      makeRequest({ 'x-meeshy-country': 'CN' }, { id: 'u1', deviceCountry: 'FR' }),
      makeReply(),
      prisma
    );
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('fires the write again once the 5-minute debounce window has expired', async () => {
    const { prisma, update } = makePrismaMock();

    // Seed the cache as if a write happened just over 5 minutes ago.
    const sixMinutesAgo = Date.now() - (6 * 60 * 1000);
    _seedDeviceCountryCache('u1', sixMinutesAgo);

    // Production-shaped req.user (no deviceCountry field) so the no-op
    // fast-path is skipped and we rely solely on the debounce timing.
    await deviceCountryMiddleware(
      makeRequest({ 'x-meeshy-country': 'CN' }, { userId: 'u1', isAnonymous: false }),
      makeReply(),
      prisma
    );

    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith({
      where: ecritSiDifferent('u1', 'CN'),
      data: { deviceCountry: 'CN' },
    });
  });

  it('ignores malformed header payloads without writing or throwing', async () => {
    const { prisma, update } = makePrismaMock();

    for (const malformed of ['@@@', '1', 'USA', 'fra', '', '  ']) {
      await expect(
        deviceCountryMiddleware(
          makeRequest({ 'x-meeshy-country': malformed }, { id: 'u1', deviceCountry: null }),
          makeReply(),
          prisma
        )
      ).resolves.toBeUndefined();
    }

    expect(update).not.toHaveBeenCalled();
  });

  it('écrit une seule fois pour une rafale de dix requêtes du même compte', async () => {
    const { prisma, update } = makePrismaMock();

    await Promise.all(
      Array.from({ length: 10 }, () =>
        deviceCountryMiddleware(makeRequest({ 'x-meeshy-country': 'FR' }, { userId: 'u1' }), makeReply(), prisma)
      )
    );

    expect(update).toHaveBeenCalledTimes(1);
  });

  it('réessaie à la requête suivante quand l’écriture a échoué', async () => {
    const { prisma, update } = makePrismaMock();
    update.mockRejectedValueOnce(new Error('connection reset'));

    await deviceCountryMiddleware(makeRequest({ 'x-meeshy-country': 'FR' }, { userId: 'u1' }), makeReply(), prisma);
    await deviceCountryMiddleware(makeRequest({ 'x-meeshy-country': 'FR' }, { userId: 'u1' }), makeReply(), prisma);

    expect(update).toHaveBeenCalledTimes(2);
  });

  it('swallows DB write failures (best-effort persistence)', async () => {
    const update = jest.fn(async (_args: UpdateArgs) => {
      throw new Error('connection reset');
    });
    const prisma = { user: { updateMany: update } } as unknown as Parameters<
      typeof deviceCountryMiddleware
    >[2];

    await expect(
      deviceCountryMiddleware(
        makeRequest({ 'x-meeshy-country': 'CN' }, { id: 'u1', deviceCountry: null }),
        makeReply(),
        prisma
      )
    ).resolves.toBeUndefined();

    expect(update).toHaveBeenCalledTimes(1);
  });

  it('accepts the legacy { userId } shape attached by createUnifiedAuthMiddleware', async () => {
    const { prisma, update } = makePrismaMock();

    await deviceCountryMiddleware(
      makeRequest(
        { 'x-meeshy-country': 'it' },
        { userId: 'u2', isAnonymous: false }
      ),
      makeReply(),
      prisma
    );

    expect(update).toHaveBeenCalledWith({
      where: ecritSiDifferent('u2', 'IT'),
      data: { deviceCountry: 'IT' },
    });
  });

  it('is a no-op for anonymous users', async () => {
    const { prisma, update } = makePrismaMock();

    await deviceCountryMiddleware(
      makeRequest(
        { 'x-meeshy-country': 'CN' },
        { userId: 'anon-1', isAnonymous: true }
      ),
      makeReply(),
      prisma
    );

    expect(update).not.toHaveBeenCalled();
  });

  it('is a no-op when user has neither id nor userId (extractUserId returns undefined)', async () => {
    const { prisma, update } = makePrismaMock();

    await deviceCountryMiddleware(
      makeRequest(
        { 'x-meeshy-country': 'FR' },
        { isAnonymous: false } // no id, no userId
      ),
      makeReply(),
      prisma
    );

    expect(update).not.toHaveBeenCalled();
  });

  it('is a no-op when prisma is unavailable (no override, no server.prisma)', async () => {
    const req = {
      headers: { 'x-meeshy-country': 'FR' },
      user: { id: 'u3', deviceCountry: null },
      server: { prisma: undefined },
    } as unknown as import('fastify').FastifyRequest;

    await expect(
      deviceCountryMiddleware(req, makeReply(), undefined)
    ).resolves.toBeUndefined();
  });

  describe('bounded debounce cache (memory-leak guard)', () => {
    it('evicts entries aged past the debounce window once the cap is crossed', async () => {
      const { prisma } = makePrismaMock();

      // Fill the cache to the cap with entries that are already expired
      // (seeded well before the debounce window).
      const longAgo = Date.now() - (DEBOUNCE_WINDOW_MS + 60_000);
      for (let i = 0; i < _DEVICE_COUNTRY_MAX_TRACKED_USERS; i++) {
        _seedDeviceCountryCache(`stale-${i}`, longAgo);
      }
      expect(_deviceCountryCacheSize()).toBe(_DEVICE_COUNTRY_MAX_TRACKED_USERS);

      // A fresh write for a brand-new user crosses the cap and triggers the
      // sweep: every stale entry is dropped, leaving only the new user.
      await deviceCountryMiddleware(
        makeRequest({ 'x-meeshy-country': 'FR' }, { userId: 'fresh', isAnonymous: false }),
        makeReply(),
        prisma
      );

      expect(_deviceCountryCacheSize()).toBe(1);
    });

    it('never grows past the hard cap even when every entry is still fresh', async () => {
      const { prisma } = makePrismaMock();

      // Fill the cache to the cap with entries written "just now" (fresh).
      const now = Date.now();
      for (let i = 0; i < _DEVICE_COUNTRY_MAX_TRACKED_USERS; i++) {
        _seedDeviceCountryCache(`fresh-${i}`, now);
      }

      // A write for a new user crosses the cap; no entry is expired, so the
      // hard-cap fallback drops the oldest-inserted entry to make room.
      await deviceCountryMiddleware(
        makeRequest({ 'x-meeshy-country': 'FR' }, { userId: 'newcomer', isAnonymous: false }),
        makeReply(),
        prisma
      );

      expect(_deviceCountryCacheSize()).toBeLessThanOrEqual(_DEVICE_COUNTRY_MAX_TRACKED_USERS);
    });

    it('does not prune while the cache stays under the cap', async () => {
      const { prisma } = makePrismaMock();

      const longAgo = Date.now() - (DEBOUNCE_WINDOW_MS + 60_000);
      _seedDeviceCountryCache('old-but-under-cap', longAgo);

      await deviceCountryMiddleware(
        makeRequest({ 'x-meeshy-country': 'FR' }, { userId: 'another', isAnonymous: false }),
        makeReply(),
        prisma
      );

      // The stale entry is retained (no sweep below the cap) alongside the new
      // one — pruning is amortised, not eager.
      expect(_deviceCountryCacheSize()).toBe(2);
    });
  });

  describe('createDeviceCountryMiddleware factory', () => {
    it('returns a hook function that delegates to deviceCountryMiddleware', async () => {
      const { prisma, update } = makePrismaMock();
      const hook = createDeviceCountryMiddleware(prisma as any);

      await hook(
        makeRequest({ 'x-meeshy-country': 'de' }, { id: 'u4', deviceCountry: null }),
        makeReply()
      );

      expect(update).toHaveBeenCalledTimes(1);
      expect(update).toHaveBeenCalledWith({
        where: ecritSiDifferent('u4', 'DE'),
        data: { deviceCountry: 'DE' },
      });
    });

    it('factory hook is a no-op when header is absent', async () => {
      const { prisma, update } = makePrismaMock();
      const hook = createDeviceCountryMiddleware(prisma as any);

      await hook(
        makeRequest({}, { id: 'u5', deviceCountry: null }),
        makeReply()
      );

      expect(update).not.toHaveBeenCalled();
    });
  });
});
