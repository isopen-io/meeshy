/**
 * REJOINDRE UN APPEL (appels-12, #26465).
 *
 * Entrer dans la salle, l'annoncer, et rejouer l'offre retenue pour qui arrive après elle.
 */
import { ROOMS } from '@meeshy/shared/types/socketio-events';
import { CALL_ERROR_CODES, CALL_EVENTS } from '@meeshy/shared/types/video-call';
import { resolveParticipantAvatar } from '@meeshy/shared/utils/participant-helpers';
import { isValidationFailure, validateSocketEvent } from '../middleware/validation';
import { CallAlreadyEndedError } from '../services/CallService';
import { hasUserAlreadyAnswered } from '../services/call-push-mirroring';
import { logger } from '../utils/logger';
import { SOCKET_RATE_LIMITS, checkSocketRateLimit } from '../utils/socket-rate-limiter';
import { socketJoinCallSchema } from '../validation/call-schemas';
import { announceParticipantJoined, joinedEventFor } from './call-join-announce';
import { resolveJoinParticipantId } from './call-participants';
import { announceRecordingArrival } from './call-recording-events';
import { dismissLosingDevice } from './call-device-holders';
import { isCallRevenant } from './call-rejoin';
import { evictStaleSameUserSockets } from './call-room-eviction';
import { parseCallHandlerError } from './utils/call-error-parsing';
import type { CallError, CallJoinAck, CallJoinEvent, CallParticipantJoinedEvent } from '@meeshy/shared/types/video-call';
import type { CallEventDeps, CallSocketContext } from './call-event-deps';
import type { MeeshySocket as Socket } from './typed-socket';

type JoinedSession = NonNullable<CallJoinAck['data']>['callSession'];

export type CallJoinEventDeps = Pick<CallEventDeps,
  | 'bufferedOfferFor'
  | 'callHolders'
  | 'callRecording'
  | 'callService'
  | 'cancelDisconnectGrace'
  | 'captureJournal'
  | 'clearBufferedOfferFor'
  | 'participantResolverDependencies'
  | 'peerReconnection'
  | 'rateLimiter'
  | 'signalReplay'
>;

