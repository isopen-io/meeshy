import type { Redis } from 'ioredis';
import { getCacheStore } from '../CacheStore';
import { enhancedLogger } from '../../utils/logger-enhanced';

const log = enhancedLogger.child({ module: 'AchievementAnnounceBacklog' });

/** Un hachage, un champ par succès. Sans expiration : Redis tourne en `volatile-lru`, qui n'évince que ce qui expire. */
export const ANNOUNCE_BACKLOG_KEY = 'achievement:announce-due';
const MEMORY_CAP = 1_000;

/** Une annonce de succès qui n'est pas partie. `family` : l'identifiant rendu par `familyId`. `since` : l'instant du geste. */
export type DueAnnouncement = { readonly userId: string; readonly family: string; readonly tier: number; readonly since: number };

export type AnnounceBacklog = {
  /** Ne lève jamais : Redis d'abord, la mémoire du processus quand il manque ou refuse. */
  record(due: DueAnnouncement): Promise<void>;
  pending(): Promise<readonly DueAnnouncement[]>;
  settle(due: DueAnnouncement): Promise<void>;
};

type BacklogRedis = Pick<Redis, 'hset' | 'hvals' | 'hdel'>;

const fieldOf = ({ userId, family, tier }: DueAnnouncement): string => `${userId}:${family}:${tier}`;

function readDue(raw: string): DueAnnouncement | null {
  try {
    const { userId, family, tier, since } = JSON.parse(raw) as Partial<Record<keyof DueAnnouncement, unknown>>;
    if (typeof userId !== 'string' || typeof family !== 'string' || typeof tier !== 'number' || typeof since !== 'number') return null;
    return { userId, family, tier, since };
  } catch {
    return null;
  }
}

export function createAnnounceBacklog(resolveRedis: () => BacklogRedis | null): AnnounceBacklog {
  const memory = new Map<string, DueAnnouncement>();
  const remember = (due: DueAnnouncement): void => {
    memory.set(fieldOf(due), due);
    const [oldest] = memory.keys();
    if (memory.size > MEMORY_CAP && oldest !== undefined) memory.delete(oldest);
  };
  const stored = async (): Promise<readonly DueAnnouncement[]> => {
    const values = await resolveRedis()?.hvals(ANNOUNCE_BACKLOG_KEY).catch((error: unknown) => {
      log.warn('due achievement announcements unreadable in Redis, left for the next pass', { error });
      return [];
    });
    return (values ?? []).map(readDue).filter((due): due is DueAnnouncement => due !== null);
  };

  return {
    async record(due) {
      const redis = resolveRedis();
      if (redis === null) return remember(due);
      await redis.hset(ANNOUNCE_BACKLOG_KEY, fieldOf(due), JSON.stringify(due)).catch((error: unknown) => {
        log.warn('due achievement announcement kept in memory, Redis refused it', { error });
        remember(due);
      });
    },
    async pending() {
      return [...new Map([...(await stored()), ...memory.values()].map((due) => [fieldOf(due), due])).values()];
    },
    async settle(due) {
      memory.delete(fieldOf(due));
      await resolveRedis()?.hdel(ANNOUNCE_BACKLOG_KEY, fieldOf(due)).catch((error: unknown) => {
        log.warn('due achievement announcement not settled in Redis, read again at the next pass', { error });
      });
    },
  };
}

let current: AnnounceBacklog = createAnnounceBacklog(() => (process.env.REDIS_URL ? getCacheStore().getNativeClient() : null));

export const announceBacklog = (): AnnounceBacklog => current;

/** Témoins : un registre neuf à la place de celui du processus. */
export function useAnnounceBacklog(next: AnnounceBacklog): void {
  current = next;
}
