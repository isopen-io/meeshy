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
type MissedWithdrawalCommon = {
  readonly participantId: string;
  readonly conversationId: string;
  readonly now: Date;
  readonly withdrawTo?: Partial<ConversationEntryDeparture>;
  readonly wrote?: Readonly<Record<string, unknown>>;
};

/** La garde d'un salon de communauté (#20950) : la forme d'avant #23697, écrite sans clé `guard`. */
type SalonGuarded = MissedWithdrawalCommon & {
  readonly guard?: typeof COMMUNITY_SALON_GUARD;
  readonly userId: string;
  readonly communityId: string;
  readonly createdBy: string;
};

/**
 * #23697 — la garde d'une levée de bannissement dans un fil CLOS : la ligne
 * rendue par la levée devait se refermer, la fermeture a levé. Le rejeu relit
 * la conversation, et ne referme que si elle est TOUJOURS close. `userId` est
 * nul pour un participant anonyme (aucune room de compte à prévenir).
 */
type ClosedConversationGuarded = MissedWithdrawalCommon & {
  readonly guard: typeof CONVERSATION_CLOSED_GUARD;
  readonly userId: string | null;
  /** La clôture que la levée a vue ; absente si la conversation était introuvable ou illisible. */
  readonly closure?: { readonly closedAt: Date | null };
  readonly communityId?: undefined;
  readonly createdBy?: undefined;
};

export const CONVERSATION_CLOSED_GUARD = 'conversation-closed';
export const COMMUNITY_SALON_GUARD = 'community-salon';

export type MissedSalonWithdrawal = SalonGuarded | ClosedConversationGuarded;

/**
 * Ce que le registre relit : l'entrée, sa forme EXACTE pour la solder sans
 * effacer une réinscription, et le champ où elle a été LUE (#23755).
 */
export type PendingSalonWithdrawal = MissedSalonWithdrawal & { readonly raw: string; readonly field: string };

/** Ce qu'il faut pour solder ou compter une entrée lue ; sans `field`, la ligne nue (la forme d'avant #23755). */
export type BacklogEntryRef = Pick<PendingSalonWithdrawal, 'participantId' | 'raw'> & { readonly field?: string };

/**
 * #23755 — le champ d'une entrée : la ligne pour la garde de salon (le champ
 * d'avant, que lit encore une passerelle antérieure), la ligne suffixée de sa
 * garde pour une conversation close. Deux gardes d'une même ligne coexistent ;
 * un second échec sous la MÊME garde remplace le premier.
 */
export function backlogFieldOf(missed: MissedSalonWithdrawal): string {
  return missed.guard === CONVERSATION_CLOSED_GUARD
    ? `${missed.participantId}:${CONVERSATION_CLOSED_GUARD}`
    : missed.participantId;
}

const fieldOfRef = (entry: BacklogEntryRef): string => entry.field ?? entry.participantId;

export type SalonWithdrawalBacklog = {
  /** N'échoue jamais : une écriture perdue ici est la triple panne, journalisée. */
  record(missed: MissedSalonWithdrawal): Promise<void>;
  pending(limit: number, now: Date): Promise<readonly PendingSalonWithdrawal[]>;
  /** Solde l'entrée seulement si elle n'a pas été réinscrite depuis sa lecture (`raw`). */
  settle(entry: BacklogEntryRef): Promise<void>;
  /** Une passe à la fois, toutes instances confondues ; `true` si cette passe a la main. */
  claimPass(seconds: number): Promise<boolean>;
  /**
   * #21054 — l'entrée a été GARDÉE par cette passe : compte la tentative, rend
   * le total. Ne compte que l'entrée LUE (`raw`) : soldée ou réinscrite dans la
   * fenêtre, elle n'hérite d'aucune tentative et ne laisse aucun compteur
   * orphelin. Redis en panne : le compteur tient en mémoire. N'échoue jamais.
   */
  noteKept(entry: BacklogEntryRef): Promise<number>;
};

/** Le hachage Redis, un champ par ligne `Participant` et par garde (`backlogFieldOf`). */
export const SALON_WITHDRAWAL_BACKLOG_KEY = 'salon-withdrawal:pending';

/**
 * #21054 — les passes qui ont GARDÉ chaque entrée (relecture ou fermeture en
 * panne), un champ par ligne `Participant`, un entier et rien d'autre.
 */
export const SALON_WITHDRAWAL_ATTEMPTS_KEY = 'salon-withdrawal:attempts';

/**
 * Un jour de passes horaires : au-delà, l'entrée qui reste gardée est une
 * panne qui dure, pas un accroc — le rejeu l'écrit en erreur à chaque passe.
 */
export const SALON_WITHDRAWAL_STARVING_PASSES = 24;

/** La part en mémoire est bornée : au-delà, la plus ancienne cède. */
export const SALON_WITHDRAWAL_MEMORY_CAP = 1000;

