/**
 * Le site UNIQUE d'incrément des compteurs de lecture d'un `Post` (#10402).
 *
 * ## Pourquoi une commande brute et non `{ increment: n }`
 *
 * Prisma sur MongoDB n'envoie pas `$inc` : il traduit `{ increment: n }` en
 * pipeline `$set: { champ: { $add: ['$champ', n] } }`, et `$add` rend `null`
 * dès qu'un opérande est absent ou `null`. L'écriture RÉUSSIT, sans erreur, et
 * la lecture rend `0` :
 *
 *     champ ABSENT + increment  ->  null en base, relu 0
 *     champ NULL   + increment  ->  null en base, relu 0
 *     champ 0      + increment  ->  1
 *
 * `@default(0)` ne vaut qu'à la création : tout post antérieur à la colonne
 * garde son compteur à `null` POUR TOUJOURS pendant que ses lignes
 * `PostImpression`, `PostEngagement` et `PostView` s'accumulent. Mesuré en
 * production le 2026-10-12 : un post à 4 likes et 67 impressions servait
 * `impressionCount: 0`. C'est la cause racine d'une partie des « N likes,
 * 0 impression, 0 vue » (même loi que #5742 et #6428,
 * `EngagementService.updateEngagementScore`, `shareLinkVisits.ts`).
 *
 * Le pipeline `$ifNull` traite `null` ET l'absence comme zéro, en UNE écriture
 * atomique. Les arguments gardent le vocabulaire de Prisma
 * (`{ impressionCount: { increment: 1 } }`) : un site d'appel se lit comme
 * avant, seul le transport change.
 */

export const POST_COUNTERS = [
  'viewCount',
  'impressionCount',
  'postOpenCount',
  'qualifiedViewCount',
  'playCount',
  'anonymousViewCount',
  'anonymousImpressionCount',
  'uniqueViewCount',
  'anonymousUniqueViewCount',
] as const;

export type PostCounter = (typeof POST_COUNTERS)[number];

/**
 * Ce qu'une story « revue comme neuve » remet à zéro (#11065) — l'édition de son
 * contenu et sa republication, qui suppriment ses `PostView` et ses
 * `PostImpression`. TOUS les compteurs de vues et d'impressions, parts anonymes
 * et personnes distinctes comprises : en oublier un laisse un compteur plein
 * au-dessus d'une liste vide.
 */
export const STORY_VIEW_RESET = {
  viewCount: 0,
  impressionCount: 0,
  uniqueViewCount: 0,
  anonymousViewCount: 0,
  anonymousUniqueViewCount: 0,
  anonymousImpressionCount: 0,
  viewCountByProvenance: {},
  listingViewCountByOrigin: {},
} as const;

/**
 * Les VENTILATIONS d'un post (#10483) : des sous-documents `{ clé: n }` dont
 * chaque clé s'incrémente — engagements d'ouverture par origine, vues par
 * provenance, vues de listing par origine. Une clé absente, un sous-document
 * absent ou `null` repartent de zéro. Les clés viennent d'énumérations fermées
 * (`@meeshy/shared/types/content-reach`) : jamais une saisie libre.
 */
export const POST_BREAKDOWNS = ['openCountByOrigin', 'viewCountByProvenance', 'listingViewCountByOrigin'] as const;

export type PostBreakdown = (typeof POST_BREAKDOWNS)[number];

export type PostBreakdownIncrements = Readonly<Partial<Record<PostBreakdown, Readonly<Record<string, number>>>>>;

export type PostCounterIncrements =
  & Readonly<Partial<Record<PostCounter, { readonly increment: number }>>>
  & { readonly breakdowns?: PostBreakdownIncrements };

type RawCommandRunner = {
  $runCommandRaw(command: Record<string, unknown>): Promise<unknown>;
};

/** `@@map` absent du modèle : la collection porte le nom du modèle. */
const POST_COLLECTION = 'Post';

const COUNTER_NAMES: ReadonlySet<string> = new Set(POST_COUNTERS);
const BREAKDOWN_NAMES: ReadonlySet<string> = new Set(POST_BREAKDOWNS);

