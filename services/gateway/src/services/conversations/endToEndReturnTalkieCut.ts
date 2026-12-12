/**
 * UN MEMBRE REVIENT DANS UN TÊTE-À-TÊTE QUE LE SERVEUR NE LIT PAS : la voix en
 * clair de la paire s'arrête (#18035, #23438).
 *
 * La porte du talkie juge la paire par ses tête-à-tête chiffrés ACTIFS des deux
 * côtés (`END_TO_END_DIRECT_CONVERSATION`, `directPair.ts`). Toute écriture qui
 * rallume une participation dans un tel fil refait passer la paire en bout en
 * bout : restaurer pour soi, lever un bannissement, réadmettre par ajout ou par
 * lien. Sans coupure, une voix en clair continuait jusqu'au rejugement
 * d'arrière-plan. Ce site est le seul que ces portes appellent, comme
 * l'activation et la création appellent `cutTalkiesOnEndToEnd` (#14490).
 *
 * Rien n'est coupé quand :
 * - le fil n'est pas un tête-à-tête, ou le serveur le lit (`serverReadsMode`, la
 *   même liste positive que la porte) ;
 * - il est obsolète (#14643) : la porte ne le compte pas ;
 * - il n'a pas exactement deux membres actifs distincts ;
 * - la paire avait DÉJÀ un autre tête-à-tête chiffré actif : la porte refusait
 *   déjà la voix en clair, et couper tuerait une voix scellée légitime.
 *
 * `deletedAt` non lu par l'appelant (`undefined`) se relit ici, et seulement pour
 * un tête-à-tête chiffré. Une coupure qui ne s'écrit pas ne défait pas l'entrée :
 * le rejugement prend le relais, et l'échec est journalisé.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { enhancedLogger } from '../../utils/logger-enhanced.js';
import { cutTalkiesOnEndToEnd, talkieCutDepsOf } from '../talkie/talkieCut';
import { otherEndToEndDirectOf, pairOfMembers, serverReadsMode } from './directPair';

const logger = enhancedLogger.child({ module: 'EndToEndReturnTalkieCut' });

export type ReturnedConversation = {
  readonly type: string | null | undefined;
  readonly encryptionMode: string | null | undefined;
  readonly deletedAt?: Date | null;
};

async function isObsolete(
  prisma: Pick<PrismaClient, 'conversation'>,
  params: { readonly conversationId: string; readonly conversation: ReturnedConversation },
): Promise<boolean> {
  if (params.conversation.deletedAt !== undefined) return params.conversation.deletedAt !== null;
  const row = await prisma.conversation.findUnique({ where: { id: params.conversationId }, select: { deletedAt: true } });
  return !row || row.deletedAt != null;
}

export async function cutClearTalkieOnEndToEndReturn(
  prisma: Pick<PrismaClient, 'participant' | 'conversation'>,
  params: { readonly conversationId: string; readonly conversation: ReturnedConversation | null | undefined },
): Promise<void> {
  const { conversationId, conversation } = params;
  if (!conversation || conversation.type !== 'direct' || serverReadsMode(conversation.encryptionMode)) return;
  try {
    if (await isObsolete(prisma, { conversationId, conversation })) return;
    const members = await prisma.participant.findMany({
      where: { conversationId, isActive: true },
      select: { userId: true },
      take: 3,
    });
    const pair = members.length === 2 ? pairOfMembers(members.map((member) => member.userId)) : null;
    if (!pair) return;
    if (await otherEndToEndDirectOf(prisma, { conversationId, pair })) return;
    await cutTalkiesOnEndToEnd(talkieCutDepsOf(), { userIds: [pair.userId, pair.peerId] });
  } catch (error) {
    logger.warn('member returned to an end-to-end direct but the talkie cut was not written', {
      conversationId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}
