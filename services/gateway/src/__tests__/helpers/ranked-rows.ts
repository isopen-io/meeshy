import type { RankedCount } from '../../routes/admin/ranking-pipelines';

type Aggregation = { readonly pipeline: readonly Readonly<Record<string, unknown>>[] };

/** Ce que MongoDB rend pour un classement : l'identifiant en étendu, le compte à côté. */
export const rankedRows = (counts: readonly RankedCount[]) => counts.map(([id, n]) => ({ _id: { $oid: id }, n }));

/** Un `aggregateRaw` qui répond `counts` aux classements (dernière étape : `$limit`) et laisse le reste à `other`. */
export const answeringRankings = (other: (args: Aggregation) => unknown, counts: readonly RankedCount[] = []) =>
  async (args: Aggregation): Promise<unknown> => (
    '$limit' in (args.pipeline.at(-1) ?? {}) ? rankedRows(counts) : other(args)
  );
