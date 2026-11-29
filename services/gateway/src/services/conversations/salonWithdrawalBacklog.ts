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

/** Ce que le registre relit : l'entrée, et sa forme EXACTE pour la solder sans effacer une réinscription. */
export type PendingSalonWithdrawal = MissedSalonWithdrawal & { readonly raw: string };

export type SalonWithdrawalBacklog = {
  /** N'échoue jamais : une écriture perdue ici est la triple panne, journalisée. */
  record(missed: MissedSalonWithdrawal): Promise<void>;
  pending(limit: number, now: Date): Promise<readonly PendingSalonWithdrawal[]>;
  /** Solde l'entrée seulement si elle n'a pas été réinscrite depuis sa lecture (`raw`). */
  settle(entry: Pick<PendingSalonWithdrawal, 'participantId' | 'raw'>): Promise<void>;
  /** Une passe à la fois, toutes instances confondues ; `true` si cette passe a la main. */
  claimPass(seconds: number): Promise<boolean>;
};

/** Le hachage Redis, un champ par ligne `Participant` : un second échec sur la même ligne remplace le premier. */
export const SALON_WITHDRAWAL_BACKLOG_KEY = 'salon-withdrawal:pending';

/** La part en mémoire est bornée : au-delà, la plus ancienne cède. */
export const SALON_WITHDRAWAL_MEMORY_CAP = 1000;

/**
 * Une entrée plus vieille que sept jours n'est plus rejouée : la décision
 * qu'elle porte a été prise sur un état qui a eu le temps de changer cent
 * fois, et le registre ne garde rien indéfiniment. Le hachage expire aussi.
 */
export const SALON_WITHDRAWAL_RETENTION_SECONDS = 7 * 24 * 60 * 60;

const PASS_LOCK_KEY = 'salon-withdrawal:replay-lock';

const DATE_COLUMNS = ['leftAt', 'deletedForMe', 'historyVisibleFrom', 'messageRequestAt'] as const;

/**
 * Les colonnes d'avant qui ne s'inscrivent pas : le nom et l'avatar (une donnée
 * personnelle dans un magasin tiers, qu'un renommage ou une suppression de
 * compte périme dans la fenêtre — le rejeu reposerait l'ancien nom sur une
 * ligne anonymisée) et l'identifiant du tiers d'une demande de message.
 */
const NOT_RECORDED = new Set(['displayName', 'avatar', 'messageRequestFromId']);

/** Les seules colonnes d'arrivée que le rattrapage relit (l'empreinte de `restoreBefore`). */
const FINGERPRINT_COLUMNS = ['type', 'role', 'language', 'shareLinkId'] as const;

export function serializeMissedSalonWithdrawal(missed: MissedSalonWithdrawal): string {
  const wrote = missed.wrote
    ? Object.fromEntries(FINGERPRINT_COLUMNS.filter((key) => key in missed.wrote!).map((key) => [key, missed.wrote![key]]))
    : undefined;
  const withdrawTo = missed.withdrawTo
    ? Object.fromEntries(Object.entries(missed.withdrawTo).filter(([key]) => !NOT_RECORDED.has(key)))
    : undefined;
  return JSON.stringify({
    participantId: missed.participantId,
    conversationId: missed.conversationId,
    userId: missed.userId,
    communityId: missed.communityId,
    createdBy: missed.createdBy,
    now: missed.now.toISOString(),
    ...(withdrawTo ? { withdrawTo } : {}),
    ...(wrote ? { wrote } : {}),
  });
}

