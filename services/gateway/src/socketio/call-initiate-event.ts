/**
 * LANCER UN APPEL ET FAIRE SONNER (appels-12, #26465).
 */
import { ROOMS } from '@meeshy/shared/types/socketio-events';
import { CALL_ERROR_CODES, CALL_EVENTS } from '@meeshy/shared/types/video-call';
import { PARTICIPATION_VIVANTE } from '@meeshy/shared/utils/participation-vivante';
import { isValidationFailure, validateSocketEvent } from '../middleware/validation';
import { ringableCallees } from '../services/calls/callRingPolicy';
import { startSilentGroup } from '../services/conversations/announceStartedGroup';
import { logger } from '../utils/logger';
import { SOCKET_RATE_LIMITS, checkSocketRateLimit } from '../utils/socket-rate-limiter';
import { socketInitiateCallSchema } from '../validation/call-schemas';
import { alreadyActiveCallDetails } from './call-rejoin';
import { buildCallInitiatedEvent, pushIncomingCall, ringCalleeSockets, ringConversationFields } from './call-ring';
import { parseCallHandlerError } from './utils/call-error-parsing';
import type { CallError, CallInitiateAck, CallInitiateEvent } from '@meeshy/shared/types/video-call';
import type { CallEventDeps, CallSocketContext } from './call-event-deps';
import type { MeeshySocket as Socket } from './typed-socket';

export type CallInitiateEventDeps = Pick<CallEventDeps,
  | 'buildRingingTimeoutHandler'
  | 'callService'
  | 'notificationService'
  | 'postLiveCallMessage'
  | 'prisma'
  | 'pushService'
  | 'rateLimiter'
  | 'resolveParticipantId'
>;

