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

      await limiter.reset('user-r', config);

      expect(await limiter.checkLimit('user-r', config)).toBe(true);
    });

    it('is a no-op for unknown users', async () => {
      const config = makeConfig();
      await expect(limiter.reset('unknown-user', config)).resolves.toBeUndefined();
    });
  });

  /**
   * `getTrackedCount` et le minuteur d'hygiène sont PARTIS avec la `Map`
   * d'instance (#21946) — ils attestaient que le limiteur tenait son propre
   * magasin, ce qui ÉTAIT le défaut. Aucun appelant de production ne les
   * nommait, et aucune implémentation honnête n'existe contre un magasin
   * distribué. Ce que ces blocs voulaient prouver se dit désormais par l'API
   * publique, et ce que le lot GAGNE se dit ici.
   */
  describe('le magasin est celui du PROCESSUS, plus celui de l’objet (#21946)', () => {
    it('le jeton pris par une instance manque à l’autre', async () => {
      const config = makeConfig({ maxRequests: 2, keyPrefix: 'test:inter-instance' });
      const autre = new SocketRateLimiter();

      expect(await limiter.checkLimit('partage', config)).toBe(true);
      expect(await autre.checkLimit('partage', config)).toBe(true);

      // Sous la `Map` d'instance, `autre` repartait d'un seau NEUF et ce geste
      // passait — quatre sites de production empruntent un limiteur par des
      // chemins différents.
      expect(await autre.checkLimit('partage', config)).toBe(false);
    });

    it('une fenêtre expirée rend le budget entier, sans minuteur d’hygiène', async () => {
      const config = makeConfig({ maxRequests: 1, windowMs: 1_000, keyPrefix: 'test:expiry' });

      expect(await limiter.checkLimit('u-exp', config)).toBe(true);
      expect(await limiter.checkLimit('u-exp', config)).toBe(false);

      jest.advanceTimersByTime(config.windowMs + 1);

      expect(await limiter.checkLimit('u-exp', config)).toBe(true);
    });
  });

  describe('destroy', () => {
    it('jette les seaux du processus, de sorte qu’un budget reparte à zéro', async () => {
      const config = makeConfig({ maxRequests: 1, keyPrefix: 'test:destroy' });

      expect(await limiter.checkLimit('u1', config)).toBe(true);
      expect(await limiter.checkLimit('u1', config)).toBe(false);

      limiter.destroy();

      expect(await limiter.checkLimit('u1', config)).toBe(true);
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

  beforeEach(() => {
    limiter = new SocketRateLimiter();
  });

  afterEach(() => {
    limiter.destroy();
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

    await limiter.giveBack('u3', CONFIG, spends[0].window);
    await limiter.reset('u3', CONFIG);
    for (let i = 0; i < CONFIG.maxRequests - 1; i += 1) {
      await limiter.spend('u3', CONFIG);
    }
    const last = await limiter.spend('u3', CONFIG);
    await limiter.giveBack('u3', CONFIG, last.window);
    expect((await limiter.getRateLimitInfo('u3', CONFIG)).remaining).toBe(1);
  });

  it('un rendu dans une fenêtre ROULÉE est un NO-OP — jamais un crédit gratuit', async () => {
    const now = Date.now();
    const clock = jest.spyOn(Date, 'now');
    clock.mockReturnValue(now);

    const stale = await limiter.spend('u4', CONFIG);

    clock.mockReturnValue(now + CONFIG.windowMs + 1);
    await limiter.spend('u4', CONFIG);
    await limiter.giveBack('u4', CONFIG, stale.window);

    expect((await limiter.getRateLimitInfo('u4', CONFIG)).count).toBe(1);
    clock.mockRestore();
  });

  it('un rendu sans entrée, ou sur un seau à zéro, ne descend jamais sous zéro', async () => {
    await limiter.giveBack('u5-jamais-vu', CONFIG, 1);
    expect((await limiter.getRateLimitInfo('u5-jamais-vu', CONFIG)).count).toBe(0);

    const spend = await limiter.spend('u5', CONFIG);
    await limiter.giveBack('u5', CONFIG, spend.window);
    await limiter.giveBack('u5', CONFIG, spend.window);
    expect((await limiter.getRateLimitInfo('u5', CONFIG)).count).toBe(0);
  });
});
