export type LockManagerLike = {
  request<T>(name: string, options: { readonly signal?: AbortSignal }, task: () => Promise<T>): Promise<T>;
};

export type Exclusive = <T>(name: string, task: () => Promise<T>) => Promise<T>;

export const RENEWAL_LOCK_WAIT_MS = 10_000;

export const renewalLockName = (userId: string): string => `meeshy.session-renewal.u_${userId}`;

export function browserLocks(): LockManagerLike | undefined {
  const locks: unknown = typeof navigator === 'object' && navigator !== null ? Reflect.get(navigator, 'locks') : undefined;
  if (typeof locks !== 'object' || locks === null || typeof Reflect.get(locks, 'request') !== 'function') return undefined;
  const manager = locks as LockManager;
  return { request: (name, options, task) => manager.request(name, options, task) as Promise<Awaited<ReturnType<typeof task>>> };
}

export function exclusiveOver(locks: LockManagerLike | undefined, waitMs: number = RENEWAL_LOCK_WAIT_MS): Exclusive {
  if (locks === undefined) return (_name, task) => task();
  return async (name, task) => {
    const waiting = new AbortController();
    const timer = setTimeout(() => waiting.abort(), waitMs);
    let entered = false;
    const guarded = (): ReturnType<typeof task> => {
      entered = true;
      clearTimeout(timer);
      return task();
    };
    try {
      return await locks.request(name, { signal: waiting.signal }, guarded);
    } catch (error) {
      if (entered) throw error;
      return task();
    } finally {
      clearTimeout(timer);
    }
  };
}
