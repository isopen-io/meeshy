/**
 * LE RATTRAPAGE DES CONNAISSANCES AUTOMATIQUES NÉES SUR UNE DEMANDE (#14606) —
 * les passages écrits avant #14464 n'ont pas de `cause`, et la règle héritée
 * ne lit une Connaissance automatique que sur `origin: 'auto-acquaintance'`.
 * Une Connaissance automatique née sur une ligne `origin: 'request'` (demande
 * refusée, puis relèvement par le job hebdomadaire) n'est donc pas reconnue.
 *
 * La preuve, hors de la ligne, est le couple de notifications
 * `relation_acquaintance` créées au passage (`acquaintanceNotifier.ts`) : une
 * par destinataire de la paire, `metadata.origin: 'auto-acquaintance'`, à
 * l'instant du passage. Sans cette preuve, la ligne reste intacte : une
 * Connaissance acceptée a la même forme, et retirer un consentement ne se
 * déduit jamais de l'`origin` seule.
 *
 * - `dryRun` compte sans rien écrire. Rejoué, il ne change plus rien : les
 *   passages déjà causés ne sont plus candidats.
 * - L'écriture porte les accords LUS dans son `where` (garde optimiste, comme
 *   `compactUserRelationTransitions`) : une ligne dont les accords ont bougé
 *   depuis la lecture rend `count = 0` et est relue fraîche puis recomputée ;
 *   jamais d'écrasement aveugle. Un `set` refusé par Prisma remonte : le lot
 *   s'arrête, rien n'est écrit à moitié.
 *
 * À jouer sur le staging ; en production SEULEMENT avec le feu vert du porteur
 * et une sauvegarde vérifiée (#9223), et AVANT toute compaction (#14405),
 * qui écrirait `cause: 'explicit'` sur ces passages.
 */
import type {
  StoredRelationTransition,
  UserRelationRow,
  WrittenTransition,
} from './userRelationWriter';

export type RequestOriginAutoAcquaintanceBackfillDb = {
  readonly userRelation: {
    findMany(args: {
      where: { origin: string; grantedByLow: string; grantedByHigh: string };
      orderBy: { id: 'asc' };
      take: number;
      cursor?: { id: string };
      skip?: number;
    }): PromiseLike<ReadonlyArray<UserRelationRow>>;
    findUnique(args: { where: { id: string } }): PromiseLike<UserRelationRow | null>;
    updateMany(args: {
      where: { id: string; grantedByLow?: string | null; grantedByHigh?: string | null };
      data: { transitions: { set: WrittenTransition[] } };
    }): PromiseLike<{ count: number }>;
  };
  readonly notification: {
    findMany(args: {
      where: { userId: { in: string[] }; type: string };
    }): PromiseLike<ReadonlyArray<unknown>>;
  };
};

export type RequestOriginAutoAcquaintanceBackfillOptions = {
  readonly dryRun: boolean;
  readonly batchSize?: number;
};

export type RequestOriginAutoAcquaintanceBackfillReport = {
  readonly candidates: number;
  readonly proved: number;
  readonly unproven: number;
  readonly stamped: number;
};

const DEFAULT_BATCH = 200;
const MAX_ATTEMPTS = 4;
const NOTIFICATION_TYPE = 'relation_acquaintance';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isUncaused = (passage: StoredRelationTransition): boolean => typeof passage.cause !== 'string';

const isCandidate = (row: UserRelationRow): boolean =>
  row.origin === 'request' &&
  row.grantedByLow === 'ACQUAINTANCE' &&
  row.grantedByHigh === 'ACQUAINTANCE' &&
  (row.transitions ?? []).some((t) => isUncaused(t) && t.to === 'ACQUAINTANCE');

/**
 * Pose `cause: 'auto-acquaintance'` sur les deux seuls passages sans cause
 * d'une ligne `origin: 'request'` à `ACQUAINTANCE/ACQUAINTANCE`, si — et
 * seulement si — les deux notifications `relation_acquaintance` de la paire
 * prouvent le passage. Renvoie les passages à écrire, ou `null` : ligne non
 * candidate, preuve absente ou ambiguë.
 */
