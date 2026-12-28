import type { FastifyRateLimitOptions, FastifyRateLimitStore, FastifyRateLimitStoreCtor } from '@fastify/rate-limit';
import type { Redis } from 'ioredis';
import { guardedTimeout } from '../utils/guarded-timer';
import { enhancedLogger } from '../utils/logger-enhanced';

type Verdict = { readonly current: number; readonly ttl: number };
type Answer = (error: Error | null, result?: Verdict) => void;
type CountingStore = {
  incr(key: string, callback: Answer, timeWindow: number, max: number): void;
  child(routeOptions: unknown): CountingStore;
};
type StoreOptions = FastifyRateLimitOptions & { continueExceeding?: boolean; exponentialBackoff?: boolean; cache?: number };

const RedisStore = require('@fastify/rate-limit/store/RedisStore') as new (c: unknown, e: unknown, redis: Redis) => CountingStore;
const LocalStore = require('@fastify/rate-limit/store/LocalStore') as new (c: unknown, e: unknown, cache?: number) => CountingStore;

export const SHARED_STORE_DEADLINE_MS = 100;
export const SHARED_STORE_PAUSE_MS = 5_000;

export function sharedThenLocalStore(redis: Redis): FastifyRateLimitStoreCtor {
  const health = { pausedUntil: 0 };
  class SharedThenLocalStore implements CountingStore {
    private readonly shared: CountingStore;
    private readonly local: CountingStore;
    constructor(options: StoreOptions, shared?: CountingStore) {
      this.shared = shared ?? new RedisStore(options.continueExceeding, options.exponentialBackoff, redis);
      this.local = new LocalStore(options.continueExceeding, options.exponentialBackoff, options.cache);
    }
    incr(key: string, callback: Answer, timeWindow: number, max: number): void {
      if (Date.now() < health.pausedUntil) {
        this.local.incr(key, callback, timeWindow, max);
        return;
      }
      let settled = false;
      const once = (answer: () => void): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        answer();
      };
      const fallBack = (): void => once(() => {
        health.pausedUntil = Date.now() + SHARED_STORE_PAUSE_MS;
        this.local.incr(key, callback, timeWindow, max);
      });
      const timer = guardedTimeout({ name: 'rate-limit-shared-store-deadline', afterMs: SHARED_STORE_DEADLINE_MS, logger: enhancedLogger, run: fallBack });
      this.shared.incr(key, (error, result) => (error ? fallBack() : once(() => callback(null, result))), timeWindow, max);
    }
    child(routeOptions: StoreOptions): CountingStore {
      return new SharedThenLocalStore(routeOptions, this.shared.child(routeOptions));
    }
  }
  return SharedThenLocalStore as unknown as FastifyRateLimitStoreCtor & (new (o: FastifyRateLimitOptions) => FastifyRateLimitStore);
}
