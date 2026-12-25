/**
 * Le cache en mémoire des témoins de la batterie (#14147) : `get`, `set` avec durée de vie,
 * `del`, `setnx` atomique et un ENSEMBLE (`addMember` / `removeMember` / `members`) — ce que
 * `CacheStore` et son client Redis offrent en production. Jamais `KEYS`. Avec une horloge, une clé
 * dont la durée de vie est passée a disparu, comme dans Redis ; sans horloge, rien n'expire.
 */
export function batteryCacheInMemory(clock?: () => number) {
  const entries = new Map<string, { value: string; ttl?: number; until?: number }>();
  const sets = new Map<string, Set<string>>();
  const live = (key: string): string | null => {
    const entry = entries.get(key);
    if (clock && entry?.until !== undefined && entry.until <= clock()) entries.delete(key);
    return entries.get(key)?.value ?? null;
  };
  return {
    entries,
    sets,
    get: (key: string) => Promise.resolve(live(key)),
    getStrict: (key: string) => Promise.resolve(live(key)),
    set: (key: string, value: string, ttl?: number) => {
      entries.set(key, { value, ttl, ...(clock && ttl ? { until: clock() + ttl * 1000 } : {}) });
      return Promise.resolve();
    },
    del: (key: string) => {
      entries.delete(key);
      return Promise.resolve();
    },
    setnx: (key: string, value: string, ttl?: number) => {
      if (live(key) !== null) return Promise.resolve(false);
      entries.set(key, { value, ttl, ...(clock && ttl ? { until: clock() + ttl * 1000 } : {}) });
      return Promise.resolve(true);
    },
    addMember: (key: string, member: string) => {
      sets.set(key, new Set([...(sets.get(key) ?? []), member]));
      return Promise.resolve();
    },
    removeMember: (key: string, member: string) => {
      sets.get(key)?.delete(member);
      return Promise.resolve();
    },
    members: (key: string) => Promise.resolve([...(sets.get(key) ?? [])]),
  };
}
