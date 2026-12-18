/**
 * Le monde des témoins de « Tu es où ? » (#23174) : un cache partagé (demande scellée, fenêtre de
 * paire) et le magasin STRICT de la dernière position connue, en mémoire, sans TTL — ce que
 * `CacheStore` et le client Redis natif offrent en production.
 */
import type { LocationKnownKv } from '../../../../services/locationAsk/locationKnownStore';

export function locationAskCacheInMemory() {
  const entries = new Map<string, { value: string; ttl?: number }>();
  return {
    entries,
    get: (key: string) => Promise.resolve(entries.get(key)?.value ?? null),
    set: (key: string, value: string, ttl?: number) => {
      entries.set(key, { value, ttl });
      return Promise.resolve();
    },
    del: (key: string) => {
      entries.delete(key);
      return Promise.resolve();
    },
    setnx: (key: string, value: string, ttl?: number) => {
      if (entries.has(key)) return Promise.resolve(false);
      entries.set(key, { value, ttl });
      return Promise.resolve(true);
    },
  };
}

export function locationKnownInMemory(): LocationKnownKv & { readonly values: Map<string, string>; readonly sets: Map<string, Set<string>> } {
  const values = new Map<string, string>();
  const sets = new Map<string, Set<string>>();
  return {
    values,
    sets,
    get: async (key) => values.get(key) ?? null,
    mget: async (keys) => keys.map((key) => values.get(key) ?? null),
    set: async (key, value) => {
      values.set(key, value);
    },
    del: async (key) => {
      values.delete(key);
    },
    addMember: async (key, member) => {
      sets.set(key, new Set([...(sets.get(key) ?? []), member]));
    },
    removeMember: async (key, member) => {
      sets.get(key)?.delete(member);
    },
    members: async (key) => [...(sets.get(key) ?? [])],
  };
}
