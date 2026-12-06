/**
 * Unit tests for SocketRateLimiter
 *
 * Uses Jest fake timers to exercise the window-based counting logic without
 * wall-clock delays.
 */

import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';

// ─── Logger mock ─────────────────────────────────────────────────────────────

jest.mock('../logger.js', () => ({
  logger: { warn: jest.fn(), debug: jest.fn(), info: jest.fn(), error: jest.fn() },
}));

import { SocketRateLimiter, checkSocketRateLimit, getSocketRateLimiter, callSignalBudgetId, SOCKET_RATE_LIMITS } from '../socket-rate-limiter';
import type { Socket } from 'socket.io';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';

// ─── Helpers ─────────────────────────────────────────────────────────────────

function makeConfig(overrides: Partial<{ maxRequests: number; windowMs: number; keyPrefix: string }> = {}) {
  return {
    maxRequests: 3,
    windowMs: 10_000,
    keyPrefix: 'test:rl',
    ...overrides,
  };
}

function makeSocket(overrides: Record<string, unknown> = {}): Socket {
  return {
    emit: jest.fn(),
    ...overrides,
  } as unknown as Socket;
}

// ─── SocketRateLimiter ────────────────────────────────────────────────────────

describe('SocketRateLimiter', () => {
  let limiter: SocketRateLimiter;

  beforeEach(() => {
    jest.useFakeTimers();
    limiter = new SocketRateLimiter();
  });

  afterEach(() => {
    limiter.destroy();
    jest.useRealTimers();
  });

  describe('checkLimit', () => {
    it('allows first request for a new user', async () => {
      const config = makeConfig();
      expect(await limiter.checkLimit('user-a', config)).toBe(true);
    });

    it('allows up to maxRequests within the window', async () => {
      const config = makeConfig({ maxRequests: 3 });

      expect(await limiter.checkLimit('user-a', config)).toBe(true);
      expect(await limiter.checkLimit('user-a', config)).toBe(true);
      expect(await limiter.checkLimit('user-a', config)).toBe(true);
    });

    it('blocks the (maxRequests + 1)th request within the window', async () => {
      const config = makeConfig({ maxRequests: 3 });
      await limiter.checkLimit('user-a', config);
      await limiter.checkLimit('user-a', config);
      await limiter.checkLimit('user-a', config);

      expect(await limiter.checkLimit('user-a', config)).toBe(false);
    });

    it('resets after the window expires and allows requests again', async () => {
      const config = makeConfig({ maxRequests: 1, windowMs: 5_000 });
      await limiter.checkLimit('user-a', config);
      expect(await limiter.checkLimit('user-a', config)).toBe(false);

      // Advance past the window
      jest.advanceTimersByTime(5_001);

      expect(await limiter.checkLimit('user-a', config)).toBe(true);
    });

    it('tracks users independently', async () => {
      const config = makeConfig({ maxRequests: 1 });
      await limiter.checkLimit('user-a', config);

      // user-a is now blocked but user-b has a fresh window
      expect(await limiter.checkLimit('user-a', config)).toBe(false);
      expect(await limiter.checkLimit('user-b', config)).toBe(true);
    });

    it('uses keyPrefix:userId as the storage key (different prefixes are independent)', async () => {
      const configA = makeConfig({ maxRequests: 1, keyPrefix: 'scope:a' });
      const configB = makeConfig({ maxRequests: 1, keyPrefix: 'scope:b' });

      await limiter.checkLimit('user-a', configA);
      // Exhausted scope:a but scope:b is fresh
      expect(await limiter.checkLimit('user-a', configA)).toBe(false);
      expect(await limiter.checkLimit('user-a', configB)).toBe(true);
    });
  });

  describe('getRateLimitInfo', () => {
    it('returns full remaining count for an unseen user', async () => {
      const config = makeConfig({ maxRequests: 5, windowMs: 10_000 });
      const info = await limiter.getRateLimitInfo('unknown-user', config);

      expect(info.count).toBe(0);
      expect(info.remaining).toBe(5);
    });

    it('reflects the current count and remaining after some requests', async () => {
      const config = makeConfig({ maxRequests: 5, windowMs: 10_000 });
      await limiter.checkLimit('user-info', config);
      await limiter.checkLimit('user-info', config);

      const info = await limiter.getRateLimitInfo('user-info', config);
      expect(info.count).toBe(2);
      expect(info.remaining).toBe(3);
    });

    it('clamps remaining to 0 when limit is exceeded', async () => {
      const config = makeConfig({ maxRequests: 2, windowMs: 10_000 });
      await limiter.checkLimit('user-x', config);
      await limiter.checkLimit('user-x', config);
      await limiter.checkLimit('user-x', config); // over limit

      const info = await limiter.getRateLimitInfo('user-x', config);
      expect(info.remaining).toBe(0);
    });
  });

  describe('reset', () => {
    it('clears the rate-limit entry so the next request is allowed again', async () => {
      const config = makeConfig({ maxRequests: 1 });
      await limiter.checkLimit('user-r', config);
      expect(await limiter.checkLimit('user-r', config)).toBe(false);

      limiter.reset('user-r', config);

      expect(await limiter.checkLimit('user-r', config)).toBe(true);
    });

    it('is a no-op for unknown users', async () => {
      const config = makeConfig();
      await expect(limiter.reset('unknown-user', config)).resolves.toBeUndefined();
    });
  });

  describe('getTrackedCount', () => {
    it('returns 0 before any requests', () => {
      expect(limiter.getTrackedCount()).toBe(0);
    });

    it('increments as users are tracked', async () => {
      const config = makeConfig();
      await limiter.checkLimit('u1', config);
      await limiter.checkLimit('u2', config);
      expect(limiter.getTrackedCount()).toBe(2);
    });

    it('decrements after cleanup removes expired entries', async () => {
      const config = makeConfig({ maxRequests: 10, windowMs: 1_000 });
      await limiter.checkLimit('u1', config);
      await limiter.checkLimit('u2', config);
      expect(limiter.getTrackedCount()).toBe(2);

      jest.advanceTimersByTime(61_000); // trigger the 60s cleanup interval
      expect(limiter.getTrackedCount()).toBe(0);
    });
  });

  describe('destroy', () => {
    it('clears all tracked entries and stops the cleanup timer', () => {
      const config = makeConfig();
      // Enqueue some state
      limiter.checkLimit('u1', config);
      limiter.destroy();

      expect(limiter.getTrackedCount()).toBe(0);
    });

    it('can be called multiple times without throwing', () => {
      expect(() => {
        limiter.destroy();
        limiter.destroy();
      }).not.toThrow();
    });
  });
});