export function registerCallJoinEvent(deps: CallJoinEventDeps, socket: Socket, { io, getUserId, rememberAuth, denyAnonymous }: CallSocketContext): void {
  /**
   * call:join - Client joins an existing call
   * CVE-002: Added rate limiting (20 req/min)
   * CVE-006: Added input validation
   */
  socket.on(CALL_EVENTS.JOIN, async (data: CallJoinEvent, ack?: (response: CallJoinAck) => void) => {
    try {
      const userId = getUserId(socket.id);
      if (!userId) {
        ack?.({ success: false, error: { code: CALL_ERROR_CODES.NOT_AUTHENTICATED, message: 'User not authenticated' } });
        socket.emit(CALL_EVENTS.ERROR, {
          code: 'NOT_AUTHENTICATED',
          message: 'User not authenticated',
          callId: data?.callId
        } as CallError);
        return;
      }
      if (denyAnonymous()) {
        ack?.({ success: false, error: { code: CALL_ERROR_CODES.PERMISSION_DENIED, message: 'Anonymous users cannot join calls' } });
        return;
      }
      rememberAuth(userId);

      // CVE-002: Rate limiting check
      const rateLimitPassed = await checkSocketRateLimit(
        socket,
        userId,
        SOCKET_RATE_LIMITS.CALL_JOIN,
        deps.rateLimiter,
        CALL_EVENTS.ERROR
      );
      if (!rateLimitPassed) {
        ack?.({ success: false, error: { code: CALL_ERROR_CODES.RATE_LIMIT_EXCEEDED, message: 'Rate limit exceeded' } });
        return;
      }

      // CVE-006: Validate input data
      const validation = validateSocketEvent(socketJoinCallSchema, data);
      if (isValidationFailure(validation)) {
        const { error: validationError, details: validationDetails } = validation;
        ack?.({ success: false, error: { code: CALL_ERROR_CODES.VALIDATION_ERROR, message: validationError } });
        socket.emit(CALL_EVENTS.ERROR, {
          code: CALL_ERROR_CODES.VALIDATION_ERROR,
          message: validationError,
          details: validationDetails ? { issues: validationDetails } : undefined,
          callId: data?.callId
        } as CallError);
        return;
      }

      logger.info('📞 Socket: call:join', {
        socketId: socket.id,
        userId,
        callId: data.callId
      });

      // Resolve participantId from userId + callId
      const joinParticipantId = await resolveJoinParticipantId(deps.participantResolverDependencies(), userId, data.callId);
      if (!joinParticipantId) {
        ack?.({ success: false, error: { code: CALL_ERROR_CODES.NOT_A_PARTICIPANT, message: 'You are not a participant in this conversation' } });
        socket.emit(CALL_EVENTS.ERROR, {
          code: CALL_ERROR_CODES.NOT_A_PARTICIPANT,
          message: 'You are not a participant in this conversation',
          callId: data.callId
        } as CallError);
        return;
      }

      // CVE-005: Join call via service (returns dynamic ICE servers).
      //
      // Audit 2026-05-11 — race fix: joinCall transitions DB status to
      // 'connecting' inside its Prisma transaction, then runs auxiliary
      // work (TURN credential generation, participant enrichment) OUTSIDE
      // that transaction. If anything in the auxiliary block throws, the
      // outer catch fires and the previous explicit `clearRingingTimeout`
      // at this site is skipped — leaving the 60s timer live against a
      // call already in 'connecting'. With Phase 2's fixed timeout
      // callback (atomic updateMany scoped to ringing/initiated only)
      // the leaked timer is now harmless to the call state, but it would
      // still spuriously emit call:ended/call:missed once the timeout
      // window expires. Item F follow-up below explains why join no
      // longer clears the ringing timer at all — see that note past the
      // catch block for the current (and final) ownership of the clear.
      const joinStartedAt = new Date();
      const joinResult = await deps.callService.joinCall({
        callId: data.callId,
        userId,
        participantId: joinParticipantId,
        onRing: data.onRing,
        settings: data.settings
      });

      // CALL-RESILIENCE — a (re)join cancels any pending disconnect grace
      // timer for this user on this call: the participant's signaling
      // socket is back (reconnected after a network blip or a gateway
      // restart), so the call that was armed for grace-ending when their
      // socket dropped must ride on. Deliberately placed AFTER joinCall
      // succeeds (not before, where it previously lived) — a join that
      // itself fails transiently (DB hiccup, race) must not silently
      // disarm the grace timer protecting a call that is still genuinely
      // active; the timer is the only thing left standing in that case.
      deps.cancelDisconnectGrace(data.callId, userId);

      const { callSession, iceServers } = joinResult;

      // #11468 — tant que l'appelé n'a pas décroché, chacun de ses appareils
      // qui sonne garde sa place dans la room (l'offre doit atteindre celui qui
      // décrochera) ; un même utilisateur déjà participant n'est réannoncé
      // qu'après le décroché, sur une socket neuve (reconnexion).
      const alreadyInRoom = socket.rooms?.has(ROOMS.call(data.callId)) === true;
      const calleeStillRinging = !callSession.answeredAt && callSession.initiatorId !== userId;
      const idempotentJoin = joinResult.rejoined === true && (alreadyInRoom || calleeStillRinging);

      // #24484 — reprendre l'appel exige une preuve : l'initiateur (aucun de ses appareils ne sonne), un geste (`takeOver`), un média tenu.
      const takesOver = callSession.initiatorId === userId || data.takeOver === true || data.mediaConnectionKept === true;
      const answeredHere = hasUserAlreadyAnswered(callSession, userId);

      // #26712 — une jointure sans geste d'un appareil revenu d'une coupure ne reprend pas l'appel à celui que l'utilisateur a choisi.
      const seat = { io, callId: data.callId, userId, socketId: socket.id, handshake: socket.handshake };
      if (data.takeOver !== true && data.onRing !== true && await deps.callHolders.refusesReturn({ ...seat, mediaConnectionKept: data.mediaConnectionKept })) {
        dismissLosingDevice(socket, data.callId, { takenOver: true });
        ack?.({ success: true, data: { callSession: callSession as unknown as JoinedSession, iceServers } });
        return;
      }

      // #25742 — l'appareil perdant qui rejoint après le décroché reste hors de la salle.
      if (await deps.callHolders.refusesJoin({ io, callId: data.callId, userId, initiatorId: callSession.initiatorId, socketId: socket.id, onRing: data.onRing, takesOver })) {
        socket.leave(ROOMS.call(data.callId));
        socket.emit(CALL_EVENTS.ALREADY_ANSWERED, { callId: data.callId });
        ack?.({ success: true, data: { callSession: callSession as unknown as JoinedSession, iceServers } });
        return;
      }

      // Join call room
      await socket.join(ROOMS.call(data.callId));

      deps.peerReconnection.rejoined(socket, { callId: data.callId, participantId: joinParticipantId, userId });
      // #26712 — le geste se retient AVANT l'éviction : elle passe la tenue, et la coupure de l'ancien détenteur avec elle.
      if (data.takeOver === true && (answeredHere || callSession.initiatorId === userId)) await deps.callHolders.choose(seat);
      // C8 — evict our own stale sockets; the remaining room feeds the broadcast below (#9087).
      // #24484 — une jointure sans preuve, le compte ayant décroché, n'écarte personne : l'appareil qui tient l'appel le garde.
      const roomAfterEviction = calleeStillRinging || (answeredHere && !takesOver)
        ? null
        : await evictStaleSameUserSockets({ io, callId: data.callId, userId, socketId: socket.id, getUserId, takeOver: answeredHere ? deps.callHolders.takeOver : undefined });

      // Get the participant that just joined
      const participant = callSession.participants.find(
        p => ((p.participant?.userId || p.participantId) === userId) && !p.leftAt
      );

      if (!participant) {
        throw new Error('Participant not found after joining');
      }

      // #26717 — cette arrivée-là ne change rien au média du pair : elle ne s'annonce pas, il renégocierait.
      const unannounced = idempotentJoin || (answeredHere && !takesOver
        && await deps.callHolders.joinsBesideHolder({ io, callId: data.callId, userId, socketId: socket.id }));

      // Prepare event data
      const joinedEvent: CallParticipantJoinedEvent = {
        callId: callSession.id,
        participant: {
          id: participant.id,
          callSessionId: participant.callSessionId,
          userId: participant.participant?.userId || participant.participantId,
          role: participant.role,
          joinedAt: participant.joinedAt,
          leftAt: participant.leftAt,
          isAudioEnabled: participant.isAudioEnabled,
          isVideoEnabled: participant.isVideoEnabled,
          username: participant.participant?.user?.username || participant.participant?.displayName,
          displayName: participant.participant?.displayName || participant.participant?.user?.displayName,
          avatar: resolveParticipantAvatar(participant.participant)
        },
        mode: callSession.mode
      };

      // ACK with call session and ICE servers (with time-limited TURN credentials)
      ack?.({ success: true, data: { callSession: callSession as unknown as JoinedSession, iceServers } });

      // Broadcast to all OTHER call participants with per-user TURN credentials (§3.4)
      // The caller needs iceServers from this event to configure WebRTC before creating SDP offer
      announceParticipantJoined({
        sockets: unannounced ? [] : (roomAfterEviction ?? await io.local.in(ROOMS.call(data.callId)).fetchSockets()),
        joinerSocketId: socket.id,
        getUserId,
        generateIceServers: (remoteUserId) => deps.callService.generateIceServers(remoteUserId),
        event: joinedEventFor(joinedEvent, data, joinResult)
      });
      announceRecordingArrival({ io, authority: deps.callRecording, journal: deps.captureJournal }, callSession.id, userId).catch((error: unknown) => logger.error('call-recording arrival failed', { error }));

      // §4.6 — replay a buffered offer to the joining participant. If the
      // caller's offer arrived before this socket was in the room (PushKit
      // wake / churn), it was buffered; deliver it now so the callee can
      // answer instead of waiting forever (bug a/d). Epoch-guarded on the
      // client (stale offers dropped via negotiationId).
      // Match the same identity the relay uses to resolve `signal.to`:
      // the participant's real userId (registered) or participantId (anon).
      const joinerParticipantId = participant.participant?.userId || participant.participantId;
      const revenant = isCallRevenant({ answeredAt: callSession.answeredAt, rows: callSession.participants, userId, joinStartedAt });
      if (revenant) deps.clearBufferedOfferFor(data.callId, userId, joinerParticipantId);
      const replayOffer = revenant ? null : deps.bufferedOfferFor(data.callId, userId, joinerParticipantId);
      if (replayOffer) {
        // C2 — verify the offer sender is still an active participant before
        // replaying. If the sender left between buffering and this join, the
        // offer is stale: replaying it would expose the departed sender's
        // identity to the joining participant and trigger a dead negotiation
        // (answer sent to nobody). callSession is already in scope from joinCall.
        const senderId = replayOffer.signal.from;
        const senderActive = callSession.participants.some(
          (p: { leftAt: Date | null; participantId: string; participant?: { userId?: string | null } | null }) =>
            !p.leftAt && (
              (p.participant?.userId ?? p.participantId) === senderId ||
              p.participantId === senderId
            )
        );
        const slot = `${data.callId}:${replayOffer.signal.to}`;
        if (senderActive && !deps.signalReplay.wasDeliveredTo(slot, socket.id)) {
          const candidates = deps.signalReplay.candidatesFor(slot);
          socket.emit(CALL_EVENTS.SIGNAL, replayOffer);
          candidates.forEach((candidate) => socket.emit(CALL_EVENTS.SIGNAL, candidate));
          deps.signalReplay.delivered(slot, [socket.id]);
          logger.info('📦 [CALL] Replayed buffered offer on (re)join', {
            callId: data.callId,
            to: userId,
            type: replayOffer.signal.type,
            candidates: candidates.length
          });
        } else if (!senderActive) {
          // Vague 138 — scoped to THIS joiner's own stale slot, mirroring
          // `clearBufferedOfferFor`'s doc comment (the group-call bug it
          // fixed for call:leave/call:force-leave/call:end). This branch
          // used to call whole-call `clearBufferedOffer(data.callId)`: we
          // only just proved ONE recipient's slot (this joiner's) is stale
          // because ITS sender left, but a call-wide sweep also discards
          // every OTHER still-active recipient's unrelated pending offer on
          // the SAME call (e.g. a slow third participant who hasn't
          // (re)joined the room yet) — permanently starving their mesh
          // connection to whoever sent it, the exact same failure mode
          // `clearBufferedOfferFor` was introduced to prevent.
          deps.clearBufferedOfferFor(data.callId, userId, joinerParticipantId);
          logger.info('📦 [CALL] Buffered offer sender no longer active — dropped', {
            callId: data.callId,
            type: replayOffer.signal.type
          });
        }
      }

      // Audit P1-27 originally emitted ALREADY_ANSWERED unconditionally
      // here, on every successful join. Vague 104 — Item F (above) changed
      // what a join MEANS: since then, joinCallAttempt only ever
      // transitions the call to `ringing` (the callee's device is ringing,
      // receiving the SDP offer) — never `active`. An unconditional emit
      // here therefore fired on ORDINARY multi-device ringing (any second
      // device auto-early-joining the room to receive the offer while
      // still ringing, e.g. iOS's `joinCallRoomReliably`), not on an actual
      // answer — so a second ringing device would immediately dismiss its
      // still-unanswered incoming-call UI as "answered elsewhere". The
      // genuine "callee answered" transition happens on the SDP `answer`
      // signal (`call:signal`, below), which is where this notification
      // now lives — gated by the same `shouldMirrorAnsweredElsewhere`
      // predicate as its push-notification twin (Audit Vague 27).

      logger.info('✅ Socket: User joined call', {
        callId: data.callId,
        userId,
        participantId: participant.id
      });
    } catch (error) {
      logger.error('❌ Socket: Error joining call', error);

      const { code: errorCode, message } = parseCallHandlerError(error, 'Failed to join call');

      // Vague 161 — `CallAlreadyEndedError` carries the call's REAL
      // `endReason` (Prisma) on top of the generic code/message pair above.
      // Forwarded on the ack only: `rejoinActiveCallAfterReconnect` (web)
      // used to hardcode `reason: 'completed'` on its synthetic
      // `CallEndedEvent` for EVERY CALL_ENDED ack, including one whose real
      // cause was `connectionLost`/`heartbeatTimeout` — silently defeating
      // the retry-on-transient-failure offer for the one case it exists for
      // (a reconnect that lost the race against the disconnect-grace
      // window). See tasks/calls-fonctionnel-todo.md Vague 160 follow-up.
      const endReason = error instanceof CallAlreadyEndedError ? error.endReason : undefined;

      // Audit gateway (2026-07-28) — this ack previously sent only the bare
      // `message` string despite `errorCode` already being computed above,
      // violating the documented `CallJoinAck.error: {code, message}` shape
      // (packages/shared/types/video-call.ts) and silently breaking the web
      // reconnect-rejoin cleanup path, which gates on `ack.error.code ===
      // 'CALL_ENDED'` (apps/web/components/video-call/CallManager.tsx) —
      // that branch could never fire because `code` was always undefined.
      ack?.({ success: false, error: { code: errorCode, message, ...(endReason ? { endReason } : {}) } });
      // callId systématique : sans lui, le garde de scoping par appel côté
      // client (CallError.callId, audit iOS 2026-07-08) ne peut pas
      // s'appliquer — un CALL_ENDED de rejoin tardif doit nommer SON appel.
      socket.emit(CALL_EVENTS.ERROR, {
        code: errorCode,
        message,
        callId: data?.callId
      } as CallError);
      // #19778 — CALL_ENDED prouve l'appel fini : la carte restée `call-live` se réécrit et se rediffuse (idempotent, sans effet si déjà terminale).
      if (error instanceof CallAlreadyEndedError && data?.callId) {
        deps.callService.finalizeCallSummary(data.callId);
      }
    }
    // Item F follow-up (chaos-2 re-test) — the join deliberately does NOT
    // clear the ringing timer anymore: the callee EARLY-joins while still
    // ringing (the offer must flow during the ring), and clearing here left
    // no server-side bound on the ring after any join — and wiped the timer
    // the boot rehydration had just re-armed after a mid-ring restart (the
    // call then decayed via the GC tier at ~150s instead of resolving
    // missed at its nominal remaining budget). The SDP answer path and the
    // terminal paths (leave/end/GC, item I) own the clear.
  });
}
