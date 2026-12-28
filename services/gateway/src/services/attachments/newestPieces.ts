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

type PieceSource = {
  readonly conversations: readonly ReadableConversation[];
  /** Ce qu'on exige du message porteur, en langage Mongo, en plus d'être vivant et lisible. */
  readonly carrier?: Prisma.InputJsonObject;
  /** Un filtre Mongo sur la pièce. */
  readonly piece: Prisma.InputJsonObject;
  readonly before?: PieceCursor | null;
};

type PieceWalk<Row> = PieceSource & {
  readonly wanted: number;
  /** Au moins aussi strict que `piece` : la base ne désigne que des candidates. */
  readonly read: (ids: string[]) => Promise<readonly Row[]>;
};

/** `_id` départage deux pièces nées à la même milliseconde : sans lui, une page finissant entre les deux perdait la seconde. */
const NEWEST_FIRST = { createdAt: -1, _id: -1 } as const;

const olderThan = ({ id, createdAt }: PieceCursor): Prisma.InputJsonObject => ({
  $or: [{ createdAt: { $lt: mongoDate(createdAt) } }, { createdAt: mongoDate(createdAt), _id: { $lt: oid(id) } }],
});

/** Les `size` pièces les plus récentes de ces conversations, plus anciennes que `before`. */
export async function newestPieceCursors(prisma: Pick<PrismaClient, 'message'>, source: PieceSource, size: number): Promise<PieceCursor[]> {
  const match = { $and: [source.piece, source.before ? olderThan(source.before) : {}] };
  const rows = (await prisma.message.aggregateRaw({
    pipeline: [
      liveMessagesOf(source.conversations),
      ...(source.carrier ? [{ $match: source.carrier }] : []),
      ...carriedBy('MessageAttachment', [{ $match: match }, { $sort: NEWEST_FIRST }, { $limit: size }, { $project: { createdAt: 1 } }]),
      { $sort: NEWEST_FIRST },
      { $limit: size },
    ],
  })) as unknown as ReadonlyArray<RawId & { readonly createdAt: { readonly $date: string } }>;
  return rows.map(({ _id, createdAt }) => ({ id: _id.$oid, createdAt: new Date(createdAt.$date) }));
}

export async function newestPieces<Row extends { readonly id: string }>(prisma: Pick<PrismaClient, 'message'>, walk: PieceWalk<Row>): Promise<Row[]> {
  const from = async (before: PieceCursor | null, size: number, kept: readonly Row[]): Promise<Row[]> => {
    const designated = await newestPieceCursors(prisma, { ...walk, before }, size);
    const rows = new Map((await readByIds(designated.map(({ id }) => id), walk.read)).map((row) => [row.id, row]));
    const found = [...kept, ...designated.flatMap(({ id }) => rows.get(id) ?? [])];
    const last = designated.at(-1);
    return !last || found.length >= walk.wanted || designated.length < size ? found.slice(0, walk.wanted) : from(last, size * 2, found);
  };
  return from(walk.before ?? null, walk.wanted + SLACK, []);
}
