import type { Redis } from 'ioredis';
import { AGENT_ASSISTANT_DAILY_LIMIT } from '@meeshy/shared/types/agent-assistant';
import { consumeBudget } from '../../utils/redis-budget';

/**
 * Les questions du jour (UTC), par personne (#24284). Redis compte pour toutes les
 * passerelles ; ce processus compte aussi, et le plus haut des deux décide : un Redis muet
 * ne rend pas le quota infini.
 */
export type AssistantQuota = {
  /** Prend une question ; `false` si la personne n'en a plus (rien n'est alors pris). */
  spend(userId: string): Promise<boolean>;
  /** Rend la question prise : l'agent n'a pas pu répondre. */
  giveBack(userId: string): Promise<void>;
  remaining(userId: string): Promise<number>;
};

type QuotaRedis = Pick<Redis, 'multi' | 'get'>;

const KEY_TTL_SECONDS = 2 * 24 * 60 * 60;
const LOCAL_PEOPLE_MAX = 20_000;

export function assistantQuota({
  redis,
  now = () => new Date(),
  limit = AGENT_ASSISTANT_DAILY_LIMIT,
  report,
}: {
  readonly redis: QuotaRedis | null;
  readonly now?: () => Date;
  readonly limit?: number;
  readonly report: (message: string, error: unknown) => void;
}): AssistantQuota {
  const local = new Map<string, number>();

  const keyOf = (userId: string): string => `agent:assistant:asked:${now().toISOString().slice(0, 10)}:${userId}`;

  const countHere = (key: string, by: number): number => {
    const total = Math.max(0, (local.get(key) ?? 0) + by);
    local.delete(key);
    local.set(key, total);
    const oldest = local.size > LOCAL_PEOPLE_MAX ? local.keys().next().value : undefined;
    if (oldest !== undefined) local.delete(oldest);
    return total;
  };

  const countShared = async (key: string, by: number): Promise<number | null> => {
    if (!redis) return null;
    try {
      return await consumeBudget(redis, key, by, KEY_TTL_SECONDS);
    } catch (error) {
      report('agent quota: shared counter unreachable, this process counts alone', error);
      return null;
    }
  };

  const count = async (key: string, by: number): Promise<number> => {
    const here = countHere(key, by);
    return Math.max(here, (await countShared(key, by)) ?? 0);
  };

  const sharedUse = async (key: string): Promise<number> => {
    if (!redis) return 0;
    try {
      return Number.parseInt((await redis.get(key)) ?? '0', 10) || 0;
    } catch (error) {
      report('agent quota: shared counter unreadable', error);
      return 0;
    }
  };

  return {
    spend: async (userId) => {
      const key = keyOf(userId);
      if ((await count(key, 1)) <= limit) return true;
      await count(key, -1);
      return false;
    },
    giveBack: async (userId) => {
      await count(keyOf(userId), -1);
    },
    remaining: async (userId) => {
      const key = keyOf(userId);
      return Math.max(0, limit - Math.max(local.get(key) ?? 0, await sharedUse(key)));
    },
  };
}