// ─── checkSocketRateLimit helper ─────────────────────────────────────────────

describe('checkSocketRateLimit', () => {
  let limiter: SocketRateLimiter;

  beforeEach(() => {
    jest.useFakeTimers();
    limiter = new SocketRateLimiter();
  });

  afterEach(() => {
    limiter.destroy();
    jest.useRealTimers();
  });

  it('returns true and does NOT emit when request is allowed', async () => {
    const socket = makeSocket();
    const config = makeConfig({ maxRequests: 5 });

    const allowed = await checkSocketRateLimit(socket, 'user-ok', config, limiter, 'error:event');

    expect(allowed).toBe(true);
    expect(socket.emit).not.toHaveBeenCalled();
  });

  it('returns false and emits error event when rate limit exceeded', async () => {
    const socket = makeSocket();
    const config = makeConfig({ maxRequests: 1 });

    await checkSocketRateLimit(socket, 'user-block', config, limiter, SERVER_EVENTS.CALL_ERROR);
    const result = await checkSocketRateLimit(socket, 'user-block', config, limiter, SERVER_EVENTS.CALL_ERROR);

    expect(result).toBe(false);
    expect(socket.emit).toHaveBeenCalledWith(
      SERVER_EVENTS.CALL_ERROR,
      expect.objectContaining({
        code: 'RATE_LIMIT_EXCEEDED',
        message: expect.stringContaining('seconds'),
        details: { retryAfter: expect.any(Number) },
      })
    );
  });

  it('uses the default error event "call:error" when none specified', async () => {
    const socket = makeSocket();
    const config = makeConfig({ maxRequests: 1 });

    await checkSocketRateLimit(socket, 'user-def', config, limiter);
    await checkSocketRateLimit(socket, 'user-def', config, limiter);

    expect(socket.emit).toHaveBeenCalledWith('call:error', expect.any(Object));
  });
});

// ─── getSocketRateLimiter singleton ─────────────────────────────────────────

describe('getSocketRateLimiter', () => {
  it('returns the same instance on repeated calls (singleton)', () => {
    const a = getSocketRateLimiter();
    const b = getSocketRateLimiter();
    expect(a).toBe(b);
  });
});

