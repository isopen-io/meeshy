import type { PrismaClient, Prisma } from '@meeshy/shared/prisma/client';
import type { RawDensityCell } from './nearbyDensityCell';
import type { GeoPoint } from './geoDiscoverability';

/**
 * Les publications de l'AUTEUR qui portent un lieu, sur SA carte (#21576).
 *
 * La carte de découverte n'élit que ce qu'un auteur a consenti à rendre
 * trouvable (`Post.geoPoint`, opt-in, off par défaut) : c'est la règle pour
 * les publications des AUTRES, et elle ne change pas. Mais l'auteur qui
 * regarde la carte doit y retrouver ses propres publications géolocalisées,
 * qu'il les ait rendues trouvables ou non : leur lieu lui appartient, et il
 * l'a lui-même posé. Elles sont donc ajoutées pour lui seul, au lieu exact du
 * badge, et n'entrent jamais dans ce qu'un autre lecteur reçoit.
 *
 * Celles qui sont déjà élues par `$geoNear` (PUBLIC et trouvables) n'entrent
 * pas ici : elles y sont déjà, et les compter deux fois doublerait leur pin.
 */

export type OwnPlacedPost = {
  readonly id: string;
  readonly type: string;
  readonly latitude: number;
  readonly longitude: number;
};

export type OwnPlacedPostWithin = OwnPlacedPost & { readonly distanceMeters: number };

const EARTH_RADIUS_METERS = 6_371_008.8;
const OWN_PLACED_POSTS_CAP = 500;

const toRadians = (degrees: number) => (degrees * Math.PI) / 180;

export function distanceMetersBetween(
  from: { latitude: number; longitude: number },
  to: { latitude: number; longitude: number }
): number {
  const dLat = toRadians(to.latitude - from.latitude);
  const dLng = toRadians(to.longitude - from.longitude);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(from.latitude)) * Math.cos(toRadians(to.latitude)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function ownPlacedPostsWithin(
  posts: readonly OwnPlacedPost[],
  center: { latitude: number; longitude: number },
  radiusKm: number
): OwnPlacedPostWithin[] {
  return posts
    .map((post) => ({ ...post, distanceMeters: distanceMetersBetween(center, post) }))
    .filter((post) => post.distanceMeters <= radiusKm * 1000)
    .sort((a, b) => a.distanceMeters - b.distanceMeters || a.id.localeCompare(b.id));
}

export function ownPlacedGeoPoint(post: OwnPlacedPost): GeoPoint {
  return { type: 'Point', coordinates: [post.longitude, post.latitude] };
}

const cellOf = (value: number, step: number) => Number((Math.round(value / step) * step).toFixed(6));

const typeKey = (type: string): 'post' | 'reel' | 'story' | 'status' | null =>
  type === 'POST' ? 'post' : type === 'REEL' ? 'reel' : type === 'STORY' ? 'story' : type === 'STATUS' ? 'status' : null;

/** Ajoute les publications de l'auteur aux cellules de la grille, au même pas que l'agrégation. */
export function withOwnPlacedPosts(
  cells: readonly RawDensityCell[],
  posts: readonly OwnPlacedPost[],
  step: number
): RawDensityCell[] {
  const byKey = new Map(cells.map((cell) => [`${cellOf(cell.cellLat, step)}|${cellOf(cell.cellLng, step)}`, { ...cell }]));
  for (const post of posts) {
    const cellLat = cellOf(post.latitude, step);
    const cellLng = cellOf(post.longitude, step);
    const key = `${cellLat}|${cellLng}`;
    const current = byKey.get(key) ?? { cellLat, cellLng, count: 0 };
    const kind = typeKey(post.type);
    byKey.set(key, {
      ...current,
      count: current.count + 1,
      ...(kind ? { [kind]: (current[kind] ?? 0) + 1 } : {}),
    });
  }
  return [...byKey.values()].sort((a, b) => b.count - a.count || a.cellLat - b.cellLat || a.cellLng - b.cellLng);
}

type RawOwnRow = {
  _id: string | { $oid: string };
  type?: string;
  metadata?: { location?: { latitude?: unknown; longitude?: unknown } };
};

const validCoordinates = (latitude: unknown, longitude: unknown): latitude is number =>
  typeof latitude === 'number' && typeof longitude === 'number' &&
  latitude >= -90 && latitude <= 90 && longitude >= -180 && longitude <= 180;

const OBJECT_ID_HEX = /^[0-9a-f]{24}$/i;

/**
 * Les publications VIVANTES de l'auteur qui portent un lieu valide et que
 * `$geoNear` n'élit pas déjà (toute audience, sauf PUBLIC déjà trouvable).
 */
export async function loadOwnPlacedPosts(
  prisma: PrismaClient,
  authorId: string | undefined,
  now: Date
): Promise<OwnPlacedPost[]> {
  if (!authorId || !OBJECT_ID_HEX.test(authorId)) return [];
  const command = {
    aggregate: 'Post',
    pipeline: [
      {
        $match: {
          authorId: { $oid: authorId },
          deletedAt: { $exists: false },
          'metadata.location.latitude': { $type: 'number' },
          'metadata.location.longitude': { $type: 'number' },
          $and: [
            { $or: [{ expiresAt: { $exists: false } }, { expiresAt: null }, { expiresAt: { $gt: { $date: now.toISOString() } } }] },
            { $nor: [{ visibility: 'PUBLIC', geoPoint: { $type: 'object' } }] },
          ],
        },
      },
      { $sort: { _id: -1 } },
      { $limit: OWN_PLACED_POSTS_CAP },
      { $project: { _id: 1, type: 1, 'metadata.location.latitude': 1, 'metadata.location.longitude': 1 } },
    ],
    cursor: { batchSize: OWN_PLACED_POSTS_CAP },
  };
  const raw = (await prisma.$runCommandRaw(command as unknown as Prisma.InputJsonObject)) as unknown as {
    cursor?: { firstBatch?: RawOwnRow[] };
  };
  return (raw.cursor?.firstBatch ?? []).flatMap((row) => {
    const latitude = row.metadata?.location?.latitude;
    const longitude = row.metadata?.location?.longitude;
    if (!validCoordinates(latitude, longitude)) return [];
    const id = typeof row._id === 'string' ? row._id : row._id.$oid;
    return [{ id, type: row.type ?? 'POST', latitude, longitude: longitude as number }];
  });
}