export function stampProvedAutoAcquaintancePassages(
  row: UserRelationRow,
  notifications: ReadonlyArray<unknown>,
): StoredRelationTransition[] | null {
  if (row.origin !== 'request' || row.grantedByLow !== 'ACQUAINTANCE' || row.grantedByHigh !== 'ACQUAINTANCE') {
    return null;
  }
  const transitions = row.transitions;
  if (!Array.isArray(transitions)) return null;

  const uncausedIndexes = transitions.flatMap((t, index) => (isUncaused(t) ? [index] : []));
  if (uncausedIndexes.length !== 2) return null;

  const [first, second] = uncausedIndexes.map((index) => transitions[index]);
  // Un passage par acteur, sans imposer l'ordre d'écriture.
  if (
    !(
      (first.actorId === row.userLowId && second.actorId === row.userHighId) ||
      (first.actorId === row.userHighId && second.actorId === row.userLowId)
    )
  ) {
    return null;
  }
  if (
    first.from !== 'PUBLIC' ||
    first.to !== 'ACQUAINTANCE' ||
    second.from !== 'PUBLIC' ||
    second.to !== 'ACQUAINTANCE' ||
    !(first.at instanceof Date) ||
    !(second.at instanceof Date) ||
    first.at.getTime() !== second.at.getTime()
  ) {
    return null;
  }
  const riseAt = first.at.getTime();

  // Derniers passages, par acteur : un passage causé postérieur à la montée
  // d'un des deux fait que l'estampillage ne rendrait pas la ligne
  // automatique (`isAutomaticAcquaintance` lit le dernier passage de chacun).
  for (const actorId of [row.userLowId, row.userHighId]) {
    let lastIndex = -1;
    transitions.forEach((t, index) => {
      if (t.actorId === actorId) lastIndex = index;
    });
    if (!uncausedIndexes.includes(lastIndex)) return null;
  }

  const next = transitions[Math.max(uncausedIndexes[0], uncausedIndexes[1]) + 1];
  if (next !== undefined && !(next.at instanceof Date)) return null;
  const nextAt = next?.at instanceof Date ? next.at.getTime() : null;

  // La preuve est PAR PAIRE : la requête ne filtre que sur le destinataire et
  // le type, donc un membre ayant eu une autre Connaissance automatique
  // ramène aussi ses notifications. On ne retient, avant d'exiger exactement
  // deux, que celles dont `metadata.userId` est l'autre membre de la paire ;
  // les autres sont ignorées, pas une ambiguïté.
  const pairNotifications = notifications.filter(
    (notification): notification is Record<string, unknown> => {
      if (!isRecord(notification) || typeof notification.userId !== 'string') return false;
      if (notification.userId !== row.userLowId && notification.userId !== row.userHighId) return false;
      if (!isRecord(notification.metadata)) return false;
      const otherId = notification.userId === row.userLowId ? row.userHighId : row.userLowId;
      return notification.metadata.userId === otherId;
    },
  );
  if (pairNotifications.length !== 2) return null;
  const recipients = new Set<string>();
  for (const notification of pairNotifications) {
    if (notification.type !== NOTIFICATION_TYPE) return null;
    if (typeof notification.userId !== 'string' || recipients.has(notification.userId)) return null;
    recipients.add(notification.userId);
    const otherId = notification.userId === row.userLowId ? row.userHighId : row.userLowId;
    if (!isRecord(notification.metadata)) return null;
    if (
      notification.metadata.origin !== 'auto-acquaintance' ||
      notification.metadata.relationLevel !== 'ACQUAINTANCE' ||
      notification.metadata.userId !== otherId
    ) {
      return null;
    }
    if (!(notification.createdAt instanceof Date)) return null;
    const createdAt = notification.createdAt.getTime();
    if (createdAt < riseAt || (nextAt !== null && createdAt >= nextAt)) return null;
  }
  if (recipients.size !== 2) return null;

  return transitions.map((t, index) => (uncausedIndexes.includes(index) ? { ...t, cause: 'auto-acquaintance' } : t));
}

type RowOutcome = 'proved' | 'stamped' | 'unproven' | 'skipped';

const settleRow = async (
  db: RequestOriginAutoAcquaintanceBackfillDb,
  initial: UserRelationRow,
  dryRun: boolean,
): Promise<RowOutcome> => {
  let current = initial;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    if (!isCandidate(current)) return attempt === 0 ? 'skipped' : 'unproven';
    // Pas de filtre sur `metadata.userId` en requête : Prisma/Mongo ne descend
    // pas dans un champ Json par `path`. La restriction à la paire se fait
    // après lecture, dans `stampProvedAutoAcquaintancePassages`.
    const notifications = await db.notification.findMany({
      where: { userId: { in: [current.userLowId, current.userHighId] }, type: NOTIFICATION_TYPE },
    });
    const stamped = stampProvedAutoAcquaintancePassages(current, notifications);
    if (stamped === null) return 'unproven';
    if (dryRun) return 'proved';
    const { count } = await db.userRelation.updateMany({
      where: { id: current.id, grantedByLow: current.grantedByLow, grantedByHigh: current.grantedByHigh },
      data: { transitions: { set: stamped as WrittenTransition[] } },
    });
    if (count > 0) return 'stamped';
    const fresh = await db.userRelation.findUnique({ where: { id: current.id } });
    if (!fresh) return 'unproven';
    current = fresh;
  }
  throw new Error('backfillRequestOriginAutoAcquaintances: la ligne change sans cesse, abandon après plusieurs reprises');
};

export async function backfillRequestOriginAutoAcquaintances(
  db: RequestOriginAutoAcquaintanceBackfillDb,
  options: RequestOriginAutoAcquaintanceBackfillOptions,
): Promise<RequestOriginAutoAcquaintanceBackfillReport> {
  const take = options.batchSize ?? DEFAULT_BATCH;
  let report: RequestOriginAutoAcquaintanceBackfillReport = { candidates: 0, proved: 0, unproven: 0, stamped: 0 };
  let cursor: string | null = null;
  for (;;) {
    const rows = await db.userRelation.findMany({
      where: { origin: 'request', grantedByLow: 'ACQUAINTANCE', grantedByHigh: 'ACQUAINTANCE' },
      orderBy: { id: 'asc' },
      take,
      ...(cursor === null ? {} : { cursor: { id: cursor }, skip: 1 }),
    });
    for (const row of rows) {
      const outcome = await settleRow(db, row, options.dryRun);
      if (outcome === 'skipped') continue;
      report = {
        candidates: report.candidates + 1,
        proved: report.proved + (outcome === 'proved' || outcome === 'stamped' ? 1 : 0),
        unproven: report.unproven + (outcome === 'unproven' ? 1 : 0),
        stamped: report.stamped + (outcome === 'stamped' ? 1 : 0),
      };
    }
    if (rows.length < take) return report;
    cursor = rows[rows.length - 1].id;
  }
}