/** Une clé de ventilation sûre pour un chemin MongoDB : ni `$`, ni `.`. */
const SAFE_KEY = /^[a-z][a-z_]{0,31}$/;

const breakdownStages = (breakdowns: PostBreakdownIncrements | undefined): readonly [string, unknown][] =>
  Object.entries(breakdowns ?? {})
    .filter(([champ]) => BREAKDOWN_NAMES.has(champ))
    .map(([champ, keys]) => [champ, Object.entries(keys ?? {})
      .filter(([key, n]) => SAFE_KEY.test(key) && Number.isFinite(n) && n !== 0)] as const)
    .filter(([, keys]) => keys.length > 0)
    .map(([champ, keys]) => [champ, {
      $mergeObjects: [
        { $ifNull: [`$${champ}`, {}] },
        Object.fromEntries(keys.map(([key, n]) => [key, { $add: [{ $ifNull: [`$${champ}.${key}`, 0] }, n] }])),
      ],
    }]);

export type PostCounterScope = {
  /** N'incrémente que les posts non supprimés (crédit d'une racine de repost). */
  readonly liveOnly?: boolean;
};

/** Une écriture de compteurs : quels posts, quels incréments. */
export type PostCounterWrite = {
  readonly postIds: readonly string[];
  readonly increments: PostCounterIncrements;
  readonly scope?: PostCounterScope;
};

const updateOf = ({ postIds, increments, scope = {} }: PostCounterWrite): Record<string, unknown> | null => {
  const { breakdowns, ...compteurs } = increments;
  const champs = Object.entries(compteurs)
    .filter((entree): entree is [PostCounter, { readonly increment: number }] =>
      COUNTER_NAMES.has(entree[0]) && Number.isFinite(entree[1]?.increment) && entree[1]?.increment !== 0);
  const ventilations = breakdownStages(breakdowns);
  const ids = [...new Set(postIds)];
  if (ids.length === 0 || champs.length + ventilations.length === 0) return null;

  const set = Object.fromEntries([
    ...champs.map(([champ, { increment }]) => [champ, { $add: [{ $ifNull: [`$${champ}`, 0] }, increment] }] as const),
    ...ventilations,
  ]);

  return {
    q: {
      _id: { $in: ids.map((id) => ({ $oid: id })) },
      ...(scope.liveOnly ? { deletedAt: null } : {}),
    },
    u: [{ $set: set }],
    multi: true,
  };
};

const commandOf = (writes: readonly PostCounterWrite[]): Record<string, unknown> | null => {
  const updates = writes.map(updateOf).filter((update) => update !== null);
  // `ordered: false` : un post au compteur illisible n'arrête pas les écritures des autres.
  return updates.length === 0 ? null : { update: POST_COLLECTION, updates, ordered: false };
};

/**
 * La commande brute, exposée pour que les témoins puissent nommer ce qu'un
 * site envoie sans recopier la forme du pipeline. `null` quand il n'y a rien
 * à écrire (aucun id, ou aucun incrément non nul).
 */
export const postCounterIncrementCommand = (
  postIds: readonly string[],
  increments: PostCounterIncrements,
  scope: PostCounterScope = {},
): Record<string, unknown> | null => commandOf([{ postIds, increments, scope }]);

/** Incrémente les compteurs nommés des posts donnés — un champ `null` ou absent repart de zéro. */
export async function incrementPostCounters(
  prisma: RawCommandRunner,
  postIds: readonly string[],
  increments: PostCounterIncrements,
  scope: PostCounterScope = {},
): Promise<void> {
  await writePostCounters(prisma, [{ postIds, increments, scope }]);
}

/**
 * Toutes les écritures d'un même lot, en UNE commande : envoyées séparément,
 * l'une pouvait échouer après que les autres avaient compté, et le renvoi du
 * lot comptait celles-ci deux fois (#26475).
 */
export async function writePostCounters(prisma: RawCommandRunner, writes: readonly PostCounterWrite[]): Promise<void> {
  const command = commandOf(writes);
  if (!command) return;
  await prisma.$runCommandRaw(command);
}
