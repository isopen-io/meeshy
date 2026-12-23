export type SlotLimits = { readonly total: number; readonly perAccount: number; readonly maxWaiting: number };

export type PreviewSlots = {
  /** Rend `null` quand aucune place ne se libère avant `signal`, ou que l'attente est pleine. */
  readonly run: <T>(accountId: string, signal: AbortSignal, task: () => Promise<T>) => Promise<T | null>;
};

type Waiter = { readonly accountId: string; readonly start: () => void };

/** Une place globale ET une place par compte : un seul compte aux sites lents n'occupe pas toute la passerelle. */
export function createPreviewSlots(limits: SlotLimits): PreviewSlots {
  const running = new Map<string, number>();
  const waiting = new Set<Waiter>();
  const total = () => [...running.values()].reduce((sum, count) => sum + count, 0);
  const hasRoom = (accountId: string) => total() < limits.total && (running.get(accountId) ?? 0) < limits.perAccount;

  const take = (accountId: string) => running.set(accountId, (running.get(accountId) ?? 0) + 1);
  const give = (accountId: string) => {
    const left = (running.get(accountId) ?? 1) - 1;
    if (left > 0) running.set(accountId, left);
    else running.delete(accountId);
    for (const waiter of waiting) {
      if (!hasRoom(waiter.accountId)) continue;
      waiting.delete(waiter);
      take(waiter.accountId);
      waiter.start();
    }
  };

  const acquire = (accountId: string, signal: AbortSignal): Promise<boolean> => {
    if (signal.aborted) return Promise.resolve(false);
    if (hasRoom(accountId)) {
      take(accountId);
      return Promise.resolve(true);
    }
    if (waiting.size >= limits.maxWaiting) return Promise.resolve(false);
    return new Promise((resolve) => {
      const abandon = () => {
        if (waiting.delete(waiter)) resolve(false);
      };
      const waiter: Waiter = {
        accountId,
        start: () => {
          signal.removeEventListener('abort', abandon);
          resolve(true);
        },
      };
      waiting.add(waiter);
      signal.addEventListener('abort', abandon, { once: true });
    });
  };

  return {
    run: async (accountId, signal, task) => {
      if (!(await acquire(accountId, signal))) return null;
      try {
        return await task();
      } finally {
        give(accountId);
      }
    },
  };
}
