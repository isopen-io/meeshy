/**
 * Routes API REST pour les réactions emoji sur les messages
 *
 * Routes:
 * - POST /api/reactions - Ajouter une réaction
 * - DELETE /api/reactions/:messageId/:emoji - Supprimer une réaction
 * - GET /api/reactions/:messageId - Récupérer les réactions d'un message
 * - GET /api/reactions/user/:userId - Récupérer les réactions d'un utilisateur
 */

import { FastifyInstance } from 'fastify';
import { createUnifiedAuthMiddleware, UnifiedAuthRequest } from '../middleware/auth.js';
import { logError } from '../utils/logger.js';
import {
  sendSuccess,
  sendBadRequest,
  sendForbidden,
  sendNotFound,
  sendInternalError,
  sendError,
  sendConflict,
} from '../utils/response.js';
import { ReactionService, CLOSED_CONVERSATION_REACTION_ERROR } from '../services/ReactionService.js';
import { ConflictError } from '../errors/custom-errors.js';
import { CONVERSATION_CLOSED_EDIT_MESSAGE } from '../services/messaging/messageEditAdmission.js';
import { notifyReactionAdded, notifyReactionRemoved } from '../services/notifications/reactionNotify.js';
import { broadcastReactionMutation } from '../socketio/broadcastReactionMutation.js';
import { reactionUpdateEventBestEffort } from '../socketio/reactionUpdateEventBestEffort.js';
import { captureNoticeWithheldFrom } from '../services/messaging/captureNoticeVisibility.js';
import { historyReaderFromAuthContext } from '../services/historyFloor.js';
import { ADMITTED_FILE_READER_WHERE } from '../services/attachments/fileReaderAdmission.js';
import { PARTICIPATION_VIVANTE } from './conversations/utils/access-control.js';
import { EMOJI_MAX_LENGTH } from '@meeshy/shared/types/reaction';
import { OBJECT_ID_PATTERN } from '@meeshy/shared/utils/object-id';
import {
  reactionSchema,
  reactionSummarySchema,
  errorResponseSchema
} from '@meeshy/shared/types/api-schemas';

interface AddReactionBody {
  messageId: string;
  emoji: string;
}

interface RemoveReactionParams {
  messageId: string;
  emoji: string;
}

interface GetReactionsParams {
  messageId: string;
}

interface GetUserReactionsParams {
  userId: string;
}

