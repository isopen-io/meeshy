/**
 * Les pièces les plus récentes de ces conversations, telles que `read` les laisse passer (#26474).
 *
 * La base ne DÉSIGNE que des candidates, de la plus récente à la plus ancienne ; `read` les relit sous la garde
 * complète de l'appelant et en écarte ce qu'il veut. On descend donc par fenêtres, jusqu'à la page voulue ou à la
 * dernière pièce : une page n'est courte que lorsqu'il n'y a plus rien.
 */
import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import { readByIds } from '../../utils/read-by-ids';
import { carriedBy, liveMessagesOf, mongoDate, oid, type RawId, type ReadableConversation } from '../messaging/carriedByMessages';

/** Ce qu'on lit de plus que la page, pour que quelques pièces écartées ne coûtent pas une seconde fenêtre. */
const SLACK = 50;

export type PieceCursor = { readonly id: string; readonly createdAt: Date };

type PieceWalk<Row> = {
  readonly conversations: readonly ReadableConversation[];
  /** Un filtre Mongo sur la pièce, au moins aussi LARGE que celui de `read`. */
  readonly piece: Prisma.InputJsonObject;
  readonly before?: PieceCursor | null;
  readonly wanted: number;
  readonly read: (ids: string[]) => Promise<readonly Row[]>;
};

/** `_id` départage deux pièces nées à la même milliseconde : sans lui, une page finissant entre les deux perdait la seconde. */
const NEWEST_FIRST = { createdAt: -1, _id: -1 } as const;

const olderThan = ({ id, createdAt }: PieceCursor): Prisma.InputJsonObject => ({
  $or: [{ createdAt: { $lt: mongoDate(createdAt) } }, { createdAt: mongoDate(createdAt), _id: { $lt: oid(id) } }],
});

async function candidates(prisma: Pick<PrismaClient, 'message'>, walk: Omit<PieceWalk<never>, 'read'>, skip: number, size: number): Promise<string[]> {
  const match = { $and: [walk.piece, walk.before ? olderThan(walk.before) : {}] };
  const rows = (await prisma.message.aggregateRaw({
    pipeline: [
      liveMessagesOf(walk.conversations),
      ...carriedBy('MessageAttachment', [{ $match: match }, { $sort: NEWEST_FIRST }, { $limit: skip + size }, { $project: { createdAt: 1 } }]),
      { $sort: NEWEST_FIRST },
      { $skip: skip },
      { $limit: size },
      { $project: { _id: 1 } },
    ],
  })) as unknown as readonly RawId[];
  return rows.map(({ _id }) => _id.$oid);
}

export async function newestPieces<Row extends { readonly id: string }>(prisma: Pick<PrismaClient, 'message'>, walk: PieceWalk<Row>): Promise<Row[]> {
  const from = async (skip: number, size: number, kept: readonly Row[]): Promise<Row[]> => {
    const ids = await candidates(prisma, walk, skip, size);
    const rows = new Map((await readByIds(ids, walk.read)).map((row) => [row.id, row]));
    const found = [...kept, ...ids.flatMap((id) => rows.get(id) ?? [])];
    return found.length >= walk.wanted || ids.length < size ? found.slice(0, walk.wanted) : from(skip + size, size * 2, found);
  };
  return from(0, walk.wanted + SLACK, []);
}
