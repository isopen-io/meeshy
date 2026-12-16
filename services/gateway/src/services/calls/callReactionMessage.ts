import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { CALL_REACTION_MESSAGE_KIND } from '@meeshy/shared/utils/call-action-notice';
import { PARTICIPATION_VIVANTE } from '@meeshy/shared/utils/participation-vivante';

import { postSystemNoticeWithOutcome, type SystemNoticeDeps } from '../conversations/conversationNotice';
import { isEndToEndMode } from '../conversations/encryptionRegime';
import { enhancedLogger } from '../../utils/logger-enhanced';

const logger = enhancedLogger.child({ module: 'CallReactionMessage' });

/**
 * LA RÉACTION D'APPEL, MESSAGE SIMPLE DE SON AUTEUR (#24124).
 *
 * Chaque emoji envoyé pendant l'appel s'écrit dans la conversation de l'appel
 * comme un message de son auteur, dont le contenu est l'emoji (directive du
 * porteur du 2026-12-16). L'auteur est résolu par la passerelle, sous la
 * participation VIVANTE ; la ligne est SILENCIEUSE (elle ne fait pas remonter
 * la conversation et ne notifie personne : l'appel est en cours, ses membres
 * le voient déjà). Rien en clair dans une conversation chiffrée de bout en bout.
 * Ne rejette jamais.
 */

export type CallReactionMessageInput = { readonly callId: string; readonly userId: string; readonly emoji: string };

export type CallReactionMessenger = (input: CallReactionMessageInput) => Promise<boolean>;

export type CallReactionMessengerDeps = {
  readonly prisma: Pick<PrismaClient, 'callSession'> & SystemNoticeDeps['prisma'];
  /** Lue à chaque réaction : le diffuseur se pose après la construction du gestionnaire d'appels. */
  readonly broadcast: () => SystemNoticeDeps['broadcast'] | null;
};

export function callReactionMessenger(deps: CallReactionMessengerDeps): CallReactionMessenger {
  const write = async ({ callId, userId, emoji }: CallReactionMessageInput): Promise<boolean> => {
    const call = await deps.prisma.callSession.findUnique({
      where: { id: callId },
      select: { conversationId: true, conversation: { select: { encryptionMode: true } } },
    });
    if (!call || isEndToEndMode(call.conversation?.encryptionMode)) return false;
    const author = await deps.prisma.participant.findFirst({
      where: { userId, conversationId: call.conversationId, ...PARTICIPATION_VIVANTE },
      select: { id: true },
    });
    if (!author) return false;
    const outcome = await postSystemNoticeWithOutcome(
      { prisma: deps.prisma, broadcast: deps.broadcast() ?? undefined },
      {
        conversationId: call.conversationId,
        senderParticipantId: author.id,
        content: emoji,
        metadata: { kind: CALL_REACTION_MESSAGE_KIND, callId },
        advanceConversationClock: false,
        authoredBy: 'member',
      },
    );
    return outcome.kind === 'written';
  };

  return (input) =>
    write(input).catch((error: unknown) => {
      logger.warn('call reaction message not written', {
        callId: input.callId,
        error: error instanceof Error ? error.message : String(error),
      });
      return false;
    });
}