export function registerCallInitiateEvent(deps: CallInitiateEventDeps, socket: Socket, { io, getUserId, rememberAuth, denyAnonymous }: CallSocketContext): void {
  /**
   * call:initiate - Client initiates a new call
   * CVE-002: Added rate limiting (5 req/min)
   * CVE-006: Added input validation
   */
  socket.on(CALL_EVENTS.INITIATE, async (data: CallInitiateEvent, ack?: (response: CallInitiateAck) => void) => {
    try {
      const userId = getUserId(socket.id);
      if (!userId) {
        ack?.({ success: false, error: { code: CALL_ERROR_CODES.NOT_AUTHENTICATED, message: 'User not authenticated' } });
        socket.emit(CALL_EVENTS.ERROR, {
          code: 'NOT_AUTHENTICATED',
          message: 'User not authenticated'
        } as CallError);
        return;
      }
      if (denyAnonymous()) {
        ack?.({ success: false, error: { code: CALL_ERROR_CODES.PERMISSION_DENIED, message: 'Anonymous users cannot initiate calls' } });
        return;
      }
      rememberAuth(userId);

      // CVE-002: Rate limiting check
      const rateLimitPassed = await checkSocketRateLimit(
        socket,
        userId,
        SOCKET_RATE_LIMITS.CALL_INITIATE,
        deps.rateLimiter,
        CALL_EVENTS.ERROR
      );
      if (!rateLimitPassed) {
        ack?.({ success: false, error: { code: CALL_ERROR_CODES.RATE_LIMIT_EXCEEDED, message: 'Rate limit exceeded' } });
        return;
      }

      // CVE-006: Validate input data
      const validation = validateSocketEvent(socketInitiateCallSchema, data);
      if (isValidationFailure(validation)) {
        const { error: validationError, details: validationDetails } = validation;
        ack?.({ success: false, error: { code: CALL_ERROR_CODES.VALIDATION_ERROR, message: validationError } });
        socket.emit(CALL_EVENTS.ERROR, {
          code: CALL_ERROR_CODES.VALIDATION_ERROR,
          message: validationError,
          details: validationDetails ? { issues: validationDetails } : undefined
        } as CallError);
        return;
      }

      logger.info('📞 Socket: call:initiate', {
        socketId: socket.id,
        userId,
        conversationId: data.conversationId,
        type: data.type
      });

      // Resolve participantId from userId + conversationId
      const participantId = await deps.resolveParticipantId(userId, data.conversationId);
      if (!participantId) {
        ack?.({ success: false, error: { code: CALL_ERROR_CODES.NOT_A_PARTICIPANT, message: 'You are not a participant in this conversation' } });
        socket.emit(CALL_EVENTS.ERROR, {
          code: CALL_ERROR_CODES.NOT_A_PARTICIPANT,
          message: 'You are not a participant in this conversation'
        } as CallError);
        return;
      }

      // Initiate call via service
      const callSession = await deps.callService.initiateCall({
        conversationId: data.conversationId,
        initiatorId: userId,
        participantId,
        type: data.type,
        settings: data.settings ? { screenShareEnabled: data.settings.screenShareEnabled } : undefined
      });

      // CRITICAL: Initiator must join the call room to receive participant-joined events
      await socket.join(ROOMS.call(callSession.id));

      logger.info('✅ Socket: Initiator joined call room', {
        callId: callSession.id,
        userId,
        room: ROOMS.call(callSession.id)
      });

      const initiatedEvent = buildCallInitiatedEvent(callSession, data.conversationId);

      // ACK to initiator with callId, mode AND iceServers — the iceServers
      // MUST be returned synchronously so the initiator's RTCPeerConnection
      // is built with TURN credentials BEFORE the SDP offer is created.
      // Without this, the offer carries STUN-only candidates and NAT-symmetric
      // peers can never connect.
      const initiatorIceServers = deps.callService.generateIceServers(userId);
      ack?.({
        success: true,
        data: {
          callId: callSession.id,
          mode: callSession.mode,
          iceServers: initiatorIceServers,
          ttl: deps.callService.getIceServerTtl(),
        }
      });

      // #14644 — un groupe silencieux s'annonce (conversation:new + invitation) AVANT de sonner.
      await startSilentGroup({ prisma: deps.prisma, io, notificationService: deps.notificationService() }, data.conversationId)
        .catch((err) => logger.error('silent group not announced before the ring', { conversationId: data.conversationId, err }));

      // Live-call message — fire-and-forget, AFTER the ack: the "Appel …
      // en cours" bubble must never gate (or fail) the call setup.
      /* istanbul ignore next -- postLiveCallMessage has its own internal catch and never rejects */
      deps.postLiveCallMessage(callSession.id).catch((err) => {
        logger.error('❌ postLiveCallMessage failed after initiate', { callId: callSession.id, err });
      });

      // Get all conversation participants to notify (excluding initiator)
      const conversationParticipants = await deps.prisma.participant.findMany({
        where: {
          conversationId: data.conversationId,
          ...PARTICIPATION_VIVANTE,
          userId: { not: null }
        },
        select: {
          userId: true, messageRequestAt: true
        }
      });

      const memberUserIds = await ringableCallees(deps.prisma, {
        callerUserId: userId,
        calleeUserIds: conversationParticipants.flatMap(p => (p.userId && !p.messageRequestAt ? [p.userId] : [])), // #14107 (M2) : une demande en attente ne sonne pas
      });
      logger.info('📋 Conversation members to notify', {
        conversationId: data.conversationId,
        memberUserIds
      });

      const { notifiedSocketsCount, foregroundUserIds } = await ringCalleeSockets(
        { io, prisma: deps.prisma, callService: deps.callService },
        { callerUserId: userId, calleeUserIds: memberUserIds, event: initiatedEvent }
      );

      logger.info('✅ Socket: Call initiated and sent to members', {
        callId: callSession.id,
        conversationId: data.conversationId,
        totalMembers: memberUserIds.length,
        notifiedSockets: notifiedSocketsCount
      });

      // Phase 1 fix P2 — schedule 60s ringing timeout. If no answer arrives,
      // force transition to 'missed' and broadcast call:ended + call:missed.
      // Reference: docs/superpowers/specs/2026-05-10-calls-sota-redesign-design.md §2.5
      // Audit 2026-05-11 — multiple fixes applied:
      //   - Use real CallStatus / CallEndReason enums (was 'no_answer' as
      //     any which Prisma rejected at runtime, swallowed by .catch,
      //     leaving the call in 'ringing' forever in the DB).
      //   - Replace findUnique + updateCallStatus with atomic updateMany
      //     scoped to the eligible source statuses, eliminating a TOCTOU
      //     race where a concurrent call:join could promote the call to
      //     'connecting' between read and write.
      //   - Trigger handleMissedCall so offline callees actually receive
      //     a missed-call push notification (the entire infrastructure
      //     was already wired but never invoked from this path).
      //   - Emit CALL_EVENTS.MISSED in addition to CALL_EVENTS.ENDED so
      //     online clients can render an in-app missed-call banner
      //     without round-tripping through push.
      deps.callService.scheduleRingingTimeout(
        callSession.id,
        deps.buildRingingTimeoutHandler(io, callSession.id)
      );

      // Send VoIP push to offline members for incoming call wake-up
      if (deps.pushService()) {
        await pushIncomingCall({ prisma: deps.prisma, callService: deps.callService, pushService: deps.pushService() }, {
          callId: callSession.id,
          conversationId: data.conversationId,
          callerUserId: userId,
          callerName: callSession.initiator.displayName || callSession.initiator.username || 'Unknown',
          callerAvatar: callSession.initiator.avatar || undefined,
          isVideo: data.type === 'video',
          calleeUserIds: memberUserIds,
          foregroundUserIds,
          ...ringConversationFields(initiatedEvent),
        });
      }
    } catch (error) {
      logger.error('Error initiating call', error);

      const { code: errorCode, message } = parseCallHandlerError(error, 'Failed to initiate call');
      ack?.({ success: false, error: { code: errorCode, message, ...(await alreadyActiveCallDetails(deps.prisma, errorCode, data?.conversationId)) } });
      socket.emit(CALL_EVENTS.ERROR, { code: errorCode, message } as CallError);
    }
  });
}
