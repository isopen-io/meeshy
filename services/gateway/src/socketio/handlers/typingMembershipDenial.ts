import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { MeeshySocket as Socket } from '../typed-socket';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import {
  resolveMembershipDenialReason,
  type MembershipDenialReason,
} from '../utils/participant-resolver';
import { expireConversationRooms } from '../conversationRooms';
import type { SocketUser } from '../utils/socket-helpers';
import { enhancedLogger } from '../../utils/logger-enhanced.js';

const logger = enhancedLogger.child({ module: 'typingMembershipDenial' });

// Mêmes trois libellés que `ConversationHandler.handleConversationJoin` pour
// ces trois motifs — le client affiche `message` tel quel (voir
// `ConversationSocketHandler.handleSocketAccessRevoked` côté iOS).
const MEMBERSHIP_DENIAL_MESSAGE: Record<MembershipDenialReason, string> = {
  not_a_member: 'Vous n\'êtes pas membre de cette conversation',
  banned: 'Vous êtes banni de cette conversation',
  no_longer_member: 'Vous n\'êtes plus membre de cette conversation',
};

/**
 * `typing:start` refusé pour perte d'appartenance : le rendre VISIBLE.
 *
 * `resolveParticipant` filtre `isActive: true` dans sa requête : un `null`
 * ici ne distingue pas « jamais membre » de « retiré / banni / parti ».
 * `typing:start` était le SEUL gestionnaire gardé par l'appartenance sans
 * rappel pour le signaler — message / réaction / partage de position en
 * répondent tous par un acquittement. La room que la socket a rejointe à
 * l'authentification (`_joinUserConversations`) n'est jamais re-vérifiée
 * non plus, donc un ancien membre continue de recevoir `message:new` dans
 * une conversation où il ne peut plus écrire : le SEUL indice visible
 * côté client était l'indicateur de frappe manquant, en silence.
 *
 * Appeler qu'APRÈS un `resolveParticipant` qui a rendu `null` : cette
 * fonction ne sert qu'à NOMMER un refus déjà constaté, jamais à décider
 * seule de l'admission.
 *
 * Reusing `conversation:join-error` — not inventing a new channel — is
 * deliberate: web (`use-socket-cache-sync.ts`) and iOS
 * (`ConversationSocketHandler`/`MessageSocketManager`) already purge
 * their cache / close the open thread on a membership-denying reason,
 * via the shared `isMembershipDeniedJoinError()` policy. No new client
 * code is needed for the refusal to become visible.
 */
export async function signalTypingMembershipDenial(input: {
  readonly socket: Socket;
  readonly prisma: PrismaClient;
  readonly userIdOrToken: string;
  readonly userId: string;
  readonly connectedUser: Pick<SocketUser, 'isAnonymous' | 'participantId' | 'id'>;
  readonly conversationId: string;
}): Promise<void> {
  const { socket, prisma, userIdOrToken, userId, connectedUser, conversationId } = input;

  // La room est une autorisation mise en cache (#5947) : une non-appartenance
  // PROUVÉE ici l'expire, sinon l'ancien membre reçoit encore le fil.
  //
  // **Dans son PROPRE try** (#6051). Cette expiration a été insérée en
  // AMONT du signal qu'elle accompagne, sous un `catch` englobant qui se
  // contente de journaliser : un adapter qui refuse, un socket déjà
  // parti, et le refus n'était plus signalé DU TOUT — le silence exact
  // que #5947 existait pour finir.
  //
  // Les deux gestes n'ont pas la même raison et ne doivent donc pas
  // partager un sort : le `leave` est une mesure de SÉCURITÉ (cesser de
  // livrer le fil à un ancien membre), l'`emit` est ce qui rend le refus
  // VISIBLE et déclenche la purge de cache côté web et iOS
  // (`isMembershipDeniedJoinError`). L'échec du premier ne peut pas
  // emporter le second.
  try {
    await expireConversationRooms(socket, conversationId);
  } catch (error) {
    logger.error('typing:start — expiration de la room échouée, le refus est signalé quand même', {
      error, userId: userIdOrToken, conversationId
    });
  }
  const reason = await resolveMembershipDenialReason({
    prisma,
    conversationId,
    isAnonymous: connectedUser.isAnonymous,
    // Même repli que `resolveParticipant`, pour la même raison.
    anonymousParticipantId: connectedUser.participantId || connectedUser.id,
    userId,
  });
  logger.warn('typing:start — not a participant in conversation', { userId, conversationId, reason });
  socket.emit(SERVER_EVENTS.CONVERSATION_JOIN_ERROR, {
    conversationId,
    reason,
    message: MEMBERSHIP_DENIAL_MESSAGE[reason],
  });
}
