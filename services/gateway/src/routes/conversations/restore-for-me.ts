import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import type { PrismaClient } from '@meeshy/shared/prisma/client';

import { UnifiedAuthRequest } from '../../middleware/auth';
import { enhancedLogger } from '../../utils/logger-enhanced.js';
import { sendSuccess, sendInternalError, sendNotFound, sendForbidden, sendBadRequest, sendError, sendUnauthorized } from '../../utils/response';
import { AUTH_ERROR_CODES } from '../../utils/auth-error-codes';
import { invalidateParticipantLookup } from '../../utils/participant-lookup-cache';
import { unsetOrNull } from '../../utils/prisma-unset';
import { MemberRole, isMemberCreator, memberRoleCasings } from '@meeshy/shared/types/role-types';
import { SERVER_EVENTS, type ConversationRestoredEventData } from '@meeshy/shared/types/socketio-events';
import { broadcastToUser } from '../../utils/socket-broadcast';
import { announceConversationLanguageChange } from '../../services/message-translation/conversationLanguageChanges';
import { planSalonReturn } from '../../services/conversations/communityMembershipSync';
import { checkSalonEntry, SALON_ENTRY_UNVERIFIABLE } from '../../services/conversations/salonEntryConfirmation';
import { PARTICIPATION_VIVANTE } from './utils/access-control';
import { rejoinRestoredMembership } from './utils/rejoin-restored-membership';
import { emptyDirectVisibility } from './utils/list-viewer-scope';
import { noteConversationRestored } from '../../services/conversations/conversationReturned';
import { loadOwnClocks } from '../../services/conversations/ownClock';
import { returningMemberRefusalFor } from '../../services/conversations/newMemberAdmission';
import { cutClearTalkieOnEndToEndReturn, pairsSealedBeforeReturn } from '../../services/conversations/endToEndReturnTalkieCut';

const logger = enhancedLogger.child({ module: 'ConversationRestoreForMe' });

function refuseNonMemberReturn(reply: FastifyReply): void {
  return sendForbidden(reply, 'Only members of this community can return to its conversations', { code: 'COMMUNITY_MEMBERS_ONLY' });
}

function refuseBannedRestore(reply: FastifyReply): void {
  return sendForbidden(reply, 'You are banned from this conversation', { code: 'BANNED' });
}

/**
 * Le rang que la restauration réécrit : aucun, sauf celui d'un créateur dont le fil a
 * trouvé un autre créateur pendant son absence. `delete-for-me` cède désormais le rang
 * avec la promotion ; les lignes d'avant le portent encore, et se rattrapent ici.
 */
async function rankOnReturn(
  prisma: PrismaClient,
  { id, role, conversationId }: { readonly id: string; readonly role: string | null; readonly conversationId: string },
): Promise<MemberRole | undefined> {
  if (!isMemberCreator(role ?? MemberRole.MEMBER)) return undefined;
  const successor = await prisma.participant.findFirst({
    where: { conversationId, ...PARTICIPATION_VIVANTE, id: { not: id }, role: { in: memberRoleCasings([MemberRole.CREATOR]) } },
    select: { id: true },
  });
  return successor ? MemberRole.MEMBER : undefined;
}

/**
 * **Le NOYAU du geste « restaurer cette conversation pour moi »** — jumeau
 * exact de `performConversationDeleteForMe` (`delete-for-me.ts`), qui porte
 * l'autre moitié.
 *
 * Extrait de `routes/user-deletions.ts` par #16964, et pour la raison que le
 * dépôt impose : ce fichier était à 999 lignes, soit le seuil au-delà duquel
 * un découpage se justifie sans se discuter, et « ajouter à un fichier déjà
 * hors budget est interdit — on extrait d'abord, on ajoute ensuite ». Le geste
 * est le même, à la jonction de room près.
 *
 * Les cinq refus, dans cet ordre, et chacun pour sa raison :
 * ligne non supprimée · banni (#10436) · conversation CLOSE (un geste
 * personnel ne rouvre jamais un fil que la route canonique a fermé pour tout
 * le monde) · salon dont l'appelant n'est plus membre · tête-à-tête chiffré de
 * bout en bout dont l'appelant n'était pas de la paire à l'activation (#16188,
 * audit de #19080 E1 : la règle de la paire ne comptait que les actifs).
 */
