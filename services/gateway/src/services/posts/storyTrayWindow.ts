import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import { PostType } from '@meeshy/shared/prisma/client';

import type { CacheStore } from '../CacheStore';
import { EPHEMERAL_AUTHOR_ARCHIVE_MS } from './ephemeralPosts';

/**
 * Quelles stories entrent dans le plateau, d'après leur échéance (#26460).
 *
 * Les stories expirées restent en base pour toujours : la lecture doit partir de
 * l'index `[expiresAt]`. Une story SANS échéance s'y perd parmi toutes les
 * publications, qui n'en ont pas non plus. Elles sont donc nommées par leur
 * identifiant, dans une liste gardée en cache : aucune création n'en écrit, la
 * liste ne grandit pas. Liste illisible, trop longue ou sans cache : la clause
 * d'origine revient, plus lente et de même résultat.
 */
export const STORIES_WITHOUT_EXPIRY_KEY = 'feed:stories-without-expiry';
export const STORIES_WITHOUT_EXPIRY_MAX = 500;
const STORIES_WITHOUT_EXPIRY_TTL_SECONDS = 3600;

const WITHOUT_EXPIRY: Prisma.PostWhereInput[] = [{ expiresAt: { isSet: false } }, { expiresAt: { equals: null } }];

type Reads = { readonly prisma: Pick<PrismaClient, 'post'>; readonly cache?: CacheStore };

export type StoryTrayWindow = {
  /** Les stories encore visibles, plus celles du lecteur pendant sa fenêtre d'archive. */
  readonly served: Prisma.PostWhereInput;
  /** Les stories qu'un client synchronisé à `since` peut encore tenir ; vide = toutes. */
  readonly heldSince: (since: Date) => Prisma.PostWhereInput[];
};

export async function storyTrayWindow({ prisma, cache, userId, now }: Reads & { readonly userId: string; readonly now: Date }): Promise<StoryTrayWindow> {
  const archiveFloor = (from: Date): Date => new Date(from.getTime() - EPHEMERAL_AUTHOR_ARCHIVE_MS);
  const dated: Prisma.PostWhereInput[] = [
    { expiresAt: { gt: now } },
    { AND: [{ authorId: userId }, { type: PostType.STORY }, { expiresAt: { gt: archiveFloor(now) } }] },
  ];
  const ids = await storiesWithoutExpiry({ prisma, cache });
  if (ids === null) return { served: { OR: [...WITHOUT_EXPIRY, ...dated] }, heldSince: () => [] };

  const undated: Prisma.PostWhereInput[] = ids.length === 0 ? [] : [{ id: { in: ids }, OR: WITHOUT_EXPIRY }];
  return {
    served: { OR: [...undated, ...dated] },
    heldSince: (since) => [{ OR: [...undated, { authorId: userId, type: PostType.STORY }, { expiresAt: { gt: archiveFloor(since) } }] }],
  };
}

/** `null` : à ne pas borner. Les stories retirées comptent, leur disparition s'annonce aussi. */
async function storiesWithoutExpiry({ prisma, cache }: Reads): Promise<string[] | null> {
  if (!cache) return null;
  const known = parseIds(await cache.get(STORIES_WITHOUT_EXPIRY_KEY).catch(() => null));
  if (known) return known.length > STORIES_WITHOUT_EXPIRY_MAX ? null : known;
  const rows = await prisma.post
    .findMany({
      where: { type: PostType.STORY, OR: WITHOUT_EXPIRY },
      select: { id: true },
      orderBy: { createdAt: 'desc' },
      take: STORIES_WITHOUT_EXPIRY_MAX + 1,
    })
    .catch(() => null);
  if (rows === null) return null;
  const ids = rows.map((row) => row.id);
  await cache.set(STORIES_WITHOUT_EXPIRY_KEY, JSON.stringify(ids), STORIES_WITHOUT_EXPIRY_TTL_SECONDS).catch(() => undefined);
  return ids.length > STORIES_WITHOUT_EXPIRY_MAX ? null : ids;
}

function parseIds(raw: string | null): string[] | null {
  if (raw === null) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.every((id): id is string => typeof id === 'string') ? parsed : null;
  } catch {
    return null;
  }
}
