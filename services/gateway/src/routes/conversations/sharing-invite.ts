import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { decideDirectOpening, requestRecipientFields } from '../../services/messaging/messageRequests';
import { MemberRole } from '@meeshy/shared/types/role-types';
import { actorHasMinimumRole } from '@meeshy/shared/utils/conversation-authority';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { newMemberRefusal } from '../../services/conversations/newMemberAdmission';
import { PARTICIPATION_VIVANTE } from './utils/access-control';
import { UnifiedAuthRequest } from '../../middleware/auth';
import {
  conversationParticipantSchema,
  errorResponseSchema
} from '@meeshy/shared/types/api-schemas';
import { givenBackOnFailure, spendCommunitySalonAdmission, spendCommunitySalonAdmissionUndoable } from '../../services/conversations/communitySalonAdmissionBudget';
import { refuseCommunityAddition } from '../../utils/community-addition-budget';
import { sendSuccess, sendBadRequest, sendUnauthorized, sendForbidden, sendNotFound, sendInternalError, sendError } from '../../utils/response';
import { refuserCommeIntrouvable } from './utils/access-control';
import { invalidateParticipantLookup } from '../../utils/participant-lookup-cache';
import { postJoinSystemMessage } from '../../services/conversations/joinSystemMessage';
import { noticeActor } from '../../services/conversations/conversationNotice';
import { NEW_MEMBER_PERMISSIONS } from '../../services/participantRights';
import {
  resolveConversationEntry,
  REJOIN_PARTICIPANT_STATE,
  REJOIN_WITHOUT_LINK
} from '../../services/conversations/conversationEntryAdmission';
import { commitParticipantRejoin } from '../../services/conversations/rejoinParticipantWrite';
import { RECIPIENT_LANG_SELECT, recipientLanguage } from '../../utils/recipient-language';
import { announceConversationLanguageChange } from '../../services/message-translation/conversationLanguageChanges';
import { announceMembershipAdmission } from './membershipAdmissionFanOut';
import { enhancedLogger } from '../../utils/logger-enhanced.js';
import { EngagementService } from '../../services/engagement/EngagementService';
import { serializeConversationParticipant, type SerializableParticipantRow } from '@meeshy/shared/utils/participant-helpers';
import { getPresenceVisibilityService } from '../../services/PresenceVisibilityService';
import { viewerFromRequest } from '../users/presence-gate';
import {
  applyCommunityAdmission,
  loadSalonCommunity,
  planSalonEntry,
} from '../../services/conversations/communityMembershipSync';
import { communityMemberAnnouncerFrom } from '../../services/community-member-broadcast';
import { admitAndCheckSalonEntry, SALON_ENTRY_UNVERIFIABLE } from '../../services/conversations/salonEntryConfirmation';

const logger = enhancedLogger.child({ module: 'ConversationInviteRoute' });

/**
 * L'enveloppe rendue par `POST /conversations/:id/new-link`.
 *
 * Exportée pour être exerçable : un test de route mocke `sendSuccess` et
 * n'exerce donc JAMAIS le schéma de réponse — or c'est là que vivait le défaut.
 *
 * Ce schéma déclarait `data: { properties: { link: { type: 'object' } } }`,
 * ce qui se trompait deux fois sur la seule clé nommée : `link` est la chaîne
 * de l'URL d'invitation (sérialisée contre un schéma d'objet, elle sortait
 * `{}`), et `code` / `shareLink` n'étaient pas déclarés du tout, donc retirés.
 * La création rendait `{"success":true,"data":{"link":{}}}` — ni lien, ni code,
 * ni réglages.
 *
 * Les trois clients créent aujourd'hui leurs liens par `POST /links`, ce qui a
 * laissé le défaut vivre sans victime. La porte reste servie : elle doit rendre
 * ce qu'elle produit.
 */

/**
 * `POST /conversations/:id/invite` — un inscrit ajouté par un membre. Extrait
 * de `sharing.ts` (budget de taille), qui garde les liens de partage.
 */
