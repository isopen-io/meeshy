import type { Redis } from 'ioredis';
import { getCacheStore } from '../CacheStore';
import type { ConversationEntryDeparture } from './conversationEntryAdmission';
import { enhancedLogger } from '../../utils/logger-enhanced.js';

const logger = enhancedLogger.child({ module: 'SalonWithdrawalBacklog' });

/**
 * #20950 — une fermeture d'entrée de salon MANQUÉE, à rejouer.
 *
 * Une entrée démentie (adhésion qui lève, retrait concurrent) referme la ligne
 * `Participant` qu'elle vient d'écrire. Quand cette fermeture lève à son tour,
 * l'occupant reste actif dans un salon d'une communauté privée dont il n'a
 * jamais été membre — hors de portée de `reconcileCommunitySalons`, qui ne
 * relit que les ANCIENS membres. La passerelle sait ce qu'elle a raté : elle
 * l'écrit ici, et le balayage horaire le rejoue (`replayMissedSalonWithdrawals`).
 *
 * Ne garde que ce qu'il faut pour refaire la MÊME fermeture : la ligne, la
 * communauté et son créateur (pour relire l'appartenance), l'état d'avant et
 * l'empreinte de la porte démentie. Aucun nom, aucun e-mail, aucune présence.
 */
export type MissedSalonWithdrawal = {
  readonly participantId: string;
  readonly conversationId: string;
  readonly userId: string;
  readonly communityId: string;
  readonly createdBy: string;
  readonly now: Date;
  readonly withdrawTo?: Partial<ConversationEntryDeparture>;
  readonly wrote?: Readonly<Record<string, unknown>>;
};

export type SalonWithdrawalBacklog = {
  /** N'échoue jamais : une écriture perdue ici est la triple panne, journalisée. */
  record(missed: MissedSalonWithdrawal): Promise<void>;
  pending(limit: number): Promise<readonly MissedSalonWithdrawal[]>;
  settle(participantId: string): Promise<void>;
};

/** Le hachage Redis, un champ par ligne `Participant` : un second échec sur la même ligne remplace le premier. */
export const SALON_WITHDRAWAL_BACKLOG_KEY = 'salon-withdrawal:pending';

/** La part en mémoire est bornée : au-delà, la plus ancienne cède. */
export const SALON_WITHDRAWAL_MEMORY_CAP = 1000;

const DATE_COLUMNS = ['leftAt', 'deletedForMe', 'historyVisibleFrom', 'messageRequestAt'] as const;

/** Les seules colonnes d'arrivée que le rattrapage relit (l'empreinte de `restoreBefore`). */
const FINGERPRINT_COLUMNS = ['type', 'role', 'language', 'shareLinkId'] as const;

export function serializeMissedSalonWithdrawal(missed: MissedSalonWithdrawal): string {
  const wrote = missed.wrote
    ? Object.fromEntries(FINGERPRINT_COLUMNS.filter((key) => key in missed.wrote!).map((key) => [key, missed.wrote![key]]))
    : undefined;
  return JSON.stringify({ ...missed, now: missed.now.toISOString(), ...(wrote ? { wrote } : {}) });
}

function reviveDate(value: unknown): Date | null | undefined {
  if (value === null) return null;
  if (typeof value !== 'string') return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function reviveWithdrawTo(raw: unknown): Partial<ConversationEntryDeparture> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const source = raw as Record<string, unknown>;
  const dates = Object.fromEntries(
    DATE_COLUMNS.filter((key) => key in source).map((key) => [key, reviveDate(source[key])]),
  );
  return { ...source, ...dates } as Partial<ConversationEntryDeparture>;
}

const isId = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

export function parseMissedSalonWithdrawal(raw: string): MissedSalonWithdrawal | null {
  try {
    const value = JSON.parse(raw) as Record<string, unknown>;
    const now = reviveDate(value.now);
    const ids = [value.participantId, value.conversationId, value.userId, value.communityId, value.createdBy];
    if (!now || !ids.every(isId)) return null;
    const withdrawTo = reviveWithdrawTo(value.withdrawTo);
    const wrote = value.wrote && typeof value.wrote === 'object' ? (value.wrote as Record<string, unknown>) : undefined;
    return {
      participantId: value.participantId as string,
      conversationId: value.conversationId as string,
      userId: value.userId as string,
      communityId: value.communityId as string,
      createdBy: value.createdBy as string,
      now,
      ...(withdrawTo ? { withdrawTo } : {}),
      ...(wrote ? { wrote } : {}),
    };
  } catch {
    return null;
  }
}

type BacklogRedis = Pick<Redis, 'hset' | 'hgetall' | 'hdel'>;

/**
 * Redis d'abord (un magasin DISTINCT de la base dont la fermeture vient de
 * lever), la mémoire du processus quand Redis manque ou refuse. `pending` lit
 * les deux : une entrée écrite en mémoire pendant une coupure Redis n'attend
 * pas que Redis tombe de nouveau pour être rejouée.
 */
export function createSalonWithdrawalBacklog(resolveRedis: () => BacklogRedis | null): SalonWithdrawalBacklog {
  const memory = new Map<string, string>();

  const remember = (participantId: string, payload: string): void => {
    memory.delete(participantId);
    memory.set(participantId, payload);
    if (memory.size > SALON_WITHDRAWAL_MEMORY_CAP) {
      const oldest = memory.keys().next().value;
      if (oldest !== undefined) memory.delete(oldest);
      logger.error('salon withdrawal backlog memory full, oldest entry dropped', { participantId: oldest });
    }
  };

  return {
    async record(missed) {
      const payload = serializeMissedSalonWithdrawal(missed);
      const redis = resolveRedis();
      if (redis) {
        try {
          await redis.hset(SALON_WITHDRAWAL_BACKLOG_KEY, missed.participantId, payload);
          return;
        } catch (error) {
          logger.warn('salon withdrawal backlog unreachable in Redis, kept in memory', { error });
        }
      }
      remember(missed.participantId, payload);
    },

    async pending(limit) {
      const redis = resolveRedis();
      let stored: Record<string, string> = {};
      if (redis) {
        try {
          stored = await redis.hgetall(SALON_WITHDRAWAL_BACKLOG_KEY);
        } catch (error) {
          logger.warn('salon withdrawal backlog unreadable in Redis', { error });
        }
      }
      const merged = new Map<string, string>([...Object.entries(stored), ...memory.entries()]);
      return [...merged.values()]
        .map(parseMissedSalonWithdrawal)
        .filter((missed): missed is MissedSalonWithdrawal => missed !== null)
        .slice(0, limit);
    },

    async settle(participantId) {
      memory.delete(participantId);
      const redis = resolveRedis();
      if (!redis) return;
      try {
        await redis.hdel(SALON_WITHDRAWAL_BACKLOG_KEY, participantId);
      } catch (error) {
        logger.warn('salon withdrawal backlog entry not settled in Redis, replayed again', { participantId, error });
      }
    },
  };
}

const defaultRedis = (): BacklogRedis | null =>
  process.env.REDIS_URL ? getCacheStore().getNativeClient() : null;

let backlog: SalonWithdrawalBacklog = createSalonWithdrawalBacklog(defaultRedis);

export function salonWithdrawalBacklog(): SalonWithdrawalBacklog {
  return backlog;
}

/** Témoins : un registre neuf, ou un double. Rend celui d'avant. */
export function useSalonWithdrawalBacklog(next: SalonWithdrawalBacklog): SalonWithdrawalBacklog {
  const previous = backlog;
  backlog = next;
  return previous;
}
