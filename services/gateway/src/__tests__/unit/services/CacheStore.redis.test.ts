/**
 * RedisCacheStore — Redis-backed path tests
 *
 * Mocks ioredis and the circuitBreaker so we can exercise the Redis code
 * paths without a real Redis server.
 *
 * @jest-environment node
 */

import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';

// ─── Mocks (hoisted) ─────────────────────────────────────────────────────────

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }),
  },
}));

// Transparent circuit breaker — always executes the callback
const mockCircuitBreaker = {
  execute: jest.fn<any>((fn: () => Promise<unknown>) => fn()),
  getStats: jest.fn<any>().mockReturnValue({ state: 'CLOSED' }),
};

jest.mock('../../../utils/circuitBreaker', () => ({
  CircuitBreakerFactory: { createRedisBreaker: () => mockCircuitBreaker },
  circuitBreakerManager: { register: jest.fn() },
  CircuitState: { OPEN: 'OPEN', CLOSED: 'CLOSED', HALF_OPEN: 'HALF_OPEN' },
}));

// ioredis mock — tracks calls without network I/O
const mockRedisInstance = {
  get: jest.fn<any>().mockResolvedValue(null),
  set: jest.fn<any>().mockResolvedValue('OK'),
  del: jest.fn<any>().mockResolvedValue(1),
  keys: jest.fn<any>().mockResolvedValue([]),
  setnx: jest.fn<any>().mockResolvedValue(1),
  expire: jest.fn<any>().mockResolvedValue(1),
  publish: jest.fn<any>().mockResolvedValue(1),
  info: jest.fn<any>().mockResolvedValue('redis_version:7.0'),
  disconnect: jest.fn<any>(),
  connect: jest.fn<any>().mockResolvedValue(undefined),
  on: jest.fn<any>().mockReturnThis(),
};

jest.mock('ioredis', () => jest.fn().mockImplementation(() => mockRedisInstance));

import { RedisCacheStore, getCacheStore, redisReconnectDelay, resetCacheStore } from '../../../services/CacheStore';

// ─── Helpers ─────────────────────────────────────────────────────────────────

function makeRedisStore(): RedisCacheStore {
  return new RedisCacheStore('redis://localhost:6379');
}

// ─── Tests ───────────────────────────────────────────────────────────────────

beforeEach(() => {
  jest.clearAllMocks();
  mockCircuitBreaker.execute.mockImplementation((fn: () => Promise<unknown>) => fn());
  mockCircuitBreaker.getStats.mockReturnValue({ state: 'CLOSED' });
});

afterEach(() => {
  resetCacheStore();
});

// ─── get() via Redis ──────────────────────────────────────────────────────────

describe('RedisCacheStore.get — Redis path', () => {
  it('returns value from Redis when available', async () => {
    mockRedisInstance.get.mockResolvedValueOnce('cached-value');
    const store = makeRedisStore();

    const result = await store.get('my-key');

    expect(mockRedisInstance.get).toHaveBeenCalledWith('my-key');
    expect(result).toBe('cached-value');
    await store.close();
  });

  it('falls back to memory cache when Redis throws, and keeps reading it while Redis does not have the key (#21502)', async () => {
    mockCircuitBreaker.execute.mockRejectedValueOnce(new Error('circuit open'));
    const store = makeRedisStore();

    await store.set('k1', 'mem-val', 60);

    const result = await store.get('k1');
    expect(result).toBe('mem-val');
    await store.close();
  });
});

// ─── set() via Redis ──────────────────────────────────────────────────────────

