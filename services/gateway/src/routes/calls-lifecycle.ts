/**
 * Routes calls — surface CYCLE DE VIE D'UN APPEL (création, participation,
 * fin/raccrochage) : POST /calls, DELETE /calls/:callId, POST
 * /calls/:callId/participants, DELETE
 * /calls/:callId/participants/:participantId. Issue #4284. Point d'entrée :
 * calls.ts.
 */

import { FastifyInstance } from 'fastify';
import { resolveInvitedGuestParticipantId } from '../services/calls/callInvitation';
import { UnifiedAuthRequest } from '../middleware/auth.js';
import { createValidationMiddleware } from '../middleware/validation.js';
import { ROUTE_RATE_LIMITS } from '../middleware/rate-limit.js';
import { CallAlreadyEndedError } from '../services/CallService.js';
import { logger } from '../utils/logger.js';
import { sendSuccess, sendError, sendForbidden } from '../utils/response.js';
import { toCallSessionResponse } from '../utils/call-session-response.js';
import { OBJECT_ID_PATTERN } from '@meeshy/shared/utils/object-id';
import { CALL_ERROR_CODES } from '@meeshy/shared/types/video-call';
import {
  initiateCallSchema,
  endCallSchema,
  joinCallSchema,
  leaveCallSchema
} from '../validation/call-schemas.js';
import { callSessionSchema, errorResponseSchema } from '@meeshy/shared/types/api-schemas';
import {
  activeCallStanding,
  conversationRoleRank,
  mayModerateCallParticipant,
  MODERATOR_RANK,
  type CallModerationActor,
  type ModeratedCallSession,
} from '../services/calls/callModerationPolicy.js';
import { CallParams, CallRouteDeps } from './calls-shared';
import { resolvePreJoinDeclineParticipantId } from '../socketio/call-participants.js';
import { noticeRemovedFromCall } from '../socketio/call-removal-notice.js';

/**
 * #8433 — une personne INVITÉE dans l'appel n'a aucune participation ACTIVE à
 * la conversation : on la trouve parmi les connectés de l'appel, sans rang.
 */
const invitedGuestTarget = (
  call: ModeratedCallSession,
  key: string
): { id: string; userId: string | null; role: string } | null => {
  const standing = activeCallStanding(call, key);
  return standing ? { id: standing.participantId, userId: key, role: '' } : null;
};

interface ParticipantParams {
  callId: string;
  participantId: string;
}

interface InitiateCallBody {
  conversationId: string;
  type: 'video' | 'audio';
  settings?: {
    audioEnabled?: boolean;
    videoEnabled?: boolean;
    screenShareEnabled?: boolean;
  };
}

interface JoinCallBody {
  settings?: {
    audioEnabled?: boolean;
    videoEnabled?: boolean;
  };
}

