/**
 * `message.aggregateRaw` de la recherche dans les traductions (#26457), pour un
 * double Prisma : chaque message traduit du jeu, du plus récent au plus ancien.
 *
 * Volontairement plus LARGE que la base : ni le mot, ni la suppression, ni le
 * plancher ne sont jugés ici. Ce que la route sert vient donc de sa relecture
 * gardée, et un témoin tombe si elle se met à servir les candidats tels quels.
 * L'agrégation elle-même se prouve sur un MongoDB réel
 * (`messages-search-translated-on-mongod.test.ts`).
 */
type Row = Readonly<Record<string, unknown>>;
type FirstMatch = { readonly createdAt: { readonly $lte: { readonly $date: string } }; readonly _id: { readonly $nin: ReadonlyArray<{ readonly $oid: string }> } };

const time = (row: Row): number => new Date(row.createdAt as Date).getTime();

export const translatedCandidates = (rows: readonly Row[]) =>
  async ({ pipeline }: { readonly pipeline: ReadonlyArray<Readonly<Record<string, unknown>>> }) => {
    const { createdAt, _id } = pipeline[0].$match as FirstMatch;
    const seen = new Set(_id.$nin.map(({ $oid }) => $oid));
    const limit = pipeline.flatMap((stage) => (typeof stage.$limit === 'number' ? [stage.$limit] : []))[0];
    return rows
      .filter((row) => Boolean(row.translations) && time(row) <= Date.parse(createdAt.$lte.$date) && !seen.has(String(row.id)))
      .sort((a, b) => time(b) - time(a))
      .slice(0, limit)
      .map((row) => ({ _id: { $oid: String(row.id) }, at: time(row) }));
  };