/**
 * Une entrée plus vieille que sept jours n'est plus rejouée : la décision
 * qu'elle porte a été prise sur un état qui a eu le temps de changer cent
 * fois, et le registre ne garde rien indéfiniment.
 *
 * #21054 — la rétention se tient ENTRÉE PAR ENTRÉE (`pending` solde et
 * journalise ce qui a passé l'âge), jamais par une expiration du hachage : la
 * production tourne Redis en `volatile-lru`, qui n'évince QUE les clés portant
 * une expiration. Un hachage qui expire est un registre qu'une pression
 * mémoire efface en entier, sans trace. Sans expiration, il disparaît de
 * lui-même quand le rejeu en solde le dernier champ.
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
  const guard = missed.guard === CONVERSATION_CLOSED_GUARD
    ? {
      guard: missed.guard,
      userId: missed.userId,
      ...(missed.closure ? { closure: { closedAt: missed.closure.closedAt?.toISOString() ?? null } } : {}),
    }
    : { userId: missed.userId, communityId: missed.communityId, createdBy: missed.createdBy };
  return JSON.stringify({
    participantId: missed.participantId,
    conversationId: missed.conversationId,
    ...guard,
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

/** `undefined` : aucune clôture inscrite ; `null` : une clôture illisible (l'entrée l'est alors aussi). */
function reviveClosure(raw: unknown): { closedAt: Date | null } | null | undefined {
  if (raw === undefined) return undefined;
  if (!raw || typeof raw !== 'object') return null;
  const closedAt = reviveDate((raw as Record<string, unknown>).closedAt);
  return closedAt === undefined ? null : { closedAt };
}

export function parseMissedSalonWithdrawal(raw: string): MissedSalonWithdrawal | null {
  try {
    const value = JSON.parse(raw) as Record<string, unknown>;
    const now = reviveDate(value.now);
    if (!now || !isId(value.participantId) || !isId(value.conversationId)) return null;
    const withdrawTo = reviveWithdrawTo(value.withdrawTo);
    const wrote = value.wrote && typeof value.wrote === 'object' ? (value.wrote as Record<string, unknown>) : undefined;
    const common = {
      participantId: value.participantId,
      conversationId: value.conversationId,
      now,
      ...(withdrawTo ? { withdrawTo } : {}),
      ...(wrote ? { wrote } : {}),
    };
    if (value.guard === CONVERSATION_CLOSED_GUARD) {
      if (value.userId !== null && !isId(value.userId)) return null;
      const closure = reviveClosure(value.closure);
      if (closure === null) return null;
      return { guard: CONVERSATION_CLOSED_GUARD, userId: value.userId as string | null, ...(closure ? { closure } : {}), ...common };
    }
    // Une garde inconnue est illisible : un rejeu ne referme rien sur une règle qu'il ne sait pas relire.
    if (value.guard !== undefined && value.guard !== COMMUNITY_SALON_GUARD) return null;
    if (![value.userId, value.communityId, value.createdBy].every(isId)) return null;
    return {
      userId: value.userId as string,
      communityId: value.communityId as string,
      createdBy: value.createdBy as string,
      ...common,
    };
  } catch {
    return null;
  }
}

type BacklogRedis = Pick<Redis, 'hset' | 'hget' | 'hgetall' | 'hdel' | 'hincrby' | 'persist' | 'set'>;

/**
 * Un compteur dont l'entrée n'existe plus (solde dont le second `hdel` a levé,
 * passe qui a dépassé son verrou) n'expire jamais : la lecture le retire.
 */
async function purgeOrphanAttempts(
  redis: BacklogRedis,
  stored: Readonly<Record<string, string>>,
  attempts: Readonly<Record<string, string>>,
): Promise<void> {
  const orphans = Object.keys(attempts).filter((field) => !(field in stored));
  if (orphans.length === 0) return;
  await redis.hdel(SALON_WITHDRAWAL_ATTEMPTS_KEY, ...orphans).catch(() => 0);
}

const attemptsOf = (stored: Readonly<Record<string, string>>, field: string): number => {
  const value = Number(stored[field] ?? 0);
  return Number.isFinite(value) && value > 0 ? value : 0;
};

/**
 * Redis d'abord (un magasin DISTINCT de la base dont la fermeture vient de
 * lever), la mémoire du processus quand Redis manque ou refuse. `pending` lit
 * les deux : une entrée écrite en mémoire pendant une coupure Redis n'attend
 * pas que Redis tombe de nouveau pour être rejouée.
 */