export function registerInviteRoute(
  fastify: FastifyInstance,
  prisma: PrismaClient,
  engagement: Pick<EngagementService, 'recordActivity'>
) {
  // Route pour inviter un utilisateur à une conversation
  fastify.post('/conversations/:id/invite', {
    schema: {
      description: 'Invite a user to join a conversation - creates membership and sends notification',
      tags: ['conversations', 'participants'],
      summary: 'Invite user to conversation',
      params: {
        type: 'object',
        required: ['id'],
        properties: {
          id: { type: 'string', description: 'Conversation ID' }
        }
      },
      body: {
        type: 'object',
        required: ['userId'],
        properties: {
          userId: { type: 'string', description: 'ID of user to invite' }
        }
      },
      response: {
        200: {
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: {
              type: 'object',
              properties: {
                message: { type: 'string', example: 'User invited successfully' },
                // `membership` déclaré / `member` envoyé : le nouvel adhérent
                // n'a JAMAIS atteint le fil. Aligné sur le nom que portent ses
                // deux voisines (`PATCH …/role`, la liste) — on ne casse pas un
                // contrat qui n'a jamais été honoré.
                participant: conversationParticipantSchema
              }
            }
          }
        },
        400: errorResponseSchema,
        401: errorResponseSchema,
        403: errorResponseSchema,
        404: errorResponseSchema,
        429: errorResponseSchema,
        500: errorResponseSchema,
        // #20930 — la relecture de l'appartenance à la communauté a levé : réessayer.
        503: errorResponseSchema
      }
    },
    onRequest: [fastify.authenticate]
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const authContext = (request as UnifiedAuthRequest).authContext;
      if (!authContext || !authContext.isAuthenticated || !authContext.registeredUser) {
        return sendUnauthorized(reply, 'User not authenticated');
      }

      const { id: conversationId } = request.params as { id: string };
      const { userId } = request.body as { userId: string };
      const inviterId = authContext.userId;

      // Vérifier que la conversation existe
      const conversation = await fastify.prisma.conversation.findUnique({
        where: { id: conversationId },
        include: {
          participants: {
            // #20104 — la PARTICIPATION VIVANTE, et dans la CLAUSE : c'est le
            // seul endroit qu'un balayage de source sait lire (#20050). Cette
            // liste a UN consommateur dans cette route — la porte de l'inviteur
            // vingt lignes plus bas — et un membre actif-et-banni la franchissait,
            // faisant entrer qui il veut dans une conversation dont il est exclu ;
            // « inviter » écrit ici un `Participant` immédiatement ACTIF.
            //
            // L'inventaire du cliquet d'audiences classait ce site
            // « porte-sur-un-sur-ensemble » en interdisant de resserrer, au motif
            // que « la même lecture tient `newMemberRefusal`, un refus par
            // égalité exacte ». **Mesuré faux** : `newMemberRefusal` ne lit que
            // `type` et `encryptionMode` (`conversations/newMemberAdmission.ts`)
            // — le tête-à-tête chiffré de #16188 se tient par `isEndToEndDirect`,
            // qui ne compte personne. Et `resolveConversationEntry` relit ses
            // propres lignes avec leur `bannedAt` ; `isConversationClosed` ne lit
            // que des colonnes de la conversation. Aucun refus ne dépend du
            // sur-ensemble ici, donc rien n'oblige à juger la loi en code.
            where: { ...PARTICIPATION_VIVANTE, type: 'user' },
            select: {
              id: true,
              userId: true,
              role: true,
              // #7593 — l'inviteur est l'ACTEUR de l'avis : « Demo a ajouté X ».
              displayName: true,
              user: {
                select: {
                  id: true,
                  username: true,
                  role: true
                }
              }
            }
          }
        }
      });

      if (!conversation) {
        return refuserCommeIntrouvable(reply);
      }

      // Vérifier que l'inviteur est membre de la conversation
      const inviterMember = conversation.participants.find(m => m.userId === inviterId);
      if (!inviterMember) {
        return sendForbidden(reply, 'Vous n\'êtes pas membre de cette conversation');
      }

      // #17117 — une conversation externe n'a qu'un membre Meeshy, son ouvreur ;
      // #16188 — un tête-à-tête chiffré de bout en bout reste à deux.
      const closedToNewMembers = newMemberRefusal(conversation);
      if (closedToNewMembers) {
        return sendError(reply, 409, closedToNewMembers.message, { code: closedToNewMembers.code });
      }

      // #4557 — **MODERATOR, le même plancher que `POST …/participants`.**
      //
      // Cette porte exigeait ADMIN pour un geste dont l'autre se contente d'un
      // modérateur, alors que les deux produisent la MÊME ligne : ni l'une ni
      // l'autre ne crée d'invitation EN ATTENTE — elles écrivent un
      // `Participant` immédiatement ACTIF, `role: 'member'`, avec la table
      // `NEW_MEMBER_PERMISSIONS` du site unique (#4174), par le même
      // `resolveConversationEntry`. « Inviter » nomme ici un ajout direct.
      //
      // Le rang plus haut ne retenait donc rien : un modérateur à qui cette
      // porte refusait quelqu'un l'ajoutait par l'autre, dans la seconde, avec
      // les mêmes droits et un éventail de diffusion PLUS complet. C'était une
      // incohérence (dimension 6), pas une protection.
      //
      // L'alignement se fait vers le BAS, seul sens non régressif : monter
      // `participants` à ADMIN retirerait aux modérateurs une capacité VIVANTE
      // — les trois clients passent par cette porte-là — pour fermer une porte
      // que plus aucun client n'appelle. Le plancher LUI-MÊME (un modérateur
      // peut-il ajouter ?) est inchangé ; le déplacer serait une décision
      // produit. Gardé par `conversation-new-member-rights-parity.test.ts`,
      // qui COMPARE les deux portes — un témoin posé sur une seule ne pourrait
      // pas rougir d'une redivergence.
      const canInvite = actorHasMinimumRole(
        {
          conversationRole: inviterMember.role,
          platformRole: authContext.registeredUser.role,
        },
        MemberRole.MODERATOR,
      );

      if (!canInvite) {
        return sendForbidden(reply, 'Vous n\'avez pas les permissions pour inviter des utilisateurs');
      }

      // Vérifier que l'utilisateur à inviter existe
      const userToInvite = await fastify.prisma.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          username: true,
          displayName: true,
          firstName: true,
          lastName: true,
          ...RECIPIENT_LANG_SELECT,
          deactivatedAt: true
        }
      });

      // #16695 — entrer dans un salon d'une communauté privée, c'est y être
      // admis : la loi de `POST …/participants` et de la création, une fois.
      const community = await loadSalonCommunity(fastify.prisma, { communityId: conversation.communityId, actorId: inviterId });

      if (!userToInvite) {
        // #20703 — un identifiant sans compte se paie comme un compte non
        // ajoutable : sans quoi la différence de débit dirait lequel existe.
        if (community) {
          const budget = await spendCommunitySalonAdmission(fastify, inviterId, { kind: 'refused', reason: 'not-addable', attempted: 1 });
          if (!budget.allowed) return refuseCommunityAddition(reply, budget.retryAfter);
        }
        return sendNotFound(reply, 'User not found');
      }
      // #14107 (MSG-03, RG-22) — invité par quelqu'un qui n'est pas au moins sa
      // Connaissance : il entre par sa boîte de demandes, et l'invitation ne s'annonce pas.
      const opening = await decideDirectOpening(fastify.prisma, { senderId: inviterId, recipientId: userId });

      // `conversation.participants` est chargé sous `PARTICIPATION_VIVANTE`
      // (#20104, et sous `isActive` nu avant lui) : il ne peut donc PAS voir la
      // ligne d'un banni ni celle d'un ancien membre, et le `create` qui suivait
      // leur fabriquait une ligne neuve et active — un bannissement défait sans
      // passer par `POST …/unban`, plus une seconde ligne `Participant` pour la
      // même paire. Resserrer la clause ÉLARGIT ce que cette note décrit : un
      // banni y était déjà invisible, un membre désactivé aussi.
      const entry = await resolveConversationEntry({
        prisma: fastify.prisma,
        conversationId,
        userId,
        // Déjà chargée pour vérifier l'appartenance de l'inviteur — inviter dans
        // un fil terminé donnait une ligne active dans une conversation que
        // `GET /conversations` ne rend plus et où le premier message est refusé.
        conversation,
      });

      if (entry.outcome === 'closed') {
        return sendError(reply, 410, 'Cette conversation est terminée');
      }

      if (entry.outcome === 'banned') {
        return sendForbidden(reply, 'This user is banned from the conversation — lift the ban first');
      }

      if (entry.outcome === 'already-member') {
        return sendBadRequest(reply, 'This user is already a member of the conversation');
      }

      const communityAdmission = await planSalonEntry(fastify.prisma, community, { kind: 'registered', userId });
      // #20703 — la faire entrer sans son accord est un ajout : il se paie
      // avant d'écrire, comme à `POST …/participants`.
      const spend = community ? await spendCommunitySalonAdmissionUndoable(fastify, inviterId, communityAdmission) : null;
      if (spend && !spend.verdict.allowed) return refuseCommunityAddition(reply, spend.verdict.retryAfter);
      // #20740 — payé pour une écriture qui n'a pas lieu : le débit se rend.
      const giveBack = async (): Promise<void> => {
        await spend?.rendre().catch((error: unknown) => logger.warn('community addition budget not given back', { conversationId, error }));
      };
      if (communityAdmission.kind === 'refused') {
        return communityAdmission.reason === 'invite-forbidden'
          ? sendForbidden(reply, 'Only admins and moderators can add people to a private community', { code: 'COMMUNITY_INVITE_FORBIDDEN' })
          : sendNotFound(reply, 'User not found');
      }

      // #4174 — la table de droits vient du site UNIQUE
      // (`services/participantRights.ts`). Elle était écrite ICI, et elle
      // DIFFÉRAIT de celle que `POST …/participants` posait pour le même
      // geste : `canSendVideos` et `canSendAudios` y valaient `false`. Le
      // même utilisateur, ajouté au même groupe, recevait donc des droits
      // différents selon le bouton employé — alors que les deux portes
      // partagent le résolveur d'admission, produisent la même ligne de rôle
      // `member`, et sont déclenchées par le même écran.
      const invitedMemberFields = {
        type: 'user',
        displayName: userToInvite.displayName || userToInvite.username,
        role: 'member',
        // #9711 — la langue de l'INVITÉ, descendue de son prisme, jamais le
        // défaut `"en"` du schéma.
        language: recipientLanguage(userToInvite, 'fr'),
        permissions: { ...NEW_MEMBER_PERMISSIONS },
        ...requestRecipientFields(opening, new Date(), inviterId)
      };

      // La mise en garde qui vivait ici — « ne rien charger qu'aucune surface ne
      // sert, sinon le jour où la dérive `member`/`membership` est corrigée, la
      // présence brute d'un invité part sur le fil » — est LEVÉE, parce que le
      // jour est arrivé et que le gate arrive avec. Le rang ne part plus jamais
      // brut : `serializeConversationParticipant` est le seul chemin vers le fil,
      // et il exige qu'on lui passe la visibilité.
      const invitedMemberInclude = {
        user: {
          select: {
            id: true,
            username: true,
            displayName: true,
            firstName: true,
            lastName: true,
            avatar: true,
            role: true,
            systemLanguage: true,
            regionalLanguage: true,
            customDestinationLanguage: true,
            createdAt: true,
            updatedAt: true
          }
        }
      };

      // #19688 — la garde est AUSSI dans le `where` de l'écriture : un
      // bannissement commis entre la décision ci-dessus et cette ligne ne doit
      // pas être rallumé. Le refus est celui que la porte rend déjà en amont.
      const rejoin = entry.outcome === 'rejoin' && entry.participantId
        ? await givenBackOnFailure(spend, commitParticipantRejoin<SerializableParticipantRow>({
            prisma: fastify.prisma,
            participantId: entry.participantId,
            data: { ...REJOIN_PARTICIPANT_STATE, ...invitedMemberFields, ...REJOIN_WITHOUT_LINK },
            include: invitedMemberInclude
          }))
        : null;
      if (rejoin && rejoin.outcome !== 'rejoined') await giveBack();
      if (rejoin?.outcome === 'banned') {
        return sendForbidden(reply, 'This user is banned from the conversation — lift the ban first');
      }
      if (rejoin?.outcome === 'vanished') {
        return sendNotFound(reply, 'User not found');
      }

      const newMember = rejoin
        ? rejoin.participant
        : await givenBackOnFailure(spend, fastify.prisma.participant.create({
            data: {
              conversationId: conversationId,
              userId: userId,
              ...invitedMemberFields,
              joinedAt: new Date(),
              isActive: true
            },
            include: invitedMemberInclude
          }));

      if (entry.outcome === 'rejoin' && entry.participantId) {
        invalidateParticipantLookup(entry.participantId, conversationId);
      }
      // #16711 — retirée de la communauté pendant l'invitation : la ligne se referme, rien ne s'annonce.
      // #20900 — une adhésion qui lève referme la ligne aussi, et le débit se rend.
      const check = await givenBackOnFailure(spend, admitAndCheckSalonEntry(fastify.prisma, {
        community, admission: communityAdmission, userId, participantId: newMember.id, conversationId, now: new Date(),
        // #20933 — une réintégration démentie rend la ligne à son état d'avant.
        withdrawTo: entry.departure,
        // #20993 — et seulement sur une ligne qui porte encore ce que cette invitation a écrit.
        wrote: entry.outcome === 'rejoin' ? { ...invitedMemberFields, ...REJOIN_WITHOUT_LINK } : invitedMemberFields,
      }, (guard) => applyCommunityAdmission(fastify.prisma, guard.communityId, communityAdmission, communityMemberAnnouncerFrom(fastify))));
      if (check === 'withdrawn') return sendForbidden(reply, 'This user is no longer a member of the community', { code: 'COMMUNITY_MEMBERS_ONLY' });
      // #20930 — la relecture a levé : la ligne s'est refermée, mais rien n'est refusé — on réessaie.
      if (check === 'unverifiable') {
        return sendError(reply, SALON_ENTRY_UNVERIFIABLE.status, SALON_ENTRY_UNVERIFIABLE.message, { code: SALON_ENTRY_UNVERIFIABLE.code });
      }
      announceConversationLanguageChange({ kind: 'arrival', conversationId, language: invitedMemberFields.language, readerUserId: userId });

      // `social.conversation_invite` (#8959) — même crédit que
      // `POST …/participants` : une fois par personne et par conversation.
      if (inviterId && inviterId !== userId) {
        engagement
          .recordActivity(inviterId, 'social.conversation_invite', { targetId: `${conversationId}:${userId}` })
          .catch((err: unknown) => logger.warn('engagement social.conversation_invite failed', { err }));
      }

      // Auto-join the invited user's currently-connected sockets to the
      // conversation room so they receive message:new events immediately
      // without a reconnect (mirrors POST /conversations/:id/participants).
      //
      // #18384 — AVANT le message d'arrivée, qui part sur `conversation:<id>` :
      // tant que la socket de l'invité n'y est pas, il ne reçoit pas son propre
      // message d'arrivée, et la file hors ligne ne le rattrape pas (il figure
      // déjà dans `connectedUsers`, sans marqueur d'injoignabilité).
      // ATTENDUE, et fail-OPEN : l'invitation est déjà persistée.
      const inviteSocketManager = fastify.socketIOHandler?.getManager();
      if (inviteSocketManager) {
        await inviteSocketManager.joinUserToConversationRoom(userId, conversationId).catch(
          (err: unknown) => logger.error('Failed to auto-join invited user to conversation room', err as Error)
        );
      }

      // Annoncer l'arrivée — troisième des quatre portes, même loi.
      await postJoinSystemMessage(
        {
          prisma: fastify.prisma,
          broadcast: (message, targetConversationId) =>
            fastify.socketIOHandler?.getManager()?.broadcastMessage(message as never, targetConversationId)
              ?? Promise.resolve()
        },
        {
          conversationId,
          participantId: newMember.id,
          displayName: invitedMemberFields.displayName,
          isAnonymous: false,
          viaShareLink: false,
          addedBy: noticeActor(inviterMember)
        }
      );

      // #17032 — les TROIS diffusions d'adhésion, par leur site UNIQUE. #16837
      // en avait rapatrié UNE (l'arrivée) ; les deux autres étaient encore
      // derrière, et l'une d'elles — `conversation:new` — est **la seule qui
      // CRÉE la ligne de liste** de l'invité. Sans elle, l'invité connecté
      // voyait ses sockets jointes à la room et recevait les `message:new`,
      // pendant que sa liste ne connaissait pas la conversation ; une
      // invitation de GROUPE n'avait aucun canal de découverte, la
      // notification n'étant créée que pour un tête-à-tête.
      //
      // La jumelle avait été ouverte et à moitié reprise, et le commentaire de
      // l'auto-join ci-dessus l'annonçait : « mirrors
      // POST /conversations/:id/participants ». La question juste n'était pas
      // « que fait la jumelle pour mon problème ? » mais « que fait-elle, tout
      // court, APRÈS cette écriture ? » — et elle se répond en lisant sa suite
      // ligne à ligne.
      await announceMembershipAdmission({
        prisma: fastify.prisma,
        io: inviteSocketManager?.getIO?.(),
        conversationId,
        arrival: {
          userId,
          displayName: invitedMemberFields.displayName,
          joinedAt: newMember.joinedAt ?? new Date(),
        },
        actorUserId: inviterId,
        onError: (error) => logger.warn('membership admission fan-out failed on invite', { userId, conversationId, err: error }),
      });

      // Envoyer une notification à l'utilisateur invité
      const notificationService = opening.kind === 'direct' ? fastify.notificationService : undefined;
      if (notificationService) {
        try {
          // Récupérer les informations de l'inviteur
          const inviter = await fastify.prisma.user.findUnique({
            where: { id: inviterId },
            select: {
              username: true,
              displayName: true,
              avatar: true
            }
          });

          if (inviter) {
            await notificationService.createConversationInviteNotification({
              invitedUserId: userId,
              inviterId: inviterId,
              inviterUsername: inviter.displayName || inviter.username,
              inviterAvatar: inviter.avatar || undefined,
              conversationId: conversationId,
              conversationTitle: conversation.title,
              conversationType: conversation.type
            });
            logger.debug('Notification invitation envoyée');
          }
        } catch (notifError) {
          logger.error('Erreur envoi notification invitation', notifError as Error);
          // Ne pas bloquer l'invitation
        }
      }

      // PERFORMANCE: Invalider le cache d'autocomplete car la liste des membres a changé
      const mentionService = fastify.mentionService;
      if (mentionService) {
        try {
          await mentionService.invalidateCacheForConversation(conversationId);
          logger.debug('Cache autocomplete invalidé');
        } catch (cacheError) {
          logger.error('Erreur invalidation cache', cacheError as Error);
          // Ne pas bloquer l'invitation
        }
      }

      // Régime STRICT (2026-08-25) : partager une conversation n'ouvre plus
      // rien — la réponse à l'inviteur montre la présence de l'invité selon
      // SA propre autorisation (soi/ADMIN+/ami), jamais sur la seule
      // co-participation qu'il vient de créer.
      const inviteViewer = viewerFromRequest(request);
      const invitePresenceVis = await getPresenceVisibilityService(prisma).resolveForTarget(
        inviteViewer,
        { id: userId, deactivatedAt: userToInvite.deactivatedAt ?? null }
      );

      return sendSuccess(reply, {
        participant: serializeConversationParticipant(newMember, {
          presence: invitePresenceVis
        }),
        message: `${userToInvite.displayName || userToInvite.username} a été invité à la conversation`
      });

    } catch (error) {
      logger.error('Erreur invitation', error as Error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });
}