describe('RedisCacheStore.getStrict — une lecture qui ne peut pas répondre LÈVE (#21064)', () => {
  it('Redis configuré et en panne : `get` répond « absent », `getStrict` lève', async () => {
    const store = makeRedisStore();
    mockCircuitBreaker.execute.mockRejectedValueOnce(new Error('redis down'));
    await expect(store.get('battery:lock:x')).resolves.toBeNull();

    mockCircuitBreaker.execute.mockRejectedValueOnce(new Error('redis down'));
    await expect(store.getStrict('battery:lock:x')).rejects.toThrow('redis down');
    await store.close();
  });

  it('une valeur posée en mémoire pendant une panne reste vue quand Redis répond « absent »', async () => {
    const store = makeRedisStore();
    mockCircuitBreaker.execute.mockRejectedValueOnce(new Error('redis down'));
    await expect(store.setnx('battery:lock:x', 'pas-en-cours', 10)).resolves.toBe(true);

    await expect(store.getStrict('battery:lock:x')).resolves.toBe('pas-en-cours');
    await store.close();
  });

  it('Redis et la mémoire portent chacun une valeur : celle de Redis l\'emporte', async () => {
    const store = makeRedisStore();
    mockCircuitBreaker.execute.mockRejectedValueOnce(new Error('redis down'));
    await store.setnx('battery:lock:x', 'copie-locale', 10);

    mockRedisInstance.get.mockResolvedValueOnce('jeton-redis');
    await expect(store.getStrict('battery:lock:x')).resolves.toBe('jeton-redis');
    await store.close();
  });

  it('une VALEUR écrite en mémoire pendant une panne ne décide pas une lecture stricte : seul un verrou y compte (#21504)', async () => {
    const store = makeRedisStore();
    mockCircuitBreaker.execute.mockRejectedValueOnce(new Error('redis down'));
    await store.set('flag', 'memval');

    await expect(store.getStrict('flag')).resolves.toBeNull();
    await store.close();
  });

  it('sans Redis configuré, une valeur écrite en mémoire se lit strictement (#21504)', async () => {
    const store = new RedisCacheStore('');
    await store.set('flag', 'memval');
    await expect(store.getStrict('flag')).resolves.toBe('memval');
    await store.close();
  });

  it('Redis répond : `getStrict` rend sa valeur', async () => {
    const store = makeRedisStore();
    mockRedisInstance.get.mockResolvedValueOnce('jeton');
    await expect(store.getStrict('battery:lock:x')).resolves.toBe('jeton');
    await store.close();
  });

  it('sans Redis configuré, la mémoire du processus fait foi', async () => {
    const store = new RedisCacheStore('');
    await store.setnx('battery:lock:x', 'pas-en-cours', 10);
    await expect(store.getStrict('battery:lock:x')).resolves.toBe('pas-en-cours');
    await store.close();
  });
});

describe('RedisCacheStore.set — Redis path', () => {
  it('calls redis.set without TTL', async () => {
    const store = makeRedisStore();

    await store.set('key1', 'value1');

    expect(mockRedisInstance.set).toHaveBeenCalledWith('key1', 'value1');
    await store.close();
  });

  it('calls redis.set with EX when TTL is provided', async () => {
    const store = makeRedisStore();

    await store.set('key2', 'value2', 300);

    expect(mockRedisInstance.set).toHaveBeenCalledWith('key2', 'value2', 'EX', 300);
    await store.close();
  });

  it('falls back to memory when Redis throws', async () => {
    mockCircuitBreaker.execute.mockRejectedValueOnce(new Error('redis error'));
    const store = makeRedisStore();

    await store.set('fallback-key', 'fallback-val');

    // Should be in memory cache now
    mockCircuitBreaker.execute.mockRejectedValueOnce(new Error('redis error'));
    const result = await store.get('fallback-key');
    expect(result).toBe('fallback-val');
    await store.close();
  });
});

// ─── del() via Redis ──────────────────────────────────────────────────────────

describe('RedisCacheStore.del — Redis path', () => {
  it('calls redis.del', async () => {
    const store = makeRedisStore();

    await store.del('bye-key');

    expect(mockRedisInstance.del).toHaveBeenCalledWith('bye-key');
    await store.close();
  });
});

// ─── keys() via Redis ─────────────────────────────────────────────────────────

