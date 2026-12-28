/**
 * LE REGISTRE des comptes qu'un balayage relit (un SOS en cours, une alerte encore due) : un ENSEMBLE Redis de
 * pseudonymes (HMAC) — jamais `KEYS`, et rien dans Redis ne dit en clair QUI est concerné — et une clé scellée par
 * compte, qui permet au balayage de le retrouver. Un pseudonyme dont la clé a expiré ou ne s'ouvre pas sort seul de
 * l'ensemble.
 */
import { openSecret, sealedPseudonym, sealSecret } from '../../utils/secret-at-rest';
import type { BatteryCache } from '../battery/batteryStore';

export type SealedRegister = {
  readonly add: (cache: BatteryCache, userId: string, ttlSeconds: number) => Promise<void>;
  readonly remove: (cache: BatteryCache, userId: string) => Promise<void>;
  readonly users: (cache: BatteryCache) => Promise<readonly string[]>;
  /** Parmi `userIds`, ceux qui y figurent — sans ouvrir une seule clé. */
  readonly among: (cache: BatteryCache, userIds: readonly string[]) => Promise<readonly string[]>;
};

export function sealedRegister(names: {
  readonly setKey: string;
  readonly whoPrefix: string;
  readonly whoContext: string;
  /** L'usage du pseudonyme (`sealedPseudonym`) : deux registres ne partagent jamais un nom. */
  readonly purpose: string;
}): SealedRegister {
  const { setKey, whoPrefix, whoContext, purpose } = names;
  const nameOf = (userId: string): string => sealedPseudonym(purpose, userId);
  const whoKey = (name: string): string => `${whoPrefix}${name}`;
  const userOf = async (cache: BatteryCache, name: string): Promise<string | null> => {
    const sealed = await cache.get(whoKey(name));
    if (sealed === null) return null;
    try {
      return openSecret(sealed, whoContext);
    } catch {
      return null;
    }
  };
  return {
    add: async (cache, userId, ttlSeconds) => {
      await cache.set(whoKey(nameOf(userId)), sealSecret(userId.toLowerCase(), whoContext), ttlSeconds);
      await cache.addMember(setKey, nameOf(userId));
    },
    remove: async (cache, userId) => {
      await cache.del(whoKey(nameOf(userId)));
      await cache.removeMember(setKey, nameOf(userId));
    },
    users: async (cache) => {
      const resolved = await Promise.all((await cache.members(setKey)).map(async (name) => ({ name, userId: await userOf(cache, name) })));
      await Promise.all(resolved.filter((entry) => entry.userId === null).map((entry) => cache.removeMember(setKey, entry.name)));
      return resolved.flatMap((entry) => (entry.userId === null ? [] : [entry.userId]));
    },
    among: async (cache, userIds) => {
      const present = new Set(await cache.members(setKey));
      return userIds.filter((userId) => present.has(nameOf(userId)));
    },
  };
}