export default async function reactionRoutes(fastify: FastifyInstance) {
  // Récupérer prisma décoré par le serveur
  const prisma = fastify.prisma;

  // Instancier le service de réactions
  const reactionService = new ReactionService(prisma);

  // Récupérer le gestionnaire Socket.IO pour broadcast
  const socketIOHandler = fastify.socketIOHandler;

  // Middleware d'authentification requis pour les réactions
  const requiredAuth = createUnifiedAuthMiddleware(prisma, {
    requireAuth: true,
    allowAnonymous: true // Les anonymes peuvent aussi réagir
  });

  /**
   * POST /api/reactions - Ajouter une réaction
   */
  fastify.post<{
    Body: AddReactionBody;
  }>('/reactions', {
    preValidation: [requiredAuth],
    schema: {
      description: 'Add an emoji reaction to a message. Both authenticated and anonymous users can add reactions. The reaction will be broadcast to all conversation participants via Socket.IO.',
      tags: ['reactions'],
      summary: 'Add emoji reaction to message',
      body: {
        type: 'object',
        required: ['messageId', 'emoji'],
        properties: {
          messageId: { type: 'string', pattern: OBJECT_ID_PATTERN, description: 'Message ID to react to (ObjectId)' },
          emoji: {
            type: 'string',
            minLength: 1,
            maxLength: EMOJI_MAX_LENGTH,
            description: 'Emoji character to add as reaction'
          }
        }
      },
      response: {
        201: {
          description: 'Reaction added successfully',
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: reactionSchema
          }
        },
        400: {
          description: 'Bad request - Invalid input or emoji format',
          ...errorResponseSchema
        },
        401: {
          description: 'Unauthorized - Authentication required',
          ...errorResponseSchema
        },
        403: {
          description: 'Forbidden - Access denied to conversation',
          ...errorResponseSchema
        },
        404: {
          description: 'Not found - Message not found',
          ...errorResponseSchema
        },
        409: {
          description: 'Conflict - The maximum of 5 reactions per person on this content is reached',
          ...errorResponseSchema
        },
        410: {
          description: 'Gone - The conversation is closed and accepts no new content',
          ...errorResponseSchema
        },
        500: {
          description: 'Internal server error',
          ...errorResponseSchema
        }
      }
    }
  }, async (request, reply) => {
    try {
      const { messageId, emoji } = request.body;
      const authRequest = request as UnifiedAuthRequest;
      const userId = authRequest.authContext.userId;
      const isAnonymous = authRequest.authContext.isAnonymous;

      // Validation
      if (!messageId || !emoji) {
        return sendBadRequest(reply, 'messageId and emoji are required');
      }

      // Déterminer l'ID utilisateur (authentifié ou anonyme)
      // Résoudre le participantId
      let participantId = authRequest.authContext.participantId;

      if (!participantId && !isAnonymous && userId) {
        const msg = await prisma.message.findUnique({
          where: { id: messageId },
          select: { conversationId: true },
        });
        if (msg) {
          const participant = await prisma.participant.findFirst({
            where: { userId, conversationId: msg.conversationId, ...PARTICIPATION_VIVANTE },
            select: { id: true },
          });
          participantId = participant?.id;
        }
      }

      if (!participantId) {
        return sendForbidden(reply, 'You are not a participant of this conversation');
      }

      const addResult = await reactionService.addReaction({
        messageId,
        emoji,
        participantId,
      });

      if (!addResult) {
        return sendInternalError(reply, 'Failed to add reaction');
      }

      const { reaction } = addResult;

      if (addResult.unchanged) {
        // Idempotent no-op: the participant already had exactly this emoji.
        // Return the existing reaction (200, not 201 — nothing was created)
        // without broadcasting or notifying, since nothing changed. Parity
        // with the socket `reaction:add` handler's unchanged guard.
        return sendSuccess(reply, reaction, { statusCode: 200 });
      }

      // Récupérer la conversation pour savoir à qui broadcaster
      const message = await prisma.message.findUnique({
        where: { id: messageId },
        select: { conversationId: true }
      });

      // L'événement de mise à jour, par la loi PARTAGÉE (#21086) : une
      // agrégation illisible OMET son champ et n'emporte plus rien — ni la
      // diffusion, ni l'entrée de file, ni le STATUT. Sans elle, la lecture
      // tombait dans le `catch` de cette route et rendait 500 pour une
      // réaction DÉJÀ COMMISE ; le rejeu du client trouvait alors
      // `addResult.unchanged` et répondait 200 AVANT toute diffusion, si bien
      // que l'idempotence scellait la perte au lieu de la réparer.
      const updateEvent = await reactionUpdateEventBestEffort({
        reactions: reactionService,
        messageId,
        emoji,
        action: 'add',
        participantId,
        conversationId: message?.conversationId ?? messageId,
        userId,
        onError: (error) => logError(fastify.log, 'REST reaction aggregation read failed — serving the event without it', error),
      });

      // Diffusion aux DEUX audiences (room live + file d'attente hors ligne)
      // via la source unique `broadcastReactionMutation`. Cette route est le
      // transport PRIMAIRE des réactions sur iOS : tant qu'elle n'émettait que
      // vers la room, toute réaction posée depuis un iPhone était définitivement
      // perdue pour un pair hors ligne à cet instant.
      if (socketIOHandler && message) {
        const manager = fastify.socketIOHandler.getManager();
        // Multi-réactions (2026-08-18) : un add n'évince plus jamais un
        // emoji précédent — aucun retrait compensatoire à diffuser.
        await broadcastReactionMutation({
          manager,
          conversationId: message.conversationId,
          actorParticipantId: participantId,
          eventType: 'reaction-added',
          messageId,
          emoji,
          payload: updateEvent,
          prisma,
          updatedByUserId: userId,
          onError: (error) => logError(fastify.log, 'REST reaction broadcast failed', error),
        });
      }

      // Notifier l'auteur du message — PARITÉ avec le handler socket `reaction:add`
      // via la source unique `notifyReactionAdded`. La route REST broadcastait
      // `REACTION_ADDED` à la room mais ne créait AUCUNE notification/push : les
      // réactions envoyées via l'outbox/REST (chemin iOS) ne déclenchaient donc
      // jamais de notif. Fire-and-forget : ne bloque pas la réponse 201.
      void notifyReactionAdded(
        { prisma, notificationService: fastify.notificationService },
        { messageId, reactorParticipantId: participantId, emoji, isAnonymous }
      ).catch((error: unknown) => {
        logError(fastify.log, 'REST reaction notification creation failed', error);
      });

      return sendSuccess(reply, reaction, { statusCode: 201 });
    } catch (error) {
      logError(fastify.log, 'Error adding reaction', error);

      // Plafond des cinq réactions par personne et par objet
      // (`packages/shared/utils/reaction-limit.ts`) : `ReactionService`
      // lève un `ConflictError` dédié pour ce refus légitime — sans cette
      // branche il retombait sur le `sendInternalError` du bas, un 500 pour
      // une règle produit que l'utilisateur ne pouvait jamais comprendre.
      if (error instanceof ConflictError) {
        return sendConflict(reply, error.message, { code: error.code });
      }

      // Gestion des erreurs spécifiques
      if (error.message === 'Invalid emoji format') {
        return sendBadRequest(reply, 'Invalid emoji format');
      }

      if (error.message === 'Message not found') {
        return sendNotFound(reply, 'Message not found', { code: 'MESSAGE_NOT_FOUND' });
      }

      if (error.message === 'Cannot react to a system message') {
        return sendBadRequest(reply, 'Cannot react to a system message');
      }

      // 410, comme les portes d'entrée du cycle 70 : le conteneur est terminé,
      // et rien de ce que l'appelant changera n'y remédiera. Sans cette branche
      // le refus retombait sur le `sendInternalError` du bas — un 500 pour une
      // règle métier, donc un client qui réessaie sans fin.
      if (error.message === CLOSED_CONVERSATION_REACTION_ERROR) {
        return sendError(reply, 410, CONVERSATION_CLOSED_EDIT_MESSAGE, { code: 'CONVERSATION_CLOSED' });
      }

      if (error.message.includes('not a member') || error.message.includes('not a participant')) {
        return sendForbidden(reply, 'Access denied to this conversation');
      }

      return sendInternalError(reply, 'Failed to add reaction');
    }
  });

  /**
   * DELETE /api/reactions/:messageId/:emoji - Supprimer une réaction
   */
  fastify.delete<{
    Params: RemoveReactionParams;
  }>('/reactions/:messageId/:emoji', {
    preValidation: [requiredAuth],
    schema: {
      description: 'Remove an emoji reaction from a message. Users can only remove their own reactions. The removal will be broadcast to all conversation participants via Socket.IO.',
      tags: ['reactions'],
      summary: 'Remove emoji reaction from message',
      params: {
        type: 'object',
        required: ['messageId', 'emoji'],
        properties: {
          messageId: { type: 'string', pattern: OBJECT_ID_PATTERN, description: 'Message ID (ObjectId)' },
          emoji: { type: 'string', description: 'URL-encoded emoji character to remove' }
        }
      },
      response: {
        200: {
          description: 'Reaction removed successfully',
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: {
              type: 'object',
              properties: {
                message: { type: 'string', example: 'Reaction removed successfully' }
              }
            }
          }
        },
        400: {
          description: 'Bad request - Invalid emoji format',
          ...errorResponseSchema
        },
        401: {
          description: 'Unauthorized - Authentication required',
          ...errorResponseSchema
        },
        404: {
          description: 'Not found - Reaction not found',
          ...errorResponseSchema
        },
        500: {
          description: 'Internal server error',
          ...errorResponseSchema
        }
      }
    }
  }, async (request, reply) => {
    try {
      const { messageId, emoji } = request.params;
      const authRequest = request as UnifiedAuthRequest;
      const userId = authRequest.authContext.userId;
      const isAnonymous = authRequest.authContext.isAnonymous;

      // Décoder l'emoji (URL encoded)
      const decodedEmoji = decodeURIComponent(emoji);

      // Déterminer l'ID utilisateur (authentifié ou anonyme)
      // Résoudre le participantId
      let removeParticipantId = authRequest.authContext.participantId;

      if (!removeParticipantId && !isAnonymous && userId) {
        const msg = await prisma.message.findUnique({
          where: { id: messageId },
          select: { conversationId: true },
        });
        if (msg) {
          const participant = await prisma.participant.findFirst({
            where: { userId, conversationId: msg.conversationId, ...PARTICIPATION_VIVANTE },
            select: { id: true },
          });
          removeParticipantId = participant?.id;
        }
      }

      if (!removeParticipantId) {
        return sendForbidden(reply, 'You are not a participant of this conversation');
      }

      const removed = await reactionService.removeReaction({
        messageId,
        emoji: decodedEmoji,
        participantId: removeParticipantId,
      });

      if (!removed) {
        // Idempotent DELETE: the reaction is already absent — the caller's
        // desired end-state is achieved. Return success (nothing changed → no
        // broadcast) instead of 404, which the iOS outbox treats as a permanent
        // reject and rolls the optimistic un-react back, re-showing a reaction
        // that is gone. Mirrors the idempotent P2002 handling on the add path.
        return sendSuccess(reply, { message: 'Reaction already absent' });
      }

      // Récupérer la conversation pour broadcaster
      const message = await prisma.message.findUnique({
        where: { id: messageId },
        select: { conversationId: true }
      });

      // Même loi que la route d'ajout (#21086), et le même piège : sans elle,
      // le rejeu d'un retrait trouvait `removed === false`, répondait « already
      // absent » sans diffuser, et les pairs gardaient à l'écran une réaction
      // qui n'existe plus.
      const updateEvent = await reactionUpdateEventBestEffort({
        reactions: reactionService,
        messageId,
        emoji: decodedEmoji,
        action: 'remove',
        participantId: removeParticipantId,
        conversationId: message?.conversationId ?? messageId,
        userId,
        onError: (error) => logError(fastify.log, 'REST reaction removal aggregation read failed — serving the event without it', error),
      });

      // Diffusion aux DEUX audiences — cf. la route d'ajout ci-dessus.
      if (socketIOHandler && message) {
        await broadcastReactionMutation({
          manager: fastify.socketIOHandler.getManager(),
          conversationId: message.conversationId,
          actorParticipantId: removeParticipantId,
          eventType: 'reaction-removed',
          messageId,
          emoji: decodedEmoji,
          payload: updateEvent,
          prisma,
          updatedByUserId: userId,
          onError: (error) => logError(fastify.log, 'REST reaction removal broadcast failed', error),
        });
      }

      // Retirer la notification que l'ajout avait produite — PARITÉ avec le
      // handler socket `reaction:remove` via la source unique
      // `notifyReactionRemoved`, exactement comme la route d'ajout ci-dessus
      // passe par `notifyReactionAdded`. Fire-and-forget : ne bloque pas la
      // réponse, et le `.catch` est obligatoire sous le `void`.
      void notifyReactionRemoved(
        { prisma, notificationService: fastify.notificationService },
        { messageId, reactorParticipantId: removeParticipantId, emoji: decodedEmoji, isAnonymous }
      ).catch((error: unknown) => {
        logError(fastify.log, 'REST reaction notification retraction failed', error);
      });

      return sendSuccess(reply, { message: 'Reaction removed successfully' });
    } catch (error) {
      logError(fastify.log, 'Error removing reaction', error);

      if (error.message === 'Invalid emoji format') {
        return sendBadRequest(reply, 'Invalid emoji format');
      }

      return sendInternalError(reply, 'Failed to remove reaction');
    }
  });

  /**
   * GET /api/reactions/:messageId - Récupérer les réactions d'un message
   */
  fastify.get<{
    Params: GetReactionsParams;
  }>('/reactions/:messageId', {
    preValidation: [requiredAuth],
    schema: {
      description: 'Get all reactions for a specific message, grouped by emoji with aggregated counts and user information. Returns whether the current user has reacted with each emoji.',
      tags: ['reactions'],
      summary: 'Get message reactions',
      params: {
        type: 'object',
        required: ['messageId'],
        properties: {
          messageId: { type: 'string', pattern: OBJECT_ID_PATTERN, description: 'Message ID (ObjectId)' }
        }
      },
      response: {
        200: {
          description: 'Reactions retrieved successfully',
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: {
              type: 'object',
              properties: {
                messageId: { type: 'string' },
                reactions: {
                  type: 'array',
                  items: reactionSummarySchema
                },
                totalCount: { type: 'number' },
                userReactions: {
                  type: 'array',
                  items: { type: 'string' }
                }
              }
            }
          }
        },
        401: {
          description: 'Unauthorized - Authentication required',
          ...errorResponseSchema
        },
        403: {
          description: 'Forbidden - Access denied to conversation',
          ...errorResponseSchema
        },
        404: {
          description: 'Not found - Message not found',
          ...errorResponseSchema
        },
        500: {
          description: 'Internal server error',
          ...errorResponseSchema
        }
      }
    }
  }, async (request, reply) => {
    try {
      const { messageId } = request.params;
      const authRequest = request as UnifiedAuthRequest;
      const userId = authRequest.authContext.userId;
      const anonymousParticipantId = authRequest.authContext.participantId;
      const isAnonymous = authRequest.authContext.isAnonymous;

      // Vérifier que l'utilisateur a accès au message
      const message = await prisma.message.findUnique({
        where: { id: messageId },
        include: {
          conversation: {
            include: {
              // #16561 — la LECTURE n'admet que des participations ADMISES, comme
              // les deux ÉCRITURES de ce fichier.
              //
              // #19525 — cette note citait la graphie `isActive: true` de ces deux
              // écritures, PAR NUMÉROS DE LIGNE, et c'était deux dérives à la fois :
              // les numéros vieillissent, et la graphie citée était le DÉFAUT —
              // elle se relisait comme la référence du fichier. Les trois portes de
              // ce fichier épellent désormais `PARTICIPATION_VIVANTE`, dont
              // `ADMITTED_FILE_READER_WHERE` est l'alias prouvé.
              //
              // Elle décidait sur la liste NON filtrée : quitter, être retiré,
              // être banni et la suppression pour soi posent tous
              // `isActive: false` et GARDENT la ligne, si bien qu'un membre banni
              // gardait l'accès au trombinoscope des réactions — compte,
              // `participantIds`, et le `displayName`/`avatar`/`participantId`
              // (plus le `userId` d'un réacteur inscrit, #19996) de chaque
              // réacteur — et apprenait que le message existe toujours.
              //
              // La loi est PARTAGÉE (actif ET jamais banni) et son doc-comment la
              // destine à cet usage : « À répandre dans le `where` d'une lecture
              // `Participant` ». Filtrer ici plutôt que de rejouer le prédicat en
              // mémoire évite la jumelle divergente ; la liste ne sert qu'aux deux
              // contrôles d'admission ci-dessous.
              participants: { where: ADMITTED_FILE_READER_WHERE }
            }
          }
        }
      });

      if (!message) {
        return sendNotFound(reply, 'Message not found');
      }

      // Vérifier les permissions
      if (!isAnonymous) {
        const isMember = message.conversation.participants.some(m => m.userId === userId);
        if (!isMember) {
          return sendForbidden(reply, 'Access denied to this conversation');
        }
      } else {
        // Anonymous auth resolves `participantId` to the Participant.id (an
        // ObjectId) via createAnonymousUserContext — NOT the raw sessionToken.
        // Comparing against sessionToken here always failed, so every anonymous
        // read was denied 403 even for legitimate participants.
        const isParticipant = message.conversation.participants.some(
          p => p.id === anonymousParticipantId
        );
        if (!isParticipant) {
          return sendForbidden(reply, 'Access denied to this conversation');
        }
      }

      // #9629 — un avis de capture ne se lit par son identifiant que dans son audience.
      if (await captureNoticeWithheldFrom(prisma, { row: message, reader: historyReaderFromAuthContext(authRequest.authContext) })) {
        return sendNotFound(reply, 'Message not found');
      }

      // Résoudre le participantId courant
      let currentParticipantId = authRequest.authContext.participantId;
      if (!currentParticipantId && !isAnonymous && userId) {
        const participant = await prisma.participant.findFirst({
          where: { userId, conversationId: message.conversationId, ...PARTICIPATION_VIVANTE },
          select: { id: true },
        });
        currentParticipantId = participant?.id;
      }

      // Récupérer les réactions avec agrégation
      const reactions = await reactionService.getMessageReactions({
        messageId,
        currentParticipantId,
      });

      return sendSuccess(reply, reactions);
    } catch (error) {
      logError(fastify.log, 'Error getting reactions', error);

      return sendInternalError(reply, 'Failed to get reactions');
    }
  });

  /**
   * GET /api/reactions/user/:userId - Récupérer les réactions d'un utilisateur
   * Note: Seulement pour utilisateurs authentifiés (pas anonymes)
   */
  fastify.get<{
    Params: GetUserReactionsParams;
  }>('/reactions/user/:userId', {
    preValidation: [requiredAuth],
    schema: {
      description: 'Get all reactions created by a specific user. Only authenticated users can access this endpoint, and users can only view their own reactions (unless admin).',
      tags: ['reactions'],
      summary: 'Get user reactions',
      params: {
        type: 'object',
        required: ['userId'],
        properties: {
          userId: { type: 'string', description: 'User ID' }
        }
      },
      response: {
        200: {
          description: 'User reactions retrieved successfully',
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: {
              type: 'array',
              items: reactionSchema
            }
          }
        },
        401: {
          description: 'Unauthorized - Authentication required',
          ...errorResponseSchema
        },
        403: {
          description: 'Forbidden - Anonymous users cannot access or users can only view their own reactions',
          ...errorResponseSchema
        },
        500: {
          description: 'Internal server error',
          ...errorResponseSchema
        }
      }
    }
  }, async (request, reply) => {
    try {
      const { userId: targetUserId } = request.params;
      const authRequest = request as UnifiedAuthRequest;
      const currentUserId = authRequest.authContext.userId;
      const isAnonymous = authRequest.authContext.isAnonymous;

      // Les utilisateurs anonymes ne peuvent pas accéder à cette route
      if (isAnonymous) {
        return sendForbidden(reply, 'Anonymous users cannot access user reactions');
      }

      // Les utilisateurs ne peuvent voir que leurs propres réactions
      // (sauf admins - à implémenter si nécessaire)
      if (currentUserId !== targetUserId) {
        return sendForbidden(reply, 'You can only view your own reactions');
      }

      // Récupérer les réactions de l'utilisateur (résolution userId → participant ids)
      const reactions = await reactionService.getUserReactions(targetUserId);

      return sendSuccess(reply, reactions);
    } catch (error) {
      logError(fastify.log, 'Error getting user reactions', error);

      return sendInternalError(reply, 'Failed to get user reactions');
    }
  });
}