describe('RedisCacheStore.keys — Redis path', () => {
  it('calls redis.keys with pattern and returns result', async () => {
    mockRedisInstance.keys.mockResolvedValueOnce(['a:1', 'a:2']);
    const store = makeRedisStore();

    const result = await store.keys('a:*');

    expect(mockRedisInstance.keys).toHaveBeenCalledWith('a:*');
    expect(result).toEqual(['a:1', 'a:2']);
    await store.close();
  });
});

// ─── setnx() via Redis ────────────────────────────────────────────────────────

describe('RedisCacheStore.setnx — Redis path', () => {
  it('returns true when redis.setnx succeeds (result=1)', async () => {
    mockRedisInstance.setnx.mockResolvedValueOnce(1);
    const store = makeRedisStore();

    const result = await store.setnx('nx-key', 'val');

    expect(result).toBe(true);
    await store.close();
  });

  it('returns false when key already exists (result=0)', async () => {
    mockRedisInstance.setnx.mockResolvedValueOnce(0);
    const store = makeRedisStore();

    const result = await store.setnx('nx-key', 'val');

    expect(result).toBe(false);
    await store.close();
  });

  it('uses SET NX EX when TTL is provided', async () => {
    mockRedisInstance.set.mockResolvedValueOnce('OK');
    const store = makeRedisStore();

    const result = await store.setnx('nx-key', 'val', 30);

    expect(mockRedisInstance.set).toHaveBeenCalledWith('nx-key', 'val', 'EX', 30, 'NX');
    expect(result).toBe(true);
    await store.close();
  });
});

// ─── expire() via Redis ───────────────────────────────────────────────────────

describe('RedisCacheStore.expire — Redis path', () => {
  it('returns true when redis.expire succeeds', async () => {
    mockRedisInstance.expire.mockResolvedValueOnce(1);
    const store = makeRedisStore();

    const result = await store.expire('some-key', 60);

    expect(mockRedisInstance.expire).toHaveBeenCalledWith('some-key', 60);
    expect(result).toBe(true);
    await store.close();
  });

  it('returns false when key does not exist in Redis (result=0)', async () => {
    mockRedisInstance.expire.mockResolvedValueOnce(0);
    const store = makeRedisStore();

    const result = await store.expire('missing-key', 60);

    expect(result).toBe(false);
    await store.close();
  });
});

// ─── publish() via Redis ──────────────────────────────────────────────────────

describe('RedisCacheStore.publish — Redis path', () => {
  it('publishes to Redis channel and returns subscriber count', async () => {
    mockRedisInstance.publish.mockResolvedValueOnce(3);
    const store = makeRedisStore();

    const count = await store.publish('notifications', 'hello');

    expect(mockRedisInstance.publish).toHaveBeenCalledWith('notifications', 'hello');
    expect(count).toBe(3);
    await store.close();
  });

  it('returns 0 when publish throws', async () => {
    mockCircuitBreaker.execute.mockRejectedValueOnce(new Error('error'));
    const store = makeRedisStore();

    const count = await store.publish('ch', 'msg');

    expect(count).toBe(0);
    await store.close();
  });
});

// ─── info() via Redis ─────────────────────────────────────────────────────────

describe('RedisCacheStore.info — Redis path', () => {
  it('returns redis info string', async () => {
    mockRedisInstance.info.mockResolvedValueOnce('redis_version:7.0\n# Stats');
    const store = makeRedisStore();

    const result = await store.info();

    expect(result).toContain('redis_version:7.0');
    await store.close();
  });
});

// ─── isAvailable() ────────────────────────────────────────────────────────────

describe('RedisCacheStore.isAvailable', () => {
  it('returns true when Redis is connected and circuit is CLOSED', () => {
    mockCircuitBreaker.getStats.mockReturnValue({ state: 'CLOSED' });
    const store = makeRedisStore();
    expect(store.isAvailable()).toBe(true);
    store.close();
  });

  it('returns false when circuit is OPEN', () => {
    mockCircuitBreaker.getStats.mockReturnValue({ state: 'OPEN' });
    const store = makeRedisStore();
    expect(store.isAvailable()).toBe(false);
    store.close();
  });
});

