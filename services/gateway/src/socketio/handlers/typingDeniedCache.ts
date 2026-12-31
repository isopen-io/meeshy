import { BoundedTtlCache } from '../../utils/bounded-cache.js';
import { pairAccessAmong, type PairAccessDb } from '../../services/relations/pairAccess';

/** Une pastille dure 15 s : trente secondes de verdict suffisent, et bornent la fraîcheur (blocage / baisse de niveau visible après jusqu'au TTL). */
const DENIED_CACHE_TTL_MS = 30_000;
const DENIED_CACHE_MAX_SIZE = 5_000;

/**
 * Le verdict par paire de `dm.typing` (#14478), mis en cache au-dessus de
 * `pairAccessAmong` : une rafale dans un salon peuplé ne relit pas niveaux et
 * blocages à chaque `typing:start`. Une lecture en échec lève et n'est pas
 * cachée — seule une lecture réussie est mémorisée.
 */
export class TypingDeniedCache {
  private readonly cache: BoundedTtlCache<string, boolean>;

  constructor(
    private readonly prisma: PairAccessDb,
    options: { readonly now?: () => number } = {},
  ) {
    this.cache = new BoundedTtlCache<string, boolean>({
      maxSize: DENIED_CACHE_MAX_SIZE,
      ttlMs: DENIED_CACHE_TTL_MS,
      now: options.now,
    });
  }

  async deniedAmong(typerId: string, viewerIds: readonly string[]): Promise<Set<string>> {
    const denied = new Set<string>();
    const misses: string[] = [];
    for (const viewerId of new Set(viewerIds)) {
      const cached = this.cache.get(`${typerId}:${viewerId}`);
      if (cached === undefined) misses.push(viewerId);
      else if (cached) denied.add(viewerId);
    }
    if (misses.length === 0) return denied;

    const verdicts = await pairAccessAmong(this.prisma, {
      feature: 'dm.typing',
      subjectId: typerId,
      otherIds: misses,
      subjectIs: 'target',
    });
    for (const viewerId of misses) {
      const isDenied = verdicts.get(viewerId)?.allowed !== true;
      this.cache.set(`${typerId}:${viewerId}`, isDenied);
      if (isDenied) denied.add(viewerId);
    }
    return denied;
  }

  evictExpired(): void {
    this.cache.evictExpired();
  }

  get size(): number {
    return this.cache.size;
  }
}