describe('call:signal — un budget par appareil (#17952)', () => {
  it('un appareil qui épuise son budget ne bloque pas un autre appareil du même compte', async () => {
    const limiter = new SocketRateLimiter();
    const config = SOCKET_RATE_LIMITS.CALL_SIGNAL;
    for (let i = 0; i < config.maxRequests; i += 1) {
      await limiter.checkLimit(callSignalBudgetId('jcnm', 'ipad'), config);
    }
    expect(await limiter.checkLimit(callSignalBudgetId('jcnm', 'ipad'), config)).toBe(false);
    expect(await limiter.checkLimit(callSignalBudgetId('jcnm', 'iphone'), config)).toBe(true);
    limiter.destroy();
  });
});

describe('spend / giveBack — un débit dont l\'écriture n\'a pas eu lieu (#21945)', () => {
  const CONFIG = SOCKET_RATE_LIMITS.MESSAGE_SEND;
  let limiter: SocketRateLimiter;
  let rendreLHorloge: (() => void) | null = null;

  beforeEach(() => {
    // La fenêtre est alignée sur l'époque depuis #21946 : elle peut donc rouler
    // PENDANT un témoin. On DÉCALE l'horloge pour placer l'instant courant au
    // milieu de sa fenêtre (une demi-minute de marge) sans la FIGER — les
    // témoins qui suivent prennent et rendent des jetons dans l'ordre, et deux
    // d'entre eux posent leur propre horloge.
    const vraiNow = Date.now.bind(Date);
    const maintenant = vraiNow();
    const milieu =
      Math.floor(maintenant / CONFIG.windowMs) * CONFIG.windowMs + Math.floor(CONFIG.windowMs / 2);
    const decalage = milieu - maintenant;
    const espion = jest.spyOn(Date, 'now').mockImplementation(() => vraiNow() + decalage);
    rendreLHorloge = () => espion.mockRestore();
    limiter = new SocketRateLimiter();
  });

  afterEach(() => {
    limiter.destroy();
    rendreLHorloge?.();
    rendreLHorloge = null;
  });

  it('`spend` nomme la FENÊTRE chargée, et deux débits de suite nomment la MÊME', async () => {
    const first = await limiter.spend('u1', CONFIG);
    const second = await limiter.spend('u1', CONFIG);

    expect(first.allowed).toBe(true);
    expect(second.window).toBe(first.window);
    expect(first.resetInMs).toBeGreaterThan(0);
  });

  it('`checkLimit` est la PROJECTION booléenne de `spend` — même comptage', async () => {
    for (let i = 0; i < CONFIG.maxRequests; i += 1) {
      expect(await limiter.checkLimit('u2', CONFIG)).toBe(true);
    }
    expect(await limiter.checkLimit('u2', CONFIG)).toBe(false);
    expect((await limiter.spend('u2', CONFIG)).allowed).toBe(false);
  });

  it('un jeton rendu LIBÈRE une place dans sa fenêtre', async () => {
    const spends = [];
    for (let i = 0; i < CONFIG.maxRequests; i += 1) {
      spends.push(await limiter.spend('u3', CONFIG));
    }
    expect(await limiter.checkLimit('u3', CONFIG)).toBe(false);

    await limiter.giveBack('u3', CONFIG, spends[0]);
    await limiter.reset('u3', CONFIG);
    for (let i = 0; i < CONFIG.maxRequests - 1; i += 1) {
      await limiter.spend('u3', CONFIG);
    }
    const last = await limiter.spend('u3', CONFIG);
    await limiter.giveBack('u3', CONFIG, last);
    expect((await limiter.getRateLimitInfo('u3', CONFIG)).remaining).toBe(1);
  });

  it('un rendu dans une fenêtre ROULÉE est un NO-OP — jamais un crédit gratuit', async () => {
    const now = Date.now();
    const clock = jest.spyOn(Date, 'now');
    clock.mockReturnValue(now);

    const stale = await limiter.spend('u4', CONFIG);

    clock.mockReturnValue(now + CONFIG.windowMs + 1);
    await limiter.spend('u4', CONFIG);
    await limiter.giveBack('u4', CONFIG, stale);

    expect((await limiter.getRateLimitInfo('u4', CONFIG)).count).toBe(1);
    clock.mockRestore();
  });

  it('un rendu sans entrée, ou sur un seau à zéro, ne descend jamais sous zéro', async () => {
    await limiter.giveBack('u5-jamais-vu', CONFIG, { allowed: true, window: 1, resetInMs: 0, clusterCounted: false });
    expect((await limiter.getRateLimitInfo('u5-jamais-vu', CONFIG)).count).toBe(0);

    const spend = await limiter.spend('u5', CONFIG);
    await limiter.giveBack('u5', CONFIG, spend);
    await limiter.giveBack('u5', CONFIG, spend);
    expect((await limiter.getRateLimitInfo('u5', CONFIG)).count).toBe(0);
  });
});
