import type { Redis } from 'ioredis';
import { AGENT_ASSISTANT_DAILY_LIMIT } from '@meeshy/shared/types/agent-assistant';
import { consumeBudget } from '../../utils/redis-budget';

/**
 * Les questions du jour (UTC), par personne (#24284). Redis compte pour toutes les
 * passerelles ; ce processus compte aussi, et le plus haut des deux décide : un Redis muet
 * ne rend pas le quota infini.
 *
 * Une question sans réponse se rend à SON jour, et quelques fois par jour seulement : chaque
 * essai peut coûter chez le fournisseur, une panne n'ouvre donc pas un compte illimité.
 */
export type AskedQuestion = {
  readonly userId: string;
  readonly day: string;
  /** `false` : Redis ne l'a pas comptée, on ne la lui rend pas. */
  readonly shared: boolean;
};

export type AssistantQuota = {
  /** Prend une question ; `null` si la personne n'en a plus (rien n'est alors pris). */
  spend(userId: string): Promise<AskedQuestion | null>;
  /** Rend la question prise : l'agent n'a pas pu répondre. */
  giveBack(question: AskedQuestion): Promise<void>;
  remaining(userId: string): Promise<number>;
};

type QuotaRedis = Pick<Redis, 'multi' | 'get'>;

const KEY_TTL_SECONDS = 2 * 24 * 60 * 60;
const LOCAL_PEOPLE_MAX = 20_000;
const RETURNS_PER_DAY = 10;

export function assistantQuota({
  redis,
  now = () => new Date(),
  limit = AGENT_ASSISTANT_DAILY_LIMIT,
  returnsLimit = RETURNS_PER_DAY,
  report,
}: {
  readonly redis: QuotaRedis | null;
  readonly now?: () => Date;
  readonly limit?: number;
  readonly returnsLimit?: number;
  readonly report: (message: string, error: unknown) => void;
}): AssistantQuota {
  const local = new Map<string, number>();

  const today = (): string => now().toISOString().slice(0, 10);
  const askedKey = (day: string, userId: string): string => `agent:assistant:asked:${day}:${userId}`;
  const returnedKey = (day: string, userId: string): string => `agent:assistant:returned:${day}:${userId}`;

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

  const count = async (key: string): Promise<{ readonly total: number; readonly shared: boolean }> => {
    const here = countHere(key, 1);
    const everywhere = await countShared(key, 1);
    return { total: Math.max(here, everywhere ?? 0), shared: everywhere !== null };
  };

  const uncount = async (key: string, shared: boolean): Promise<void> => {
    countHere(key, -1);
    if (shared) await countShared(key, -1);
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
      const day = today();
      const { total, shared } = await count(askedKey(day, userId));
      if (total <= limit) return { userId, day, shared };
      await uncount(askedKey(day, userId), shared);
      return null;
    },
    giveBack: async ({ userId, day, shared }) => {
      if ((await count(returnedKey(day, userId))).total > returnsLimit) return;
      await uncount(askedKey(day, userId), shared);
    },
    remaining: async (userId) => {
      const key = askedKey(today(), userId);
      return Math.max(0, limit - Math.max(local.get(key) ?? 0, await sharedUse(key)));
    },
  };
}
