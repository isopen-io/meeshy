import type { PrismaClient } from '@meeshy/shared/prisma/client';

import { encodeCursor } from '../../utils/keyset-cursor';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { LISTED_COMMENT_SELECT, withReaderReactions, type ReadComment } from './commentListing';
import { admitCommentThread } from './commentThreadGate';
import { separatedCommentAuthors } from './separatedCommentAuthors';
import { NOT_DELETED } from './softDelete';

type Root = { readonly id: string; readonly replyCount: number };
export type ReplyPreview<T> = { readonly items: readonly T[]; readonly hasMore: boolean; readonly nextCursor: string | null };
export type ReplyPreviews<T> = ReadonlyMap<string, ReplyPreview<T>>;

/**
 * LES PREMIÈRES RÉPONSES D'UNE PAGE DE COMMENTAIRES, EN UNE LECTURE (#26655).
 *
 * Ouvrir un fil coûtait une requête par racine qui a des réponses. Chaque aperçu est ce que
 * `GET …/comments/:commentId/replies?limit=N` rendrait pour sa racine : même ordre, mêmes auteurs tus
 * (#20205), mêmes réactions du lecteur, et le curseur de la suite.
 *
 * `take` sous une relation ne borne rien sous MongoDB dès qu'il y a plusieurs parents (#26460) : la base
 * choisit donc les N premières de chacune, puis seules celles-là se chargent.
 *
 * Une racine sans réponse ne porte aucun aperçu. Un fil que la route des réponses refuse, ou une lecture en
 * échec, n'en donne à aucune : le client lit alors la route des réponses, qui tranche.
 */
export async function readReplyPreviews(
  prisma: PrismaClient,
  roots: readonly Root[],
  options: { readonly perRoot: number; readonly readerId: string | undefined },
): Promise<ReplyPreviews<ReadComment>> {
  const answered = roots.filter(({ replyCount }) => replyCount > 0).map(({ id }) => id);
  const [anyRoot] = answered;
  if (options.perRoot === 0 || anyRoot === undefined) return new Map();
  try {
    // Les racines d'une page partagent leur publication, et `getComments` a déjà tu les auteurs séparés du
    // lecteur : le verdict du fil d'une racine est celui de toutes.
    if (!(await admitCommentThread(prisma, anyRoot, options.readerId, 'read'))) return new Map();
    const separated = await separatedCommentAuthors(prisma, options.readerId);
    const firstIds = await firstReplyIds(prisma, answered, separated, options.perRoot + 1);
    return await loadPreviews(prisma, firstIds, options);
  } catch (error) {
    enhancedLogger.warn('[commentReplyPreviews] replies unreadable, page served without them', { error });
    return new Map();
  }
}

async function loadPreviews(
  prisma: PrismaClient,
  firstIds: ReadonlyMap<string, readonly string[]>,
  { perRoot, readerId }: { readonly perRoot: number; readonly readerId: string | undefined },
): Promise<ReplyPreviews<ReadComment>> {
  const wanted = [...firstIds.values()].flatMap((ids) => ids.slice(0, perRoot));
  const replies = wanted.length === 0 ? [] : await prisma.postComment.findMany({
    where: { id: { in: wanted }, deletedAt: NOT_DELETED },
    select: LISTED_COMMENT_SELECT,
  });
  const byId = new Map((await withReaderReactions(prisma, replies, readerId)).map((reply) => [reply.id, reply]));
  return new Map([...firstIds].map(([rootId, ids]) => {
    const items = ids.slice(0, perRoot).flatMap((id) => byId.get(id) ?? []);
    const hasMore = ids.length > perRoot;
    const last = items.at(-1);
    return [rootId, { items, hasMore, nextCursor: hasMore && last ? encodeCursor(last.createdAt, last.id) : null }];
  }));
}

type Oid = { readonly $oid: string };
const oid = (id: string): Oid => ({ $oid: id });

/** Le tri est celui de `getReplies` : de la plus ancienne à la plus récente. */
async function firstReplyIds(
  prisma: Pick<PrismaClient, 'postComment'>,
  rootIds: readonly string[],
  separated: readonly string[],
  limit: number,
): Promise<ReadonlyMap<string, readonly string[]>> {
  const rows = (await prisma.postComment.aggregateRaw({
    pipeline: [
      { $match: { _id: { $in: rootIds.map(oid) } } },
      {
        $lookup: {
          from: 'PostComment',
          localField: '_id',
          foreignField: 'parentId',
          as: 'first',
          pipeline: [
            { $match: { deletedAt: { $exists: false }, ...(separated.length > 0 ? { authorId: { $nin: separated.map(oid) } } : {}) } },
            { $sort: { createdAt: 1, _id: 1 } },
            { $limit: limit },
            { $project: { _id: 1 } },
          ],
        },
      },
      { $project: { first: '$first._id' } },
    ],
  })) as unknown as readonly { readonly _id: Oid; readonly first: readonly Oid[] }[];
  return new Map(rows.map((row) => [row._id.$oid, row.first.map((reply) => reply.$oid)]));
}
