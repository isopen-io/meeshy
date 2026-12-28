/**
 * Bidirectional block resolution helper.
 *
 * The block model is `User.blockedUserIds: String[]` (no Block table):
 * `userA.blockedUserIds` containing `userB.id` means "A blocked B".
 *
 * Blocking is bidirectional for messaging enforcement: a DM is rejected if
 * the current user blocked the other OR the other blocked the current user.
 *
 * @see packages/shared/prisma/schema.prisma (User.blockedUserIds)
 */

import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { enhancedLogger } from './logger-enhanced';

/**
 * Returns true when either user has blocked the other.
 *
 * Uses a single `findFirst` with an OR clause so a match in either direction
 * short-circuits at the database. Equal ids return false without a query.
 */
export async function isBlockedBetween(
  prisma: Pick<PrismaClient, 'user'>,
  userIdA: string,
  userIdB: string
): Promise<boolean> {
  if (userIdA === userIdB) {
    return false;
  }

  const match = await prisma.user.findFirst({
    where: {
      OR: [
        { id: userIdA, blockedUserIds: { has: userIdB } },
        { id: userIdB, blockedUserIds: { has: userIdA } },
      ],
    },
    select: { id: true },
  });

  return match !== null;
}

/**
 * Returns true when `viewerId` has blocked `targetId` — DIRECTIONAL.
 *
 * Deliberately not {@link isBlockedBetween}, which is bidirectional because it
 * serves messaging enforcement. A profile screen asks a different question:
 * "Unblock" is only offered to the side that blocked, and nobody unblocks on
 * someone else's behalf. Answering it with the bidirectional law would offer
 * "Unblock" to a user who was blocked — a button that cannot work.
 *
 * Answers BY SUBJECT, in one indexed lookup (`@@index([blockedUserIds])`), so
 * the verdict never depends on a page or a rank (#7125).
 */
export async function hasBlocked(
  prisma: PrismaClient,
  viewerId: string,
  targetId: string
): Promise<boolean> {
  if (viewerId === targetId) {
    return false;
  }

  const match = await prisma.user.findFirst({
    where: { id: viewerId, blockedUserIds: { has: targetId } },
    select: { id: true },
  });

  return match !== null;
}

/**
 * Above this many candidates, `getBlockedUserIdsAmong` reads the block relation
 * instead of the list: Prisma turns `in` into a disjunction, whose cost grows
 * faster than the list.
 */
const CANDIDATE_LIST_READ_MAX = 50;

/**
 * Batched version of {@link isBlockedBetween} for filtering many candidates
 * against one user in a single round-trip (2 queries instead of N).
 *
 * Returns the subset of `candidateIds` that have a bidirectional block
 * relationship with `userId` (either side blocked the other).
 */
export async function getBlockedUserIdsAmong(
  prisma: Pick<PrismaClient, 'user'>,
  userId: string,
  candidateIds: string[]
): Promise<Set<string>> {
  const ids = [...new Set(candidateIds)].filter((id) => id !== userId);
  if (ids.length === 0) {
    return new Set();
  }

  if (ids.length > CANDIDATE_LIST_READ_MAX) {
    const related = await getBlockRelatedUserIds(prisma, userId);
    return new Set(ids.filter((id) => related.has(id)));
  }

  const [blockedByCandidates, userRow] = await Promise.all([
    prisma.user.findMany({
      where: { id: { in: ids }, blockedUserIds: { has: userId } },
      select: { id: true },
    }),
    prisma.user.findUnique({ where: { id: userId }, select: { blockedUserIds: true } }),
  ]);

  const blocked = new Set(blockedByCandidates.map((r) => r.id));
  // Membership through a Set, never `ids.includes`: this runs on the presence
  // and typing broadcast paths, where `ids` is the online audience and
  // `blockedUserIds` is the broadcaster's own block list. A linear scan per
  // blocked id makes the intersection |blockedUserIds| x |ids| — synchronous
  // work on the event loop, on a path that fires per keystroke burst and per
  // presence transition.
  const candidateSet = new Set(ids);
  for (const bid of (userRow?.blockedUserIds ?? []) as string[]) {
    if (candidateSet.has(bid)) blocked.add(bid);
  }
  return blocked;
}

/**
 * The recipients of a broadcast by `authorId`, minus every account in a block
 * relationship with them (either side). One filter for every live broadcast of
 * a publication (#13350, #17209). A block lookup that fails closes the audience:
 * only `authorId` survives, if it was a recipient.
 */
