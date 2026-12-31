/**
 * LE RATTRAPAGE DE COMPACTION DES HISTORIQUES (#14405) — les lignes écrites
 * avant la borne ne gardent plus que ce dont `isRelationDrop` et les lecteurs
 * de montées ont besoin, par la même fonction pure que l'écrivain.
 *
 * - Pagination par curseur d'identifiant : un lot ne relit jamais les précédents.
 * - `dryRun` compte sans rien écrire. Rejoué, il ne change plus rien : une ligne
 *   déjà compactée n'est pas réécrite.
 * - L'écriture porte les accords LUS dans son `where` (garde optimiste, comme
 *   `moveTo`) : une ligne dont les accords ont bougé depuis la lecture rend
 *   `count = 0` et est relue fraîche puis recomputée ; jamais d'écrasement
 *   aveugle. Un `set` refusé par Prisma remonte : le lot s'arrête, rien n'est
 *   écrit à moitié.
 *
 * À jouer sur le staging ; en production SEULEMENT avec le feu vert du porteur
 * et une sauvegarde vérifiée (#9223) — le rattrapage est irréversible : les
 * passages écartés sont perdus.
 */
import {
  compactRelationTransitions,
  type CompactedRelationTransition,
  type StoredRelationTransition,
  type UserRelationRow,
  type WrittenTransition,
} from './userRelationWriter';

export type CompactUserRelationTransitionsDb = {
  readonly userRelation: {
    findMany(args: {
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
};

export type CompactUserRelationTransitionsOptions = {
  readonly dryRun: boolean;
  readonly batchSize?: number;
};

export type CompactUserRelationTransitionsReport = {
  readonly scanned: number;
  readonly compacted: number;
  readonly alreadyCompacted: number;
};

const DEFAULT_BATCH = 200;
const MAX_ATTEMPTS = 4;

const sameAt = (a: Date | null | undefined, b: Date | null | undefined): boolean =>
  a instanceof Date && b instanceof Date ? a.getTime() === b.getTime() : a === b;

const sameTransitions = (
  original: ReadonlyArray<StoredRelationTransition>,
  compacted: ReadonlyArray<CompactedRelationTransition>,
): boolean =>
  original.length === compacted.length &&
  original.every(
    (t, index) =>
      (t.actorId ?? '') === compacted[index].actorId &&
      t.from === compacted[index].from &&
      t.to === compacted[index].to &&
      sameAt(t.at, compacted[index].at) &&
      t.cause === compacted[index].cause,
  );

type RowOutcome = 'compacted' | 'alreadyCompacted';

const settleRow = async (
  db: CompactUserRelationTransitionsDb,
  initial: UserRelationRow,
  dryRun: boolean,
): Promise<RowOutcome> => {
  let current = initial;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const original = current.transitions ?? [];
    const compacted = compactRelationTransitions(original, current.origin);
    if (sameTransitions(original, compacted)) return 'alreadyCompacted';
    if (dryRun) return 'compacted';
    const { count } = await db.userRelation.updateMany({
      where: { id: current.id, grantedByLow: current.grantedByLow, grantedByHigh: current.grantedByHigh },
      data: { transitions: { set: compacted as WrittenTransition[] } },
    });
    if (count > 0) return 'compacted';
    const fresh = await db.userRelation.findUnique({ where: { id: current.id } });
    if (!fresh) return 'alreadyCompacted';
    current = fresh;
  }
  throw new Error('compactUserRelationTransitions: la ligne change sans cesse, abandon après plusieurs reprises');
};

export async function compactUserRelationTransitions(
  db: CompactUserRelationTransitionsDb,
  options: CompactUserRelationTransitionsOptions,
): Promise<CompactUserRelationTransitionsReport> {
  const take = options.batchSize ?? DEFAULT_BATCH;
  let report: CompactUserRelationTransitionsReport = { scanned: 0, compacted: 0, alreadyCompacted: 0 };
  let cursor: string | null = null;
  for (;;) {
    const rows = await db.userRelation.findMany({
      orderBy: { id: 'asc' },
      take,
      ...(cursor === null ? {} : { cursor: { id: cursor }, skip: 1 }),
    });
    for (const row of rows) {
      const outcome = await settleRow(db, row, options.dryRun);
      report = {
        scanned: report.scanned + 1,
        compacted: report.compacted + (outcome === 'compacted' ? 1 : 0),
        alreadyCompacted: report.alreadyCompacted + (outcome === 'alreadyCompacted' ? 1 : 0),
      };
    }
    if (rows.length < take) return report;
    cursor = rows[rows.length - 1].id;
  }
}
