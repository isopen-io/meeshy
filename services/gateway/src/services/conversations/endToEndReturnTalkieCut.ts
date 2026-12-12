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
 * - pour une paire (celui qui revient, un autre membre actif inscrit) qui avait
 *   DÉJÀ un autre tête-à-tête chiffré actif : la porte refusait déjà la voix en
 *   clair, et couper tuerait une voix scellée légitime.
 *
 * La coupure vise CHAQUE paire que le retour rend chiffrée pour la porte, et
 * seulement elles (audit de #23438, M1) : la porte ne compte pas les membres, si
 * bien qu'un tête-à-tête à trois membres actifs (mode inconnu, que
 * `newMemberRefusal` laisse entrer, #23439) rend chiffrées les deux paires du
 * revenant. Les paires entre membres déjà présents l'étaient avant le retour :
 * leur voix, scellée, n'est pas touchée.
 *
 * `deletedAt` non lu par l'appelant (`undefined`) se relit ici, et seulement pour
 * un tête-à-tête chiffré. Une coupure qui ne s'écrit pas ne défait pas l'entrée :
 * le rejugement prend le relais, et l'échec est journalisé.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { enhancedLogger } from '../../utils/logger-enhanced.js';
import { cutTalkiesOnEndToEnd, talkieCutDepsOf } from '../talkie/talkieCut';
import { otherEndToEndDirectOf, pairOfMembers, serverReadsMode, type DirectPair } from './directPair';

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

const MEMBER_READ_CAP = 16;

export async function cutClearTalkieOnEndToEndReturn(
  prisma: Pick<PrismaClient, 'participant' | 'conversation'>,
  params: {
    readonly conversationId: string;
    readonly conversation: ReturnedConversation | null | undefined;
    readonly returningUserId: string | null | undefined;
  },
): Promise<void> {
  const { conversationId, conversation, returningUserId } = params;
  if (!returningUserId || !conversation || conversation.type !== 'direct' || serverReadsMode(conversation.encryptionMode)) return;
  try {
    if (await isObsolete(prisma, { conversationId, conversation })) return;
    const members = await prisma.participant.findMany({
      where: { conversationId, isActive: true },
      select: { userId: true },
      take: MEMBER_READ_CAP,
    });
    if (!members.some((member) => member.userId === returningUserId)) return;
    const pairs = members
      .map((member) => pairOfMembers([returningUserId, member.userId]))
      .filter((pair): pair is DirectPair => pair !== null);
    for (const pair of pairs) {
      if (await otherEndToEndDirectOf(prisma, { conversationId, pair })) continue;
      await cutTalkiesOnEndToEnd(talkieCutDepsOf(), { userIds: [pair.userId, pair.peerId] });
    }
  } catch (error) {
    logger.warn('member returned to an end-to-end direct but the talkie cut was not written', {
      conversationId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}