export function registerCallsLifecycleRoutes(fastify: FastifyInstance, deps: CallRouteDeps): void {
  const { prisma, callService, requiredAuth } = deps;

  /**
   * POST /api/calls
   * Initiate a new call
   * CVE-006: Added input validation
   * CVE-002: Added rate limiting (5 req/min)
   */
  fastify.post<{
    Body: InitiateCallBody;
  }>('/calls', {
    preValidation: [requiredAuth, createValidationMiddleware(initiateCallSchema)],
    ...ROUTE_RATE_LIMITS.initiateCall,
    schema: {
      description: 'Initiate a new voice or video call in a conversation. Creates a call session and notifies conversation participants. The initiator becomes the first participant automatically.',
      tags: ['calls'],
      summary: 'Initiate new call',
      body: {
        type: 'object',
        required: ['conversationId', 'type'],
        properties: {
          conversationId: {
            type: 'string',
            description: 'Conversation ID where the call will be initiated (MongoDB ObjectId format)',
            pattern: OBJECT_ID_PATTERN
          },
          type: {
            type: 'string',
            enum: ['video', 'audio'],
            description: 'Type of call to initiate'
          },
          settings: {
            type: 'object',
            description: 'Initial call settings',
            properties: {
              audioEnabled: {
                type: 'boolean',
                description: 'Start with audio enabled',
                default: true
              },
              videoEnabled: {
                type: 'boolean',
                description: 'Start with video enabled (only for video calls)',
                default: true
              },
              screenShareEnabled: {
                type: 'boolean',
                description: 'Allow screen sharing in this call',
                default: false
              }
            }
          }
        }
      },
      response: {
        201: {
          description: 'Call initiated successfully',
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: callSessionSchema
          }
        },
        // Ce bloc était écrit à la main, et se trompait sur l'enveloppe : il
        // déclarait `error` en OBJET portant `code`/`message`/`details`, quand
        // `sendError` (`utils/response.ts`) rend `error` en STRING à la RACINE,
        // avec `message` et `code` à côté — et `details` ÉTALÉ, jamais comme
        // clé. Résultat, sur le seul 400 de cette route
        // (`sendError(reply, 400, errorCode, { message })`) : `error` sortait en
        // `{}`, `message` et `code` étaient supprimés, et le client n'avait plus
        // rien à afficher ni à brancher. `errorResponseSchema` déclare les
        // champs réels — cf. § « Un schéma d'ERREUR se confronte à l'enveloppe ».
        400: {
          description: 'Bad request - Invalid input or business logic error (e.g. INVALID_CONVERSATION, CALL_ALREADY_ACTIVE)',
          ...errorResponseSchema
        },
        401: {
          description: 'Unauthorized - Authentication required',
          ...errorResponseSchema
        },
        403: {
          description: 'Forbidden - User not a member of the conversation, or not allowed to start a call here (CALL_NOT_ALLOWED, #10207)',
          ...errorResponseSchema
        },
        429: {
          description: 'Too many requests - Rate limit exceeded (5 req/min)',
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
      const { conversationId, type, settings } = request.body;
      const authRequest = request as UnifiedAuthRequest;
      const userId = authRequest.authContext.userId;

      logger.info('📞 REST: Initiating call', { conversationId, userId, type });

      let participantId = authRequest.authContext.participantId;
      if (!participantId && userId) {
        const p = await prisma.participant.findFirst({
          where: { userId, conversationId, isActive: true },
          select: { id: true },
        });
        participantId = p?.id;
      }

      const callSession = await callService.initiateCall({
        conversationId,
        initiatorId: userId,
        participantId,
        type,
        settings
      });

      return sendSuccess(reply, toCallSessionResponse(callSession), { statusCode: 201 });
    } catch (error: any) {
      logger.error('❌ REST: Error initiating call', error);

      // Extract error code if present
      const errorMessage = error.message || 'Failed to initiate call';
      const errorCode = errorMessage.split(':')[0];
      const message = errorMessage.includes(':')
        ? errorMessage.split(':').slice(1).join(':').trim()
        : errorMessage;

      // #10207 — un refus d'ADMISSION (loi `canStartCall`) est un 403 ; les
      // autres échecs d'initiation gardent leur 400 historique.
      const notAllowed = errorCode === CALL_ERROR_CODES.CALL_NOT_ALLOWED;
      return sendError(reply, notAllowed ? 403 : 400, errorCode, { message, code: errorCode });
    }
  });

  /**
   * DELETE /api/calls/:callId
   * End call (force end)
   * CVE-006: Added input validation
   * CVE-002: Added rate limiting (10 req/min)
   */
  fastify.delete<{
    Params: CallParams;
    Querystring: { reason?: 'rejected' };
  }>('/calls/:callId', {
    preValidation: [requiredAuth, createValidationMiddleware(endCallSchema)],
    ...ROUTE_RATE_LIMITS.callOperations,
    schema: {
      description: 'Force end an active call session. P2P: any active participant can end the call for everyone. SFU (Phase 2): restricted to the initiator or conversation moderators/admins. This will disconnect all participants and finalize call metrics.',
      tags: ['calls'],
      summary: 'End call',
      params: {
        type: 'object',
        required: ['callId'],
        properties: {
          callId: {
            type: 'string',
            description: 'Call session unique identifier (MongoDB ObjectId)',
            pattern: OBJECT_ID_PATTERN
          }
        }
      },
      querystring: {
        type: 'object',
        properties: {
          reason: {
            type: 'string',
            enum: ['rejected'],
            description: 'Decline a ringing call the requester never joined (#8043 — the web notification\'s Decline action, which has no socket). Same authorization as the socket `call:end { reason: \'rejected\' }` pre-join decline: a conversation member with no CallParticipant row, before anyone answered.'
          }
        }
      },
      response: {
        200: {
          description: 'Call ended successfully',
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: callSessionSchema
          }
        },
        400: {
          description: 'Bad request - Invalid call ID or call already ended',
          ...errorResponseSchema
        },
        401: {
          description: 'Unauthorized - Authentication required',
          ...errorResponseSchema
        },
        403: {
          description: 'Forbidden - Anonymous users cannot end calls, or the requester is not an active participant of this call',
          ...errorResponseSchema
        },
        404: {
          description: 'Not found - Call does not exist',
          ...errorResponseSchema
        },
        429: {
          description: 'Too many requests - Rate limit exceeded (10 req/min)',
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
      const { callId } = request.params;
      const authRequest = request as UnifiedAuthRequest;
      const userId = authRequest.authContext.userId;

      logger.info('📞 REST: Ending call', { callId, userId });

      // Get call to verify permissions
      const call = await callService.getCallSession(callId);

      // Resolve conversation membership (needed for endParticipantId below).
      // Authorization on WHO may end the call is enforced by
      // callService.endCall() itself — P2P: any active participant may end
      // for everyone; SFU (Phase 2): initiator/moderator only. This route
      // must mirror that single policy rather than re-implement a stricter
      // initiator/admin/moderator-only gate here: the socket `call:end` path
      // has no such extra gate, so a plain P2P callee ending their own call
      // via REST previously got PERMISSION_DENIED while the identical action
      // via the socket succeeded — an authorization inconsistency between
      // the two transports for the exact same operation.
      const membership = await prisma.participant.findFirst({
        where: {
          conversationId: call.conversationId,
          userId,
          isActive: true
        }
      });

      if (!membership) {
        return sendForbidden(reply, 'NOT_A_PARTICIPANT');
      }

      const endParticipantId = authRequest.authContext.participantId || membership?.id;

      // Snapshot the ending participant's OWN CallParticipant row id BEFORE
      // endCall() runs — mirrors the leave route's `leavingCallParticipant`
      // capture just below, needed for the PARTICIPANT_LEFT broadcast in the
      // group-call-continues case (calling-stack audit 2026-08-16).
      const endingCallParticipant = call.participants.find(
        (p) => p.participantId === endParticipantId && !p.leftAt
      );

      // #26202 — le « Refuser » de la notification web part sans socket : si la
      // ligne du compte est déjà DÉCROCHÉE, c'est un autre appareil qui tient
      // l'appel, et un refus ne le coupe pas. L'intention (ne pas répondre ici)
      // tient déjà : 200 avec la session courante, rien d'écrit ni de diffusé.
      if (request.query.reason === 'rejected' && endingCallParticipant?.answeredAt) {
        logger.info('📞 #26202 — REST decline after another device answered: no-op', { callId, userId });
        return sendSuccess(reply, toCallSessionResponse(call));
      }

      const preJoinDecline = !endingCallParticipant && request.query.reason === 'rejected'
        ? await resolvePreJoinDeclineParticipantId({ prisma, callService }, userId, callId)
        : null;

      const callSession = preJoinDecline
        ? await callService.endCall(callId, userId, preJoinDecline, false, 'rejected', { preJoinDecline: true })
        : await callService.endCall(callId, userId, endParticipantId);
      // Parité socket call:end — invalide le cache de session `call:signal`
      // (TTL 2s) immédiatement après l'écriture de `leftAt`, comme tous les
      // handlers socket (call:end/call:leave/call:force-leave). Sans ceci,
      // un `call:signal` reçu dans la fenêtre TTL relaie encore de l'ICE/SDP
      // pour un appel déjà terminé côté REST.
      callService.invalidateSignalCache(callId);
      // Contrairement au handler socket `call:end`, cette route REST ne poste
      // pas le call-summary elle-même : sans ceci la bulle « Appel … en cours »
      // resterait orpheline. Fire-and-forget + idempotent (cf. finalizeCallSummary).
      callService.finalizeCallSummary(callId);
      // Parité socket call:end — diffuse `call:ended` au pair (WebRTC/CallKit
      // tear-down temps réel) au lieu d'attendre le GC ~120s. Auto-gardé terminal
      // — CallService.endCall() délègue désormais à leaveCall() (voir son
      // commentaire) quand l'appel est un GROUPE avec d'autres participants
      // actifs, donc `callSession` reste non-terminal ici et ce broadcast
      // est naturellement un no-op pour ce cas.
      callService.broadcastCallEndedIfTerminal(callSession, userId);
      // Group hang-up via REST (calling-stack audit 2026-08-16) — mirrors the
      // leave route's own `broadcastParticipantLeft` fix (2026-08-15): when
      // endCall() delegated to leaveCall() because other participants were
      // still active, the OTHER participants must still learn this one hung
      // up (roster/grid teardown for just their peer connection), even
      // though the call itself did not end. Unconditional like the socket
      // handler and the leave route (NOT gated on terminal status, unlike
      // broadcastCallEndedIfTerminal above) — broadcastParticipantLeft fires
      // on every leave/end by design, since it drives per-peer WebRTC
      // teardown regardless of whether the call itself also ends.
      if (endingCallParticipant) {
        callService.broadcastParticipantLeft(
          callId,
          endingCallParticipant.id,
          userId,
          callSession.mode
        );
      }

      return sendSuccess(reply, toCallSessionResponse(callSession));
    } catch (error: any) {
      // Issue #3581 — mirrors the socket `call:end` handler: `endCall()`
      // throws `CallAlreadyEndedError` when the call is ALREADY terminal
      // (retried request, or a race against another path that just resolved
      // it). The caller's intent already holds, so this is a 200 with the
      // call's current (terminal) session, not an error — and unlike the
      // nominal path above, nothing here re-broadcasts `call:ended`,
      // re-posts the call-summary, or touches `broadcastParticipantLeft`.
      if (error instanceof CallAlreadyEndedError) {
        logger.info('ℹ️ REST: call already ended — idempotent no-op', {
          callId: request.params.callId, endReason: error.endReason
        });
        const currentSession = await callService.getCallSession(request.params.callId);
        return sendSuccess(reply, toCallSessionResponse(currentSession));
      }

      logger.error('❌ REST: Error ending call', error);

      const errorMessage = error.message || 'Failed to end call';
      const errorCode = errorMessage.split(':')[0];
      const message = errorMessage.includes(':')
        ? errorMessage.split(':').slice(1).join(':').trim()
        : errorMessage;

      const statusCode = errorCode === 'CALL_NOT_FOUND' ? 404 : 400;

      return sendError(reply, statusCode, errorCode, { message });
    }
  });

  /**
   * POST /api/calls/:callId/participants
   * Join call
   * CVE-006: Added input validation
   * CVE-002: Added rate limiting (20 req/min)
   */
  fastify.post<{
    Params: CallParams;
    Body: JoinCallBody;
  }>('/calls/:callId/participants', {
    preValidation: [requiredAuth, createValidationMiddleware(joinCallSchema)],
    ...ROUTE_RATE_LIMITS.joinCall,
    schema: {
      description: 'Join an active call session as a participant. User must be a member of the conversation. Optionally specify initial audio/video settings.',
      tags: ['calls'],
      summary: 'Join call',
      params: {
        type: 'object',
        required: ['callId'],
        properties: {
          callId: {
            type: 'string',
            description: 'Call session unique identifier (MongoDB ObjectId)',
            pattern: OBJECT_ID_PATTERN
          }
        }
      },
      body: {
        type: 'object',
        properties: {
          settings: {
            type: 'object',
            description: 'Initial media settings for joining',
            properties: {
              audioEnabled: {
                type: 'boolean',
                description: 'Join with audio enabled',
                default: true
              },
              videoEnabled: {
                type: 'boolean',
                description: 'Join with video enabled (for video calls)',
                default: true
              }
            }
          }
        }
      },
      response: {
        200: {
          description: 'Successfully joined call',
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: callSessionSchema
          }
        },
        400: {
          description: 'Bad request - Invalid call ID or call not active',
          ...errorResponseSchema
        },
        401: {
          description: 'Unauthorized - Authentication required',
          ...errorResponseSchema
        },
        403: {
          description: 'Forbidden - User not a member of conversation',
          ...errorResponseSchema
        },
        404: {
          description: 'Not found - Call does not exist',
          ...errorResponseSchema
        },
        429: {
          description: 'Too many requests - Rate limit exceeded (20 req/min)',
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
      const { callId } = request.params;
      const { settings } = request.body;
      const authRequest = request as UnifiedAuthRequest;
      const userId = authRequest.authContext.userId;

      logger.info('📞 REST: Joining call', { callId, userId });

      let joinParticipantId = authRequest.authContext.participantId;
      if (!joinParticipantId && userId) {
        const call = await callService.getCallSession(callId);
        if (call?.conversationId) {
          const p = await prisma.participant.findFirst({
            where: { userId, conversationId: call.conversationId, isActive: true },
            select: { id: true },
          });
          joinParticipantId = p?.id ?? (await resolveInvitedGuestParticipantId(prisma, { callId, userId })) ?? undefined;
        }
      }
      const callSession = await callService.joinCall({
        callId,
        userId,
        participantId: joinParticipantId,
        settings,
      });

      return sendSuccess(reply, toCallSessionResponse(callSession));
    } catch (error: any) {
      logger.error('❌ REST: Error joining call', error);
      // #19778 — parité socket : CALL_ENDED prouve l'appel fini, la carte restée `call-live` se réécrit (idempotent).
      if (error instanceof CallAlreadyEndedError) {
        callService.finalizeCallSummary(request.params.callId);
      }

      const errorMessage = error.message || 'Failed to join call';
      const errorCode = errorMessage.split(':')[0];
      const message = errorMessage.includes(':')
        ? errorMessage.split(':').slice(1).join(':').trim()
        : errorMessage;

      const statusCode = errorCode === 'CALL_NOT_FOUND' ? 404 : 400;

      return sendError(reply, statusCode, errorCode, { message });
    }
  });

  /**
   * DELETE /api/calls/:callId/participants/:participantId
   * Leave call
   * CVE-006: Added input validation
   * CVE-002: Added rate limiting (10 req/min)
   */
  fastify.delete<{
    Params: ParticipantParams;
  }>('/calls/:callId/participants/:participantId', {
    preValidation: [requiredAuth, createValidationMiddleware(leaveCallSchema)],
    ...ROUTE_RATE_LIMITS.callOperations,
    schema: {
      description: 'Remove a participant from an active call. Users can leave their own participation, or moderators/admins can remove other participants.',
      tags: ['calls'],
      summary: 'Leave call',
      params: {
        type: 'object',
        required: ['callId', 'participantId'],
        properties: {
          callId: {
            type: 'string',
            description: 'Call session unique identifier (MongoDB ObjectId)',
            pattern: OBJECT_ID_PATTERN
          },
          participantId: {
            type: 'string',
            description: 'User ID of participant to remove (must be own user ID unless moderator)',
            minLength: 1
          }
        }
      },
      response: {
        200: {
          description: 'Successfully left call',
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: callSessionSchema
          }
        },
        400: {
          description: 'Bad request - Invalid parameters or participant not in call',
          ...errorResponseSchema
        },
        401: {
          description: 'Unauthorized - Authentication required',
          ...errorResponseSchema
        },
        403: {
          description: 'Forbidden - Cannot remove other participants without moderator privileges',
          ...errorResponseSchema
        },
        404: {
          description: 'Not found - Call does not exist',
          ...errorResponseSchema
        },
        429: {
          description: 'Too many requests - Rate limit exceeded (10 req/min)',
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
      const { callId, participantId } = request.params;
      const authRequest = request as UnifiedAuthRequest;
      const userId = authRequest.authContext.userId;

      logger.info('📞 REST: Leaving call', { callId, participantId, userId });

      const call = await callService.getCallSession(callId);

      // Resolve the caller's own conversation membership FIRST, unconditionally
      // — this is the only authorization check on this route, so it must run
      // whether the caller is leaving their own slot or removing someone else.
      // Previously this query only ran when `participantId !== userId`, so a
      // request targeting the caller's own userId (trivial for any client to
      // construct) skipped authorization entirely and reached
      // `callService.leaveCall()` unchecked — which unconditionally ends a
      // direct (1:1) call it doesn't recognize the participant of.
      const callerMembership = await prisma.participant.findFirst({
        where: {
          conversationId: call.conversationId,
          userId,
          isActive: true
        }
      });

      // #8433 — une personne INVITÉE dans l'appel n'est pas membre de la
      // conversation : elle ne peut que se retirer elle-même, et seulement si
      // elle est connectée à CET appel.
      const callerInCall = activeCallStanding(call, userId);
      const guestSelfLeave = !callerMembership && participantId === userId && callerInCall !== null;
      if (!callerMembership && !guestSelfLeave) {
        return sendForbidden(reply, 'NOT_A_PARTICIPANT');
      }

      // Verify user is leaving their own participation or has moderator rights.
      // Rank-based (not a string-equality allowlist) so `creator` — the
      // conversation's highest rank — clears this floor too; the old
      // `role === 'admin' || role === 'moderator'` check omitted it, so a
      // group call's own creator got PERMISSION_DENIED removing anyone.
      // #8438 — celui qui a LANCÉ l'appel, tant qu'il y est connecté, en est
      // l'admin : il franchit ce plancher quel que soit son rang.
      const callerRank = conversationRoleRank(callerMembership?.role);
      const moderator: CallModerationActor = {
        key: userId,
        isActiveCallInitiator: call.initiatorId === userId && callerInCall !== null,
        conversationRank: callerRank,
      };
      if (participantId !== userId) {
        if (callerRank < MODERATOR_RANK && !moderator.isActiveCallInitiator) {
          return sendForbidden(reply, 'PERMISSION_DENIED');
        }
      }

      // `authContext.participantId` is populated only for anonymous sessions
      // (see middleware/auth.ts) and is trustworthy ONLY when leaving one's
      // OWN slot — it is the CALLER's conversation Participant.id. Registered
      // users never populate it, and a moderator removing someone else must
      // NEVER fall back to it here: `CallParticipant.participantId` must be
      // the TARGET's Participant.id, or the moderator's own participation
      // gets marked as "left" instead of the target's (kick silently no-ops
      // or ends the wrong side of the call). Resolve the target's real
      // Participant.id from their userId whenever we can't trust the shortcut.
      let leaveParticipantId: string;
      let removedRoomKey: string | null = null;
      if (participantId === userId && authRequest.authContext.participantId) {
        leaveParticipantId = authRequest.authContext.participantId;
      } else if (participantId === userId) {
        leaveParticipantId = callerMembership?.id ?? callerInCall?.participantId ?? userId;
      } else {
        // A registered target is resolved by `userId`. An anonymous
        // (shared-link) target has `Participant.userId: null`
        // (schema.prisma) — the roster key the client sends for them is
        // their OWN `Participant.id`, which the `userId:` lookup can never
        // match. Without this fallback, kicking an anonymous guest from a
        // group call failed unconditionally (403 NOT_A_PARTICIPANT) for
        // every caller, every time. The fallback re-resolves `participantId`
        // as a `Participant.id` directly — still scoped to THIS call's
        // conversation and `isActive: true`, exactly as trustworthy as the
        // `userId:` lookup above, so it stays a resolved, verified match and
        // never the raw-string fallback the comment below still forbids.
        const targetParticipant =
          (await prisma.participant.findFirst({
            where: { conversationId: call.conversationId, userId: participantId, isActive: true },
            select: { id: true, userId: true, role: true }
          })) ??
          (await prisma.participant.findFirst({
            where: { conversationId: call.conversationId, id: participantId, isActive: true },
            select: { id: true, userId: true, role: true }
          })) ??
          invitedGuestTarget(call, participantId);
        // Do NOT fall back to the raw, unresolved `participantId` string here
        // — that fallback is what previously let a caller with no real
        // relationship to this call's conversation reach
        // `callService.leaveCall()`'s idempotent-leave path, which
        // unconditionally ends a direct call it doesn't recognize the
        // participant of.
        if (!targetParticipant) {
          return sendForbidden(reply, 'NOT_A_PARTICIPANT');
        }
        // Vague 155 — the floor check above only asks "is the caller at
        // least a moderator?"; it never asked "does the caller outrank
        // THIS target?" A moderator (rank 20) could therefore remove an
        // admin (30) or the creator (40) from an active call — the one
        // role-gated mutation in this file that skipped the hierarchy
        // every sibling route (conversations/participants.ts role-update's
        // `creator` guard, PermissionsService.canManage) already enforces.
        // Equal rank does not outrank: two moderators cannot remove each
        // other via this route.
        if (!mayModerateCallParticipant(moderator, { key: participantId, conversationRank: conversationRoleRank(targetParticipant.role) })) {
          return sendForbidden(reply, 'PERMISSION_DENIED');
        }
        leaveParticipantId = targetParticipant.id;
        removedRoomKey = targetParticipant.userId ?? targetParticipant.id;
      }

      // Snapshot the leaving/kicked participant's OWN CallParticipant row id
      // BEFORE leaveCall() runs — this is what CallManager's store keys
      // removal on client-side (event.participantId), distinct from
      // `leaveParticipantId` above (the conversation Participant.id leaveCall
      // itself expects). Read from the pre-leave `call` snapshot, matching
      // the socket `call:leave` handler's own `callBefore` lookup.
      const leavingCallParticipant = call.participants.find(
        (p) => p.participantId === leaveParticipantId && !p.leftAt
      );

      // Bug fix (Vague 175) — `userId` here (and below, `broadcastCallEndedIfTerminal`'s
      // actor) must be the AUTHENTICATED CALLER, never the route's raw
      // `:participantId` param. For a self-leave the two coincide
      // (`participantId === userId`), which hid this on every OTHER site
      // exercising this route; a moderator KICK makes them diverge — the
      // route used to attribute the leave/end to the KICKED target instead
      // of the moderator who performed it, the one place in the codebase
      // where `endedBy`/`userId` didn't name the actor (every socket
      // handler — call:leave/call:end/call:force-leave — always passes its
      // own authenticated userId; there is no kick path through sockets).
      // `CallSession.metadata.endedBy` feeds `wasCancelledByInitiator()`
      // (packages/shared/utils/call-summary.ts) and `CallEndedEvent.endedBy`
      // is broadcast to every client on `call:ended`.
      const callSession = await callService.leaveCall({
        callId,
        userId,
        participantId: leaveParticipantId,
      });
      // Parité socket call:leave — invalide le cache de session `call:signal`
      // (TTL 2s), inconditionnellement comme le handler socket (un leave de
      // groupe qui ne termine pas l'appel écrit quand même `leftAt` pour le
      // partant — voir le commentaire sur invalidateSignalCache).
      callService.invalidateSignalCache(callId);
      // Idem que la route end : la route REST leave ne poste pas le summary.
      // No-op si l'appel de groupe continue (createCallSummaryMessage se garde
      // sur le statut terminal), finalise la bulle si l'appel s'est terminé.
      callService.finalizeCallSummary(callId);
      // Parité socket call:leave — diffuse `call:ended` au pair UNIQUEMENT si le
      // leave a rendu l'appel terminal (broadcastCallEndedIfTerminal auto-gardé).
      callService.broadcastCallEndedIfTerminal(callSession, userId);
      // Bug fix — cette route (self-leave ET kick modérateur) ne diffusait
      // JAMAIS `call:participant-left`, contrairement au handler socket
      // `call:leave` : les autres pairs d'un appel de groupe qui continue
      // gardaient le partant/l'exclu dans leur grille vidéo/roster et leur
      // RTCPeerConnection ouverte jusqu'au GC (~120s). Inconditionnel comme le
      // handler socket (pas seulement quand l'appel devient terminal).
      if (leavingCallParticipant) {
        callService.broadcastParticipantLeft(
          callId,
          leavingCallParticipant.id,
          participantId,
          callSession.mode
        );
      }

      // Les restants apprennent le départ ci-dessus ; l'EXCLU, lui, ne lit
      // rien dans `call:participant-left` qui le referme.
      const io = fastify.socketIOHandler?.getManager()?.getIO();
      if (removedRoomKey !== null && io) {
        await noticeRemovedFromCall(io, { callId, personalRoomKey: removedRoomKey }).catch((error: unknown) =>
          logger.warn('call:force-leave de l\'exclu non remis', { callId, error })
        );
      }

      return sendSuccess(reply, toCallSessionResponse(callSession));
    } catch (error: any) {
      // Vague 182 (#4202/Vague 181 follow-up) — mirrors the END route's own
      // CallAlreadyEndedError handling above and the socket call:leave
      // handler: leaveCall() throws it when this leave/kick lost the race
      // to a concurrent terminal write, not when it genuinely failed. The
      // caller's intent already holds, so this is a 200 with the call's
      // current (terminal) session, not an error — nothing here
      // re-broadcasts call:ended, re-posts the call-summary, or touches
      // broadcastParticipantLeft.
      if (error instanceof CallAlreadyEndedError) {
        logger.info('ℹ️ REST: call already ended — idempotent no-op', {
          callId: request.params.callId, endReason: error.endReason
        });
        const currentSession = await callService.getCallSession(request.params.callId);
        return sendSuccess(reply, toCallSessionResponse(currentSession));
      }

      logger.error('❌ REST: Error leaving call', error);

      const errorMessage = error.message || 'Failed to leave call';
      const errorCode = errorMessage.split(':')[0];
      const message = errorMessage.includes(':')
        ? errorMessage.split(':').slice(1).join(':').trim()
        : errorMessage;

      const statusCode = errorCode === 'CALL_NOT_FOUND' ? 404 : 400;

      return sendError(reply, statusCode, errorCode, { message });
    }
  });
}