function reviveDate(value: unknown): Date | null | undefined {
  if (value === null) return null;
  if (typeof value !== 'string') return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function reviveWithdrawTo(raw: unknown): Partial<ConversationEntryDeparture> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const source = Object.fromEntries(Object.entries(raw as Record<string, unknown>).filter(([key]) => !NOT_RECORDED.has(key)));
  const dates = DATE_COLUMNS.filter((key) => key in source).map((key) => [key, reviveDate(source[key])] as const);
  // Une date illisible : l'état d'avant entier est écarté, la fermeture retombe sur `leftAt = now`.
  if (dates.some(([, date]) => date === undefined)) return undefined;
  return { ...source, ...Object.fromEntries(dates) } as Partial<ConversationEntryDeparture>;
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

type BacklogRedis = Pick<Redis, 'hset' | 'hget' | 'hgetall' | 'hdel' | 'expire' | 'set'>;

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

  const backlog: SalonWithdrawalBacklog = {
    async record(missed) {
      const payload = serializeMissedSalonWithdrawal(missed);
      const redis = resolveRedis();
      if (redis) {
        try {
          await redis.hset(SALON_WITHDRAWAL_BACKLOG_KEY, missed.participantId, payload);
          await redis.expire(SALON_WITHDRAWAL_BACKLOG_KEY, SALON_WITHDRAWAL_RETENTION_SECONDS).catch(() => 0);
          return;
        } catch (error) {
          logger.warn('salon withdrawal backlog unreachable in Redis, kept in memory', { error });
        }
      }
      remember(missed.participantId, payload);
    },

    async pending(limit, now) {
      const redis = resolveRedis();
      let stored: Record<string, string> = {};
      if (redis) {
        try {
          stored = await redis.hgetall(SALON_WITHDRAWAL_BACKLOG_KEY);
        } catch (error) {
          logger.warn('salon withdrawal backlog unreadable in Redis', { error });
        }
      }
      if (memory.size > 0) logger.warn('salon withdrawal backlog holds entries in process memory only', { count: memory.size });
      const oldest = now.getTime() - SALON_WITHDRAWAL_RETENTION_SECONDS * 1000;
      const entries = [...new Map<string, string>([...Object.entries(stored), ...memory.entries()]).values()]
        .map((raw) => ({ raw, missed: parseMissedSalonWithdrawal(raw) }));
      const expired = entries.filter(({ missed }) => missed !== null && missed.now.getTime() < oldest);
      await Promise.all(expired.map(({ raw, missed }) => backlog.settle({ participantId: missed!.participantId, raw })));
      return entries
        .filter((entry): entry is { raw: string; missed: MissedSalonWithdrawal } => entry.missed !== null && entry.missed.now.getTime() >= oldest)
        .sort((a, b) => a.missed.now.getTime() - b.missed.now.getTime())
        .slice(0, limit)
        .map(({ raw, missed }) => ({ ...missed, raw }));
    },

    async settle({ participantId, raw }) {
      if (memory.get(participantId) === raw) memory.delete(participantId);
      const redis = resolveRedis();
      if (!redis) return;
      try {
        if ((await redis.hget(SALON_WITHDRAWAL_BACKLOG_KEY, participantId)) !== raw) return;
        await redis.hdel(SALON_WITHDRAWAL_BACKLOG_KEY, participantId);
      } catch (error) {
        logger.warn('salon withdrawal backlog entry not settled in Redis, replayed again', { participantId, error });
      }
    },

    async claimPass(seconds) {
      const redis = resolveRedis();
      if (!redis) return true;
      try {
        return (await redis.set(PASS_LOCK_KEY, '1', 'EX', seconds, 'NX')) === 'OK';
      } catch {
        return true;
      }
    },
  };
  return backlog;
}

const defaultRedis = (): BacklogRedis | null =>
  process.env.REDIS_URL ? getCacheStore().getNativeClient() : null;

let current: SalonWithdrawalBacklog = createSalonWithdrawalBacklog(defaultRedis);

export function salonWithdrawalBacklog(): SalonWithdrawalBacklog {
  return current;
}

/** Témoins : un registre neuf, ou un double. Rend celui d'avant. */
export function useSalonWithdrawalBacklog(next: SalonWithdrawalBacklog): SalonWithdrawalBacklog {
  const previous = current;
  current = next;
  return previous;
}