export async function restoreConversationForMe(
  ctx: { readonly fastify: FastifyInstance; readonly prisma: PrismaClient },
  request: FastifyRequest<{ Params: { conversationId: string } }>,
  reply: FastifyReply,
): Promise<unknown> {
  const { fastify, prisma } = ctx;
    try {
      const { conversationId } = request.params;
      const authRequest = request as UnifiedAuthRequest;
      const userId = authRequest.authContext.userId;
      // Sans identifiant, Prisma oublierait le filtre et rendrait la participation de quelqu'un d'autre.
      if (!userId) return sendUnauthorized(reply, 'Authentication required', { code: AUTH_ERROR_CODES.UNAUTHORIZED });

      const participant = await prisma.participant.findFirst({
        where: { conversationId, userId },
        select: {
          id: true,
          role: true,
          deletedForMe: true,
          bannedAt: true,
          language: true,
          conversation: { select: { isActive: true, communityId: true, type: true, encryptionMode: true, encryptionEnabledAt: true, deletedAt: true } },
        },
      });

      if (!participant || !participant.deletedForMe) {
        return sendBadRequest(reply, 'Conversation is not deleted');
      }

      // #10436 — un banni ne se restaure pas. Supprimer pour soi désactive la
      // ligne ; un bannissement posé ENSUITE n'écrit que `bannedAt`
      // (`resolveBanWrite`, la ligne étant déjà inactive). Rallumer
      // `isActive` ici rendait la ligne active ET bannie, lue comme vivante
      // par toute lecture `userId + isActive: true` (liste, envoi, push).
      // Même refus que l'entrée par lien (`linkAdmission.ts`, code BANNED).
      if (participant.bannedAt) {
        return refuseBannedRestore(reply);
      }

      // Restaurer un participant dont la conversation a été CLOSE (dernier
      // membre parti, ou DM vide clos — les deux branches de
      // `performConversationDeleteForMe`) rouvrirait pour tout le monde un
      // fil que la route canonique a fermé délibérément : un geste
      // personnel ne doit jamais avoir un effet collectif. La conversation
      // reste irrécupérable par ce chemin — seule une action
      // d'administration distincte peut rouvrir une conversation fermée.
      if (!participant.conversation.isActive) {
        return sendBadRequest(reply, 'Conversation is closed and cannot be restored');
      }

      const salonReturn = await planSalonReturn(prisma, { communityId: participant.conversation.communityId, userId });
      if (salonReturn.admission.kind !== 'admitted') return refuseNonMemberReturn(reply);

      const pairRefusal = await returningMemberRefusalFor(prisma, {
        conversationId,
        conversation: participant.conversation,
        returningUserId: userId,
        leftAt: participant.deletedForMe,
      });
      if (pairRefusal) {
        const details = pairRefusal.existingConversationId ? { existingConversationId: pairRefusal.existingConversationId } : undefined;
        return sendError(reply, 409, pairRefusal.message, { code: pairRefusal.code, details });
      }

      // La garde est AUSSI dans le `where` : un bannissement tombé entre la
      // lecture ci-dessus et cette écriture ne doit pas être rallumé. La
      // ligne ne s'apparie plus, Prisma lève P2025, et la route refuse.
      // #10443 — P2025 dit seulement « plus d'appariement » : bannie, OU
      // disparue. La route relit la ligne pour rendre la vraie cause.
      // #23572 — la paire se juge sur l'état d'AVANT l'écriture.
      const sealedBefore = await pairsSealedBeforeReturn(prisma, { conversationId, conversation: participant.conversation, returningUserId: userId });
      const rank = await rankOnReturn(prisma, { id: participant.id, role: participant.role, conversationId });
      try {
        await prisma.participant.update({
          where: { id: participant.id, ...unsetOrNull('bannedAt') },
          data: { deletedForMe: null, isActive: true, role: rank },
        });
      } catch (error) {
        if ((error as { code?: unknown } | null)?.code === 'P2025') {
          const current = await prisma.participant.findFirst({
            where: { id: participant.id },
            select: { bannedAt: true },
          });
          if (current?.bannedAt) return refuseBannedRestore(reply);
          return sendNotFound(reply, 'Participation not found', { code: 'NOT_FOUND' });
        }
        throw error;
      }
      // Miroir exact du DELETE ci-dessus : sans cette invalidation, le
      // cache de lookup continuerait de répondre "inactif" pour CE
      // participant jusqu'à l'expiration de son TTL, alors que la ligne
      // vient d'être réactivée.
      // #20890 — un retrait de la communauté commis entre le verdict et cette
      // écriture ne laisse pas la ligne rallumée : elle se referme, avant toute annonce.
      const check = await checkSalonEntry(prisma, { ...salonReturn, userId, participantId: participant.id, conversationId, now: new Date(), withdrawTo: { deletedForMe: participant.deletedForMe } });
      if (check === 'withdrawn') return refuseNonMemberReturn(reply);
      // #20930 — la relecture a levé : la ligne est rendue « supprimée pour moi », et on réessaie.
      if (check === 'unverifiable') {
        return sendError(reply, SALON_ENTRY_UNVERIFIABLE.status, SALON_ENTRY_UNVERIFIABLE.message, { code: SALON_ENTRY_UNVERIFIABLE.code });
      }
      invalidateParticipantLookup(participant.id, conversationId);
      const ownIds = [...(await loadOwnClocks(prisma, userId)).keys()];
      await noteConversationRestored(prisma, { userId, conversationId, visible: { OR: emptyDirectVisibility(userId, ownIds) } });
      announceConversationLanguageChange({ kind: 'arrival', conversationId, language: participant.language, readerUserId: userId });

      // #4344 — jumeau de l'émission `CONVERSATION_DELETED` que
      // `performConversationDeleteForMe` diffuse après SA persistance
      // (`conversations/delete-for-me.ts`) : sans elle, restaurer une
      // conversation sur UN appareil ne l'annonçait à AUCUN autre — la ligne
      // `Participant` venait d'être réactivée en base, mais rien ne le
      // disait aux autres sessions du même utilisateur. Diffusée sur SA
      // SEULE room personnelle (`ROOMS.user`, via `broadcastToUser`),
      // jamais celle de la conversation : c'est un fait PERSONNEL (ce que
      // CE participant voit), symétrique à `CONVERSATION_DELETED`, pas un
      // fait partagé par le fil — aucun autre membre n'a besoin de le
      // savoir, la conversation ne les a jamais quittés. Émise APRÈS la
      // persistance et son invalidation de cache ci-dessus, jamais avant :
      // une annonce ne précède pas la durabilité du fait qu'elle annonce
      // (même discipline que `delete-for-me.ts`). `broadcastToUser` est la
      // porte typée (`socketio/serverEmit.ts`) qu'emprunte déjà sa jumelle
      // `restoreMessageForUser` (`services/personalMessageVisibilitySync.ts`)
      // pour le même verbe côté message — jamais un `Server` nu de
      // socket.io, et jamais un échec de diffusion ne fait échouer cette
      // route (best-effort, comme documenté sur `broadcastToUser`).
      // #16964 — l'inverse exact de l'éviction que `delete-for-me` a
      // faite, appelé APRÈS une restauration effective et AVANT la
      // diffusion. Les deux règles et ce que coûtait l'oubli :
      // `utils/rejoin-restored-membership.ts`.
      await rejoinRestoredMembership(fastify, { roomKey: userId, conversationId });
      await cutClearTalkieOnEndToEndReturn(prisma, { conversationId, conversation: participant.conversation, returningUserId: userId, sealedBefore });

      const restoredPayload: ConversationRestoredEventData = { userId, conversationId };
      broadcastToUser(fastify, userId, SERVER_EVENTS.CONVERSATION_RESTORED, restoredPayload);

      logger.info('Conversation restored', { conversationId });

      return sendSuccess(reply, { message: 'Conversation restored' });
    } catch (error) {
      logger.error('Error restoring conversation for user', error as Error);
      return sendInternalError(reply, 'Internal server error');
    }
}