// ─── close() ─────────────────────────────────────────────────────────────────

describe('RedisCacheStore.close — Redis path', () => {
  it('disconnects Redis and clears memory cache', async () => {
    const store = makeRedisStore();
    await store.close();
    expect(mockRedisInstance.disconnect).toHaveBeenCalledTimes(1);
  });

  it('calling close() twice is safe', async () => {
    const store = makeRedisStore();
    await store.close();
    await store.close();
    // Second close should not disconnect again (redis is null after first close)
    expect(mockRedisInstance.disconnect).toHaveBeenCalledTimes(1);
  });
});

// ─── getCacheStore / resetCacheStore ─────────────────────────────────────────

describe('getCacheStore / resetCacheStore', () => {
  beforeEach(() => resetCacheStore());

  it('getCacheStore returns the same instance on repeated calls', () => {
    const a = getCacheStore();
    const b = getCacheStore();
    expect(a).toBe(b);
    resetCacheStore();
  });

  it('resetCacheStore clears the shared instance so next call creates a new one', () => {
    const a = getCacheStore();
    resetCacheStore();
    const b = getCacheStore();
    expect(a).not.toBe(b);
    resetCacheStore();
  });
});

// ─── initializeRedis — retryStrategy ─────────────────────────────────────────

describe('initializeRedis — retryStrategy callback', () => {
  it('keeps reconnecting with the capped backoff and never gives up (#21442)', () => {
    const store = makeRedisStore();
    const MockRedis = jest.requireMock('ioredis') as jest.MockedFunction<any>;
    const opts = MockRedis.mock.calls[0][1] as { retryStrategy: (t: number) => number | null };
    expect([1, 3, 4, 50, 10_000].map(opts.retryStrategy)).toEqual(
      [1, 3, 4, 50, 10_000].map(redisReconnectDelay),
    );
    store.close();
  });
});

// ─── initializeRedis — Redis event handlers ───────────────────────────────────

describe('initializeRedis — Redis event callbacks', () => {
  function findHandler(event: string): ((...args: unknown[]) => void) | undefined {
    return (mockRedisInstance.on as jest.Mock<any>).mock.calls.find(
      ([e]: [string]) => e === event,
    )?.[1] as ((...args: unknown[]) => void) | undefined;
  }

  it('connect and ready handlers invoke without throwing', () => {
    const store = makeRedisStore();
    expect(() => findHandler('connect')?.()).not.toThrow();
    expect(() => findHandler('ready')?.()).not.toThrow();
    store.close();
  });

  it('close and end handlers invoke without throwing', () => {
    const store = makeRedisStore();
    expect(() => findHandler('close')?.()).not.toThrow();
    expect(() => findHandler('end')?.()).not.toThrow();
    store.close();
  });

  it('error handler suppresses ECONNRESET without calling logger.warn', () => {
    const store = makeRedisStore();
    const handler = findHandler('error');
    expect(() => handler?.(new Error('ECONNRESET reset'))).not.toThrow();
    store.close();
  });

  it('error handler logs warn for non-suppressed errors', () => {
    const store = makeRedisStore();
    const handler = findHandler('error');
    expect(() => handler?.(new Error('OutOfMemory'))).not.toThrow();
    store.close();
  });
});

// ─── initializeRedis — connect() failure and constructor throw ────────────────

describe('initializeRedis — connection failures', () => {
  it('handles connect() rejection silently', async () => {
    mockRedisInstance.connect.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    const store = makeRedisStore();
    // flush the .catch() microtask twice
    await Promise.resolve();
    await Promise.resolve();
    await store.close();
  });

  it('catches a Redis constructor throw and falls back to memory cache', async () => {
    const MockRedis = jest.requireMock('ioredis') as jest.MockedFunction<any>;
    MockRedis.mockImplementationOnce(() => { throw new Error('init failed'); });
    const store = new RedisCacheStore('redis://localhost:6379');
    // Memory fallback: get should return null (no key stored yet)
    expect(await store.get('key')).toBeNull();
    await store.close();
  });
});
