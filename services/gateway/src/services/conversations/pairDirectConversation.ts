/**
 * LE TÊTE-À-TÊTE À ROUVRIR POUR UNE PAIRE : le chiffré d'abord, sinon le plus récemment actif, comme `POST /conversations`.
 *
 * L'amitié acceptée le cherchait par « tous les membres sont A ou B ». C'est vrai aussi d'une conversation SANS membre,
 * et d'une conversation supprimée dont la purge est programmée : elle rendait alors l'une ou l'autre (#26473).
 */
import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import { directLookupWheres, firstSharedFound, type DirectPair } from './directPair';
import { RANK_SELECT, highestRankedConversation, type RankedConversationRow } from './highestRanked';

export const pairDirectConversation = <S extends Prisma.ConversationSelect>(
  prisma: Pick<PrismaClient, 'conversation' | 'participant'>,
  pair: DirectPair,
  select: S,
) => {
  type Row = Prisma.ConversationGetPayload<{ select: S }> & RankedConversationRow;
  return firstSharedFound(prisma, pair, directLookupWheres(pair, { plaintext: false }), (where) =>
    highestRankedConversation<Row>(async (stream) =>
      (await prisma.conversation.findFirst({
        where: { ...where, ...stream.where },
        orderBy: stream.orderBy,
        select: { ...RANK_SELECT, ...select },
      })) as Row | null));
};
