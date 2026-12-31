/**
 * `message.aggregateRaw` de la recherche dans les traductions (#26457), pour un
 * double Prisma : chaque message traduit du jeu, du plus récent au plus ancien.
 *
 * Volontairement plus LARGE que la base : ni le mot, ni la suppression, ni le
 * plancher ne sont jugés ici. Ce que la route sert vient donc de sa relecture
 * gardée, et un témoin tombe si elle se met à servir les candidats tels quels.
 * L'agrégation elle-même se prouve sur un MongoDB réel
 * (`messages-search-translated-on-mongod.test.ts`).
 *
 * L'autre agrégation de ces routes relève les bits de flamme que la liste de
 * `onlyDiscoverable` n'énumère pas (#26907) : elle ne parle d'aucun mot.
 */
type Row = Readonly<Record<string, unknown>>;
type FirstMatch = {
  readonly effectFlags?: { readonly $bitsAnySet: number; readonly $nin: readonly number[] };
  readonly createdAt: { readonly $lte: { readonly $date: string } };
  readonly $or?: readonly [unknown, { readonly _id: { readonly $lt: { readonly $oid: string } } }];
};

const time = (row: Row): number => new Date(row.createdAt as Date).getTime();

export const translatedCandidates = (rows: readonly Row[]) =>
  async ({ pipeline }: { readonly pipeline: ReadonlyArray<Readonly<Record<string, unknown>>> }) => {
    const { createdAt, $or, effectFlags } = pipeline[0].$match as FirstMatch;
    if (effectFlags) {
      return [...new Set(rows.map((row) => Number(row.effectFlags ?? 0)))]
        .filter((bits) => (bits & effectFlags.$bitsAnySet) !== 0 && !effectFlags.$nin.includes(bits))
        .map((bits) => ({ _id: bits }));
    }
    const at = Date.parse(createdAt.$lte.$date);
    const below = $or?.[1]._id.$lt.$oid;
    const limit = pipeline.flatMap((stage) => (typeof stage.$limit === 'number' ? [stage.$limit] : []))[0];
    return rows
      .filter((row) => Boolean(row.translations) && (time(row) < at || (time(row) === at && (below === undefined || String(row.id) < below))))
      .sort((a, b) => time(b) - time(a) || (String(a.id) < String(b.id) ? 1 : -1))
      .slice(0, limit)
      .map((row) => ({ _id: { $oid: String(row.id) }, at: time(row) }));
  };

/**
 * `message.aggregateRaw` quand le MOT est trouvé dans le contenu (#26911) : la
 * lecture qui le cherche désigne ces lignes, sans juger leur portée. La relecture
 * gardée de la route décide donc seule. Ni traduction, ni pièce, ni scellé.
 */
export const designating = (rows: () => readonly Row[]) =>
  async ({ pipeline }: { readonly pipeline: ReadonlyArray<Readonly<Record<string, unknown>>> }) => {
    const [{ $match }, second] = pipeline;
    if (!JSON.stringify($match).includes('"content"') || !second.$sort) return [];
    const after = /"_id":\{"\$lt":\{"\$oid":"([^"]+)"/.exec(JSON.stringify($match))?.[1];
    return after ? [] : rows().map((row) => ({ _id: { $oid: String(row.id) }, createdAt: { $date: new Date(row.createdAt as Date).toISOString() } }));
  };

type Where = { readonly AND?: ReadonlyArray<{ readonly id?: { readonly in?: readonly string[] } }>; readonly id?: { readonly in?: readonly string[] } };
type MessageDouble = Record<'findFirst' | 'findMany' | 'aggregateRaw', unknown>;

/** Arme un double Prisma : `byContent` répond à la recherche dans le texte, `translated` aux relectures gardées des candidats. */
export const foundInTranslations = (
  prisma: { readonly message: MessageDouble },
  { byContent, translated }: { readonly byContent: readonly Row[]; readonly translated: readonly Row[] },
): void => {
  Object.assign(prisma.message, {
    findFirst: async () => ({ createdAt: new Date() }),
    aggregateRaw: async (args: { readonly pipeline: ReadonlyArray<Readonly<Record<string, unknown>>> }) =>
      '$expr' in ((args.pipeline[2]?.$match ?? {}) as object) || 'effectFlags' in (args.pipeline[0].$match as object) ? translatedCandidates(translated)(args) : designating(() => byContent)(args),
    findMany: async ({ where }: { readonly where: Where }) => {
      const ids = where.id?.in ?? where.AND?.find((clause) => clause.id?.in)?.id?.in;
      return [...new Map([...byContent, ...translated].map((row) => [row.id, row])).values()].filter((row) => ids?.includes(String(row.id)));
    },
  });
};
