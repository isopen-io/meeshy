/**
 * @jest-environment node
 */
import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';

jest.mock('../../../utils/logger', () => ({
  logger: {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  },
}));

import {
  SocketRateLimiter,
  SOCKET_RATE_LIMITS,
  checkSocketRateLimit,
  getSocketRateLimiter,
} from '../../../utils/socket-rate-limiter';

const FAST_CONFIG = { maxRequests: 3, windowMs: 60_000, keyPrefix: 'test:fast' };

function makeMockSocket() {
  const emitted: Array<{ event: string; payload: unknown }> = [];
  return {
    emit: jest.fn((event: string, payload: unknown) => {
      emitted.push({ event, payload });
    }) as jest.Mock,
    emitted,
  };
}

describe('SOCKET_RATE_LIMITS', () => {
  it('has all required rate-limit configs', () => {
    expect(SOCKET_RATE_LIMITS.MESSAGE_SEND.maxRequests).toBe(20);
    expect(SOCKET_RATE_LIMITS.CALL_INITIATE.maxRequests).toBe(5);
    expect(SOCKET_RATE_LIMITS.CALL_JOIN.maxRequests).toBe(20);
    expect(SOCKET_RATE_LIMITS.CALL_SIGNAL.maxRequests).toBe(100);
    expect(SOCKET_RATE_LIMITS.CALL_LEAVE.maxRequests).toBe(20);
    expect(SOCKET_RATE_LIMITS.MEDIA_TOGGLE.maxRequests).toBe(50);
    expect(SOCKET_RATE_LIMITS.CALL_TRANSCRIPTION_SEGMENT.maxRequests).toBe(60);
  });

  it('uses correct time windows', () => {
    expect(SOCKET_RATE_LIMITS.MESSAGE_SEND.windowMs).toBe(60_000);
    expect(SOCKET_RATE_LIMITS.CALL_SIGNAL.windowMs).toBe(10_000);
    expect(SOCKET_RATE_LIMITS.CALL_TRANSCRIPTION_SEGMENT.windowMs).toBe(10_000);
  });
});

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
    it('allows first request', async () => {
      const result = await limiter.checkLimit('user1', FAST_CONFIG);
      expect(result).toBe(true);
    });

    it('allows requests up to maxRequests', async () => {
      for (let i = 0; i < FAST_CONFIG.maxRequests; i++) {
        const result = await limiter.checkLimit('user2', FAST_CONFIG);
        expect(result).toBe(true);
      }
    });

    it('blocks the request after maxRequests is exceeded', async () => {
      for (let i = 0; i < FAST_CONFIG.maxRequests; i++) {
        await limiter.checkLimit('user3', FAST_CONFIG);
      }
      const result = await limiter.checkLimit('user3', FAST_CONFIG);
      expect(result).toBe(false);
    });

    it('does not share buckets across different users', async () => {
      for (let i = 0; i < FAST_CONFIG.maxRequests; i++) {
        await limiter.checkLimit('userA', FAST_CONFIG);
      }
      const result = await limiter.checkLimit('userB', FAST_CONFIG);
      expect(result).toBe(true);
    });

    it('does not share buckets across different configs (different keyPrefix)', async () => {
      const configA = { maxRequests: 1, windowMs: 60_000, keyPrefix: 'pfxA' };
      const configB = { maxRequests: 1, windowMs: 60_000, keyPrefix: 'pfxB' };
      await limiter.checkLimit('shared', configA);
      const blocked = await limiter.checkLimit('shared', configA);
      expect(blocked).toBe(false);
      const allowed = await limiter.checkLimit('shared', configB);
      expect(allowed).toBe(true);
    });

    it('uses default keyPrefix when none provided', async () => {
      const configNoPrefix = { maxRequests: 1, windowMs: 60_000 } as any;
      const first = await limiter.checkLimit('userX', configNoPrefix);
      expect(first).toBe(true);
      const second = await limiter.checkLimit('userX', configNoPrefix);
      expect(second).toBe(false);
    });

    it('resets after window expires', async () => {
      for (let i = 0; i < FAST_CONFIG.maxRequests; i++) {
        await limiter.checkLimit('user4', FAST_CONFIG);
      }
      expect(await limiter.checkLimit('user4', FAST_CONFIG)).toBe(false);

      jest.advanceTimersByTime(FAST_CONFIG.windowMs + 1);
      expect(await limiter.checkLimit('user4', FAST_CONFIG)).toBe(true);
    });

    it('logs warning when rate limit exceeded', async () => {
      const { logger } = require('../../../utils/logger');
      for (let i = 0; i <= FAST_CONFIG.maxRequests; i++) {
        await limiter.checkLimit('user5', FAST_CONFIG);
      }
      expect(logger.warn).toHaveBeenCalledWith(
        'Socket.IO rate limit exceeded',
        expect.objectContaining({ userId: 'user5' })
      );
    });
  });

  describe('getRateLimitInfo', () => {
    it('returns zero count and full remaining for an unknown user', async () => {
      const info = await limiter.getRateLimitInfo('unknown-user', FAST_CONFIG);
      expect(info.count).toBe(0);
      expect(info.remaining).toBe(FAST_CONFIG.maxRequests);
      expect(info.resetIn).toBe(FAST_CONFIG.windowMs);
    });

    it('falls back to socket prefix when keyPrefix is absent', async () => {
      const configNoPrefix = { maxRequests: 5, windowMs: 60_000 } as any;
      const info = await limiter.getRateLimitInfo('u-no-prefix', configNoPrefix);
      expect(info.count).toBe(0);
      expect(info.remaining).toBe(5);
    });

    it('reflects the correct count and remaining after requests', async () => {
      await limiter.checkLimit('user6', FAST_CONFIG);
      await limiter.checkLimit('user6', FAST_CONFIG);
      const info = await limiter.getRateLimitInfo('user6', FAST_CONFIG);
      expect(info.count).toBe(2);
      expect(info.remaining).toBe(FAST_CONFIG.maxRequests - 2);
    });

    it('clamps remaining to 0 when over limit', async () => {
      for (let i = 0; i <= FAST_CONFIG.maxRequests + 2; i++) {
        await limiter.checkLimit('user7', FAST_CONFIG);
      }
      const info = await limiter.getRateLimitInfo('user7', FAST_CONFIG);
      expect(info.remaining).toBe(0);
    });

    it('returns fresh window info after entry expires', async () => {
      jest.advanceTimersByTime(FAST_CONFIG.windowMs + 1);
      const info = await limiter.getRateLimitInfo('expired-user', FAST_CONFIG);
      expect(info.count).toBe(0);
      expect(info.remaining).toBe(FAST_CONFIG.maxRequests);
    });
  });

  describe('reset', () => {
    it('clears rate limit entry so next request is allowed', async () => {
      for (let i = 0; i < FAST_CONFIG.maxRequests; i++) {
        await limiter.checkLimit('user8', FAST_CONFIG);
      }
      expect(await limiter.checkLimit('user8', FAST_CONFIG)).toBe(false);

      await limiter.reset('user8', FAST_CONFIG);
      expect(await limiter.checkLimit('user8', FAST_CONFIG)).toBe(true);
    });

    it('is a no-op when no entry exists', async () => {
      await expect(limiter.reset('nonexistent', FAST_CONFIG)).resolves.toBeUndefined();
    });

    it('falls back to socket prefix when keyPrefix is absent', async () => {
      const configNoPrefix = { maxRequests: 1, windowMs: 60_000 } as any;
      await limiter.checkLimit('u-reset-no-pfx', configNoPrefix);
      expect(await limiter.checkLimit('u-reset-no-pfx', configNoPrefix)).toBe(false);
      await limiter.reset('u-reset-no-pfx', configNoPrefix);
      expect(await limiter.checkLimit('u-reset-no-pfx', configNoPrefix)).toBe(true);
    });
  });

  /**
   * CE QUE CE LOT A RETIRÉ, ET CE QUI LE REMPLACE (#21946)
   *
   * Trois blocs vivaient ici — `getTrackedCount`, `cleanup (via timer)` et un
   * `destroy` qui comptait des entrées. Tous les trois interrogeaient la `Map`
   * d'INSTANCE, c'est-à-dire précisément le défaut : ils attestaient que le
   * limiteur tenait bien SON magasin à lui, ce qu'on ne veut plus qu'il fasse.
   *
   * `getTrackedCount` est SUPPRIMÉ plutôt que porté : il n'avait aucun appelant
   * de production, et aucune implémentation honnête contre un magasin
   * distribué — compter les clés d'une grappe demanderait un balayage Redis par
   * question. Une méthode qui rendrait `0` à jamais serait pire que son
   * absence (c'est la leçon du cycle 239 sur les surfaces qui mentent).
   *
   * Le minuteur d'hygiène part pour la même raison : une fenêtre s'efface par
   * sa DURÉE DE VIE — dans Redis comme dans le magasin mémoire — et il n'y a
   * plus de carte à balayer. Ce que ces deux blocs voulaient vraiment prouver
   * est conservé ci-dessous, mais à travers l'API publique : **un budget épuisé
   * redevient entier quand sa fenêtre a passé.**
   */
  describe('l’expiration d’une fenêtre, vue de l’API publique', () => {
    it('un budget épuisé redevient entier quand sa fenêtre a passé', async () => {
      const court = { maxRequests: 2, windowMs: 1_000, keyPrefix: 'expiry-test' };

      expect(await limiter.checkLimit('cu1', court)).toBe(true);
      expect(await limiter.checkLimit('cu1', court)).toBe(true);
      expect(await limiter.checkLimit('cu1', court)).toBe(false);

      jest.advanceTimersByTime(court.windowMs + 1);

      expect(await limiter.checkLimit('cu1', court)).toBe(true);
    });

    it('une fenêtre encore vivante garde son compte', async () => {
      const long = { maxRequests: 5, windowMs: 120_000, keyPrefix: 'long-lived' };

      await limiter.checkLimit('long-user', long);
      jest.advanceTimersByTime(60_000);

      expect((await limiter.getRateLimitInfo('long-user', long)).count).toBe(1);
    });
  });

  /**
   * LE MAGASIN EST CELUI DU PROCESSUS, PLUS CELUI DE L'OBJET (#21946)
   *
   * C'est la moitié du défaut qui se mesure sans Redis, et elle vaut d'être
   * gardée ici : la `Map` étant un champ d'instance, tout
   * `new SocketRateLimiter()` hors du singleton repartait d'un seau NEUF — et
   * quatre sites de production empruntent un limiteur par des chemins
   * différents. Le témoin inter-instances à vrai Redis
   * (`socket-rate-limiter-cross-instance-21946.test.ts`) prouve l'autre
   * moitié, celle de la grappe.
   */
  describe('deux instances du limiteur comptent dans le même seau', () => {
    it('le jeton pris par une instance manque à l’autre', async () => {
      const partage = { maxRequests: 2, windowMs: 60_000, keyPrefix: 'inter-instance' };
      const autre = new SocketRateLimiter();

      expect(await limiter.checkLimit('partage-1', partage)).toBe(true);
      expect(await autre.checkLimit('partage-1', partage)).toBe(true);

      // Sous la `Map` d'instance, `autre` avait son propre seau et ce geste
      // passait. Le magasin étant au processus, le budget est épuisé.
      expect(await autre.checkLimit('partage-1', partage)).toBe(false);
      expect(await limiter.checkLimit('partage-1', partage)).toBe(false);
    });
  });

  describe('destroy', () => {
    it('jette les seaux du processus, de sorte qu’un budget reparte à zéro', async () => {
      const config = { maxRequests: 1, windowMs: 60_000, keyPrefix: 'destroy-test' };

      expect(await limiter.checkLimit('u9', config)).toBe(true);
      expect(await limiter.checkLimit('u9', config)).toBe(false);

      limiter.destroy();

      expect(await limiter.checkLimit('u9', config)).toBe(true);
    });

    it('ne jette rien qu’on ne puisse rejouer (aucun minuteur à arrêter)', () => {
      limiter.destroy();
      expect(() => jest.advanceTimersByTime(60_000)).not.toThrow();
    });
  });
});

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

  it('returns true and does not emit when request is allowed', async () => {
    const socket = makeMockSocket();
    const result = await checkSocketRateLimit(socket as any, 'u1', FAST_CONFIG, limiter);
    expect(result).toBe(true);
    expect(socket.emit).not.toHaveBeenCalled();
  });

  it('returns false and emits call:error (default) when rate limited', async () => {
    const socket = makeMockSocket();
    for (let i = 0; i < FAST_CONFIG.maxRequests; i++) {
      await limiter.checkLimit('u2', FAST_CONFIG);
    }
    const result = await checkSocketRateLimit(socket as any, 'u2', FAST_CONFIG, limiter);
    expect(result).toBe(false);
    expect(socket.emit).toHaveBeenCalledWith(
      'call:error',
      expect.objectContaining({
        code: 'RATE_LIMIT_EXCEEDED',
        message: expect.stringContaining('seconds'),
        details: { retryAfter: expect.any(Number) },
      })
    );
  });

  it('emits to a custom error event when specified', async () => {
    const socket = makeMockSocket();
    for (let i = 0; i < FAST_CONFIG.maxRequests; i++) {
      await limiter.checkLimit('u3', FAST_CONFIG);
    }
    await checkSocketRateLimit(socket as any, 'u3', FAST_CONFIG, limiter, 'message:error');
    expect(socket.emit).toHaveBeenCalledWith('message:error', expect.any(Object));
  });

  it('retryAfter is in whole seconds (ceiling)', async () => {
    const socket = makeMockSocket();
    const tightConfig = { maxRequests: 1, windowMs: 5_500, keyPrefix: 'retry-test' };
    await limiter.checkLimit('u4', tightConfig);
    await checkSocketRateLimit(socket as any, 'u4', tightConfig, limiter);
    const payload = socket.emit.mock.calls[0][1] as any;
    expect(Number.isInteger(payload.details.retryAfter)).toBe(true);
    expect(payload.details.retryAfter).toBeGreaterThan(0);
  });
});

describe('getSocketRateLimiter (singleton)', () => {
  it('returns a SocketRateLimiter instance', () => {
    const instance = getSocketRateLimiter();
    expect(instance).toBeInstanceOf(SocketRateLimiter);
    instance.destroy();
  });

  it('returns the same instance on repeated calls', () => {
    const a = getSocketRateLimiter();
    const b = getSocketRateLimiter();
    expect(a).toBe(b);
    a.destroy();
  });
});