export async function withoutBlockedRecipients(
  prisma: Pick<PrismaClient, 'user'>,
  authorId: string,
  recipientIds: readonly string[]
): Promise<string[]> {
  try {
    const blocked = await getBlockedUserIdsAmong(prisma, authorId, [...recipientIds]);
    return recipientIds.filter((id) => !blocked.has(id));
  } catch (error) {
    enhancedLogger
      .child({ module: 'blocking' })
      .error('broadcast — block resolution failed, audience closed', { authorId, error });
    return recipientIds.filter((id) => id === authorId);
  }
}

/**
 * Who blocked `userId`, read through the `User_blockedUserIds_idx` index.
 *
 * Deliberately raw: `findMany({ where: { blockedUserIds: { has } } })` becomes
 * an `$expr: { $in }`, which no multikey index serves, so Mongo reads the whole
 * collection. A failed read throws: an empty list would open the block.
 */
export async function findBlockerIds(prisma: Pick<PrismaClient, 'user'>, userId: string): Promise<string[]> {
  const rows = (await prisma.user.findRaw({
    filter: { blockedUserIds: { $oid: userId } },
    options: { projection: { _id: 1 } },
  })) as unknown as ReadonlyArray<{ readonly _id: { readonly $oid: string } }>;
  return rows.map((row) => row._id.$oid);
}

export type BlockerRow = { readonly id: string; readonly blockedUserIds: readonly string[] };

/**
 * Who blocked ANY of `userIds`, with their list — same index, same reason as
 * {@link findBlockerIds}: Prisma's `hasSome` reads the whole collection.
 */
export async function findBlockersOfAny(
  prisma: Pick<PrismaClient, 'user'>,
  userIds: readonly string[]
): Promise<BlockerRow[]> {
  if (userIds.length === 0) return [];
  const rows = (await prisma.user.findRaw({
    filter: { blockedUserIds: { $in: userIds.map((id) => ({ $oid: id })) } },
    options: { projection: { _id: 1, blockedUserIds: 1 } },
  })) as unknown as ReadonlyArray<{
    readonly _id: { readonly $oid: string };
    readonly blockedUserIds?: ReadonlyArray<{ readonly $oid: string }>;
  }>;
  return rows.map((row) => ({ id: row._id.$oid, blockedUserIds: (row.blockedUserIds ?? []).map((id) => id.$oid) }));
}

/**
 * The FULL bidirectional block set for one user — every id that blocked them or
 * that they blocked — resolved without a candidate list.
 *
 * For a caller whose only candidate list is the entire connected population, a
 * query narrowed by candidates grows with the server rather than with the
 * question — and the caller pays it on every presence transition. Here the cost
 * is bounded by the block relation itself ({@link findBlockerIds}), which is
 * empty for almost everyone.
 *
 * Intersecting the result with a live socket map is the caller's job and is what
 * makes the swap behaviour-preserving: an id in this set that owns no socket
 * contributes nothing to an exclusion list, exactly as a candidate filter would
 * have dropped it.
 */
export async function getBlockRelatedUserIds(
  prisma: Pick<PrismaClient, 'user'>,
  userId: string
): Promise<Set<string>> {
  const [userRow, blockers] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { blockedUserIds: true } }),
    findBlockerIds(prisma, userId),
  ]);

  const related = new Set<string>(blockers);
  for (const bid of (userRow?.blockedUserIds ?? []) as string[]) related.add(bid);
  related.delete(userId);
  return related;
}

/**
 * Un blocage, dans un sens ou dans l'autre, sépare-t-il `actorId` de l'un de
 * ces auteurs ? FERMÉ sur l'échec : une lecture qui ne conclut pas répond
 * « bloqué » — commenter ou réagir se refuse, jamais ne s'ouvre, sur une panne.
 */
export async function isBlockedWithAny(
  prisma: Pick<PrismaClient, 'user'>,
  actorId: string,
  authorIds: readonly (string | null | undefined)[]
): Promise<boolean> {
  const others = [...new Set(authorIds.filter((id): id is string => typeof id === 'string' && id.length > 0))].filter((id) => id !== actorId);
  if (others.length === 0) return false;
  try {
    const verdicts = await Promise.all(others.map((authorId) => isBlockedBetween(prisma, actorId, authorId)));
    return verdicts.some(Boolean);
  } catch {
    return true;
  }
}