export function createSalonWithdrawalBacklog(resolveRedis: () => BacklogRedis | null): SalonWithdrawalBacklog {
  const memory = new Map<string, string>();
  const memoryAttempts = new Map<string, number>();

  const remember = (field: string, payload: string): void => {
    memory.delete(field);
    memory.set(field, payload);
    if (memory.size > SALON_WITHDRAWAL_MEMORY_CAP) {
      const oldest = memory.keys().next().value;
      if (oldest !== undefined) {
        memory.delete(oldest);
        memoryAttempts.delete(oldest);
      }
      logger.error('salon withdrawal backlog memory full, oldest entry dropped', { field: oldest });
    }
  };

  const backlog: SalonWithdrawalBacklog = {
    async record(missed) {
      const payload = serializeMissedSalonWithdrawal(missed);
      const field = backlogFieldOf(missed);
      memoryAttempts.delete(field);
      const redis = resolveRedis();
      if (redis) {
        try {
          await redis.hset(SALON_WITHDRAWAL_BACKLOG_KEY, field, payload);
          // Une nouvelle décision sous cette garde : ses tentatives repartent de zéro.
          await redis.hdel(SALON_WITHDRAWAL_ATTEMPTS_KEY, field).catch(() => 0);
          // Le hachage écrit avant #21054 portait une expiration : la retirer le rend inévinçable.
          await redis.persist(SALON_WITHDRAWAL_BACKLOG_KEY).catch(() => 0);
          return;
        } catch (error) {
          logger.warn('salon withdrawal backlog unreachable in Redis, kept in memory', { error });
        }
      }
      remember(field, payload);
    },

    async pending(limit, now) {
      const redis = resolveRedis();
      let stored: Record<string, string> = {};
      let attempts: Record<string, string> = {};
      if (redis) {
        try {
          stored = await redis.hgetall(SALON_WITHDRAWAL_BACKLOG_KEY);
        } catch (error) {
          logger.warn('salon withdrawal backlog unreadable in Redis', { error });
        }
        attempts = await redis.hgetall(SALON_WITHDRAWAL_ATTEMPTS_KEY).catch(() => ({}));
        await purgeOrphanAttempts(redis, stored, attempts);
        // Un hachage écrit avant #21054 garde son expiration jusqu'ici : chaque passe la retire.
        if (Object.keys(stored).length > 0) await redis.persist(SALON_WITHDRAWAL_BACKLOG_KEY).catch(() => 0);
      }
      const triesOf = (field: string): number =>
        Math.max(attemptsOf(attempts, field), memoryAttempts.get(field) ?? 0);
      if (memory.size > 0) logger.warn('salon withdrawal backlog holds entries in process memory only', { count: memory.size });
      const oldest = now.getTime() - SALON_WITHDRAWAL_RETENTION_SECONDS * 1000;
      const entries = [...new Map<string, string>([...Object.entries(stored), ...memory.entries()]).entries()]
        .map(([field, raw]) => ({ field, raw, missed: parseMissedSalonWithdrawal(raw) }));
      const unreadable = entries.filter(({ missed }) => missed === null).length;
      // Une garde inconnue (passerelle plus ancienne ou plus récente) n'est ni rejouée ni soldée : elle se DIT.
      if (unreadable > 0) logger.error('missed withdrawal entries unreadable by this gateway, left for a gateway that reads them', { count: unreadable });
      const expired = entries.filter(({ missed }) => missed !== null && missed.now.getTime() < oldest);
      for (const { field, missed } of expired) {
        logger.error('missed salon withdrawal abandoned after the retention window, never closed', {
          participantId: missed!.participantId,
          conversationId: missed!.conversationId,
          attempts: triesOf(field),
        });
      }
      await Promise.all(expired.map(({ field, raw, missed }) => backlog.settle({ participantId: missed!.participantId, raw, field })));
      // La famine : un lot plein d'entrées qui restent gardées repousserait à jamais
      // les neuves. Les moins tentées d'abord, puis les plus anciennes.
      return entries
        .filter((entry): entry is { field: string; raw: string; missed: MissedSalonWithdrawal } =>
          entry.missed !== null && entry.missed.now.getTime() >= oldest)
        .sort((a, b) => triesOf(a.field) - triesOf(b.field) || a.missed.now.getTime() - b.missed.now.getTime())
        .slice(0, limit)
        .map(({ field, raw, missed }) => ({ ...missed, raw, field }));
    },

    async settle(entry) {
      const { participantId, raw } = entry;
      const field = fieldOfRef(entry);
      if (memory.get(field) === raw) {
        memory.delete(field);
        memoryAttempts.delete(field);
      }
      const redis = resolveRedis();
      if (!redis) return;
      try {
        if ((await redis.hget(SALON_WITHDRAWAL_BACKLOG_KEY, field)) !== raw) return;
        await redis.hdel(SALON_WITHDRAWAL_BACKLOG_KEY, field);
        memoryAttempts.delete(field);
        await redis.hdel(SALON_WITHDRAWAL_ATTEMPTS_KEY, field).catch(() => 0);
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

    async noteKept(entry) {
      const { participantId, raw } = entry;
      const field = fieldOfRef(entry);
      const redis = resolveRedis();
      if (memory.has(field)) {
        if (memory.get(field) !== raw) return 0;
      } else if (redis) {
        try {
          if ((await redis.hget(SALON_WITHDRAWAL_BACKLOG_KEY, field)) !== raw) return 0;
          return await redis.hincrby(SALON_WITHDRAWAL_ATTEMPTS_KEY, field, 1);
        } catch (error) {
          logger.warn('salon withdrawal attempts not counted in Redis, counted in memory', { participantId, error });
        }
      }
      const next = (memoryAttempts.get(field) ?? 0) + 1;
      memoryAttempts.set(field, next);
      return next;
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
