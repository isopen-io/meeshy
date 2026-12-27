/**
 * La portée d'un lien de suivi dans « Mes liens » (#19497) : la courbe des
 * 7 derniers jours calendaires UTC et le nombre de pays distincts.
 *
 * UNE agrégation MongoDB pour toute la page, jamais une ligne par clic
 * (#4391) : le `$match` borne les ids à la page servie, le `$facet` compte
 * par jour UTC et distingue les pays, et seuls des comptes en sortent —
 * ni IP, ni pays en clair, ni `clickedAt`. `countryCount` court sur tous
 * les clics, comme `/stats` ; seule la courbe est bornée aux 7 jours.
 */
import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';

export type MyLinkReach = {
  readonly dailyClicks: readonly number[];
  readonly countryCount: number;
};

type ReachDb = Pick<PrismaClient, 'trackingLinkClick'>;

const DAY_MS = 86_400_000;
const WINDOW_DAYS = 7;

type ExtendedId = string | { readonly $oid: string };
type DailyRow = { readonly _id: { readonly trackingLinkId: ExtendedId; readonly day: string }; readonly n: number };
type CountryRow = { readonly _id: ExtendedId; readonly countryCount: number };
type ReachFacet = { readonly daily?: ReadonlyArray<DailyRow>; readonly countries?: ReadonlyArray<CountryRow> };

const unwrapId = (value: unknown): string | null =>
  typeof value === 'string'
    ? value
    : typeof value === 'object' && value !== null && '$oid' in value && typeof (value as { $oid: unknown }).$oid === 'string'
      ? (value as { $oid: string }).$oid
      : null;

/** Minuit UTC du jour courant, moins 6 jours : le premier jour de la fenêtre. */
const windowStart = (now: Date): Date =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - (WINDOW_DAYS - 1) * DAY_MS);

const dayLabels = (start: Date): readonly string[] =>
  Array.from({ length: WINDOW_DAYS }, (_, index) => new Date(start.getTime() + index * DAY_MS).toISOString().slice(0, 10));

export function myLinksReachPipeline(linkIds: readonly string[], start: Date): Prisma.InputJsonValue[] {
  return [
    { $match: { trackingLinkId: { $in: linkIds.map((id) => ({ $oid: id })) } } },
    {
      $facet: {
        daily: [
          { $match: { clickedAt: { $gte: { $date: start.toISOString() } } } },
          {
            $group: {
              _id: {
                trackingLinkId: '$trackingLinkId',
                day: { $dateToString: { format: '%Y-%m-%d', date: '$clickedAt', timezone: 'UTC' } },
              },
              n: { $sum: 1 },
            },
          },
        ],
        countries: [
          { $match: { country: { $nin: [null, ''] } } },
          { $group: { _id: '$trackingLinkId', countries: { $addToSet: '$country' } } },
          { $project: { countryCount: { $size: '$countries' } } },
        ],
      },
    },
  ] as unknown as Prisma.InputJsonValue[];
}

/** Le document du `$facet` → une portée par lien de la page, zéros par défaut. */
export function foldMyLinksReach(
  facet: ReachFacet | undefined,
  linkIds: readonly string[],
  now: Date = new Date(),
): ReadonlyMap<string, MyLinkReach> {
  const labels = dayLabels(windowStart(now));
  const reach = new Map<string, { dailyClicks: number[]; countryCount: number }>(
    linkIds.map((id) => [id, { dailyClicks: Array(WINDOW_DAYS).fill(0) as number[], countryCount: 0 }]),
  );

  for (const row of facet?.daily ?? []) {
    const entry = reach.get(unwrapId(row._id.trackingLinkId) ?? '');
    const index = labels.indexOf(row._id.day);
    if (entry && index >= 0 && Number.isFinite(row.n)) entry.dailyClicks[index] += row.n;
  }
  for (const row of facet?.countries ?? []) {
    const entry = reach.get(unwrapId(row._id) ?? '');
    if (entry && Number.isFinite(row.countryCount)) entry.countryCount = row.countryCount;
  }
  return reach;
}

export async function myLinksReachOf(
  prisma: ReachDb,
  linkIds: readonly string[],
  now: Date = new Date(),
): Promise<ReadonlyMap<string, MyLinkReach>> {
  if (linkIds.length === 0) return new Map();
  const [facet] = (await prisma.trackingLinkClick.aggregateRaw({
    pipeline: myLinksReachPipeline(linkIds, windowStart(now)),
  })) as unknown as ReadonlyArray<ReachFacet>;
  return foldMyLinksReach(facet, linkIds, now);
}
