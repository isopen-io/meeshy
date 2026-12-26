/**
 * Une page des réactions d'une conversation (#26474) : des identifiants et un compte.
 * La route relit les lignes sous sa propre garde.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { carriedBy, liveMessagesOf, type RawId } from '../messaging/carriedByMessages';

export type ConversationReactionPage = { readonly ids: readonly string[]; readonly total: number };

type PageRequest = {
  readonly conversationId: string;
  /** Le plancher d'historique du lecteur, `null` s'il lit tout. */
  readonly floor: Date | null;
  readonly offset: number;
  readonly limit: number;
};

type RawPage = { readonly page: readonly RawId[]; readonly total: ReadonlyArray<{ readonly rows: number }> };

export async function conversationReactionPage(
  prisma: Pick<PrismaClient, 'message'>,
  { conversationId, floor, offset, limit }: PageRequest,
): Promise<ConversationReactionPage> {
  const [found] = (await prisma.message.aggregateRaw({
    pipeline: [
      liveMessagesOf([{ conversationId, since: floor }]),
      ...carriedBy('Reaction', [{ $project: { createdAt: 1 } }]),
      { $facet: {
        page: [{ $sort: { createdAt: -1, _id: -1 } }, { $skip: offset }, { $limit: limit }, { $project: { _id: 1 } }],
        total: [{ $count: 'rows' }],
      } },
    ],
  })) as unknown as readonly RawPage[];
  return { ids: (found?.page ?? []).map(({ _id }) => _id.$oid), total: found?.total[0]?.rows ?? 0 };
}
