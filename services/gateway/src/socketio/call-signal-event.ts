/**
 * LE RELAIS DES SIGNAUX WEBRTC ENTRE DEUX PARTICIPANTS (appels-12, #26465).
 *
 * Offre, réponse et candidats vont aux seules sockets du destinataire ; une cible absente retrouve l'offre au retour.
 */
import { CallStatus } from '@meeshy/shared/prisma/client';
import { CALL_ERROR_CODES, CALL_EVENTS } from '@meeshy/shared/types/video-call';
import { isValidationFailure, validateSocketEvent } from '../middleware/validation';
import type { CallService } from '../services/CallService';
import { hasUserAlreadyAnswered, shouldMirrorAnsweredElsewhere } from '../services/call-push-mirroring';
import { answeringLines, markCallParticipantsAnswered } from '../services/calls/callParticipantAnswered';
import { logger } from '../utils/logger';
import { SOCKET_RATE_LIMITS, callSignalBudgetId, checkSocketRateLimit } from '../utils/socket-rate-limiter';
import { socketSignalSchema } from '../validation/call-schemas';
import { dismissLosingDevice, mirrorAnsweredElsewhere } from './call-device-holders';
import { evictStaleSameUserSockets } from './call-room-eviction';
import { callSocketIdsOf } from './call-room-sockets';
import type { CallError, CallSignalAck, CallSignalEvent } from '@meeshy/shared/types/video-call';
import type { CallEventDeps, CallSocketContext } from './call-event-deps';
import type { MeeshySocket as Socket } from './typed-socket';

export type CallSignalEventDeps = Pick<CallEventDeps,
  | 'bufferOffer'
  | 'bufferedOffers'
  | 'callHolders'
  | 'callService'
  | 'clearBufferedOfferFor'
  | 'getSignalSession'
  | 'prisma'
  | 'pushService'
  | 'rateLimiter'
  | 'refreshSignalSession'
  | 'signalReplay'
>;

export function registerCallSignalEvent(deps: CallSignalEventDeps, socket: Socket, { io, getUserId }: CallSocketContext): void {
  /**
   * call:signal - WebRTC signaling (SDP offer/answer, ICE candidates)
   * CVE-001: Added WebRTC signal validation with size limits
   * CVE-002: Added rate limiting (100 req/10s)
   * CVE-006: Added input validation
   */
  socket.on(CALL_EVENTS.SIGNAL, async (data: CallSignalEvent, ack?: (response: CallSignalAck) => void) => {
    /**
     * Un refus de signal se dit DEUX FOIS, et par un SEUL site.
     *
     * `call:error` est le canal de diagnostic — diffusé, sans corrélation
     * avec l'émission qui l'a causé. L'ACQUITTEMENT est le seul signal que
     * l'appelant qui ATTEND puisse rattacher à son propre envoi, et
     * `CallSdpSignaler` (iOS) attend : il rejoue l'offre et la réponse en
     * backoff exponentiel tant que rien ne revient. SEPT sorties de ce
     * handler ne disaient que la première moitié — la garde de débit et le
     * `catch` compris — si bien qu'un refus DÉFINITIF se présentait au client
     * comme une expiration, donc comme une panne de réseau à rejouer
     * (#18632). Deux autres acquittaient un `{ success: false }` NU, sans le
     * code qui dit s'il faut rejouer.
     *
     * Les deux moitiés vivent ici ENSEMBLE parce qu'une règle qu'il faut
     * retaper à chaque sortie est une règle qu'une sortie finira par ne pas
     * avoir : c'est exactement ce qui est arrivé, cinq fois de suite.
     */
    const refuse = (code: string, message: string, details?: CallError['details']): void => {
      socket.emit(CALL_EVENTS.ERROR, {
        code,
        message,
        ...(details ? { details } : {}),
        callId: data?.callId
      } as CallError);
      ack?.({ success: false, error: { code, message } });
    };

    try {
      const userId = getUserId(socket.id);
      if (!userId) {
        refuse('NOT_AUTHENTICATED', 'User not authenticated');
        return;
      }

      // CVE-002: Rate limiting check (strict for signals to prevent spam).
      // #17952 — budgeted PER SOCKET: one device of the account flooding
      // signals must never refuse another device's SDP answer.
      const rateLimitPassed = await checkSocketRateLimit(
        socket,
        callSignalBudgetId(userId, socket.id),
        SOCKET_RATE_LIMITS.CALL_SIGNAL,
        deps.rateLimiter,
        CALL_EVENTS.ERROR
      );
      // `checkSocketRateLimit` a DÉJÀ émis `call:error` : seul l'acquittement
      // manque ici, et c'est lui que l'appelant attend.
      if (!rateLimitPassed) {
        ack?.({
          success: false,
          error: { code: CALL_ERROR_CODES.RATE_LIMIT_EXCEEDED, message: 'Rate limit exceeded' }
        });
        return;
      }

      // CVE-001 & CVE-006: Validate signal data structure and size
      const validation = validateSocketEvent(socketSignalSchema, data);
      if (isValidationFailure(validation)) {
        const { error: validationError, details: validationDetails } = validation;
        logger.warn('Invalid WebRTC signal', {
          userId,
          error: validationError,
          details: validationDetails ? { issues: validationDetails } : undefined
        });
        refuse(
          CALL_ERROR_CODES.INVALID_SIGNAL,
          validationError,
          validationDetails ? { issues: validationDetails } : undefined
        );
        return;
      }

      logger.info('📞 Socket: call:signal', {
        socketId: socket.id,
        userId,
        callId: data.callId,
        signalType: data.signal.type,
        from: data.signal.from,
        to: data.signal.to
      });

      // Per-call ICE candidate rate limit — prevents a malicious or buggy client
      // from flooding a specific call with candidates even within the global signal budget.
      if (data.signal.type === 'ice-candidate') {
        const iceAllowed = await deps.rateLimiter.checkLimit(
          `${userId}:${data.callId}`,
          SOCKET_RATE_LIMITS.CALL_ICE_CANDIDATE
        );
        if (!iceAllowed) {
          refuse(CALL_ERROR_CODES.RATE_LIMIT_EXCEEDED, 'Too many ICE candidates — slow down');
          return;
        }
      }

      // CVE-001: Verify sender is actually a participant in the call.
      // Audit #10 — session servie du cache TTL court pendant les rafales
      // ICE. Deux garde-fous de correction : un `answer` lit TOUJOURS
      // frais (isFirstAnswer dépend du answeredAt pré-update), et un
      // participant absent du cache force UNE re-lecture avant tout rejet
      // (join tout frais pas encore visible dans l'entrée cachée).
      const findSender = (session: Awaited<ReturnType<CallService['getCallSession']>>) =>
        session.participants.find(
          p => ((p.participant?.userId || p.participantId) === userId) && !p.leftAt
        );
      const findTarget = (session: Awaited<ReturnType<CallService['getCallSession']>>) =>
        session.participants.find(
          p => ((p.participant?.userId || p.participantId) === data.signal.to) && !p.leftAt
        );

      const freshRead = data.signal.type === 'answer';
      let callSession = freshRead
        ? await deps.refreshSignalSession(data.callId)
        : await deps.getSignalSession(data.callId);
      let senderParticipant = findSender(callSession);
      let targetParticipant = findTarget(callSession);
      if ((!senderParticipant || !targetParticipant) && !freshRead) {
        callSession = await deps.refreshSignalSession(data.callId);
        senderParticipant = findSender(callSession);
        targetParticipant = findTarget(callSession);
      }

      if (!senderParticipant) {
        logger.warn('⚠️ Socket: Sender not a participant in call', {
          userId,
          callId: data.callId
        });
        refuse(CALL_ERROR_CODES.NOT_A_PARTICIPANT, 'You are not in this call');
        return;
      }

      // CVE-001: Verify signal.from matches the authenticated user
      if (data.signal.from !== userId && data.signal.from !== senderParticipant.participantId) {
        logger.warn('⚠️ Socket: Signal sender mismatch', {
          userId,
          signalFrom: data.signal.from,
          callId: data.callId
        });
        refuse(
          CALL_ERROR_CODES.SIGNAL_SENDER_MISMATCH,
          'Signal sender does not match authenticated user'
        );
        return;
      }

      // CVE-001: Validate target participant (resolved above, cache-aware)
      if (!targetParticipant) {
        logger.warn('⚠️ Socket: Target participant not found', {
          callId: data.callId,
          targetId: data.signal.to
        });
        refuse(CALL_ERROR_CODES.TARGET_NOT_FOUND, 'Target participant not found in call');
        return;
      }

      // #25742 — une seule réponse par compte se relaie, et l'appareil perdant ne signale plus rien au pair (acquitté, pour qu'il ne rejoue pas).
      const alreadyAnswered = data.signal.type === 'answer' && hasUserAlreadyAnswered(callSession, userId);
      const deviceClaim = { io, callId: data.callId, userId, initiatorId: callSession.initiatorId, socketId: socket.id, candidate: data.signal.type === 'ice-candidate' };
      if (data.signal.type === 'answer'
        ? await deps.callHolders.refusesAnswer({ ...deviceClaim, alreadyAnswered })
        : await deps.callHolders.refusesSignal(deviceClaim)) {
        dismissLosingDevice(socket, data.callId, { takenOver: deps.callHolders.wasTakenFrom(deviceClaim) });
        ack?.({ success: true });
        return;
      }

      // TARGETED EMIT: Forward signal ONLY to the target participant's sockets
      // Resolves target userId to their socketIds within the call room
      const targetUserId = targetParticipant.participant?.userId || targetParticipant.participantId;
      const targetSocketIds = await callSocketIdsOf({ io, callId: data.callId, userId: targetUserId, getUserId });
      // #18242 — qui cette réponse marque, lu AVANT que le tampon ne change (R1), sur les deux branches (R4).
      const answering = data.signal.type !== 'answer' ? [] : answeringLines({
        answerer: { ids: [userId, senderParticipant.participantId], line: senderParticipant },
        offerer: { ids: [targetUserId, targetParticipant.participantId], line: targetParticipant },
        bufferedSignalFor: (slot) => deps.bufferedOffers.get(`${data.callId}:${slot}`)?.signal.signal
      });

      if (targetSocketIds.length === 0) {
        // §4.6 — target not in the room yet (PushKit wake / socket churn /
        // 2nd device). Instead of silently losing the signal, buffer it so
        // it is replayed when the target (re)joins. ICE candidates are
        // dropped as before (they are re-gathered after the buffered offer
        // is applied). `answer` is buffered too — the same churn that
        // motivates offer-buffering can just as easily hit the CALLER
        // between replaying its buffered offer to the callee and receiving
        // the callee's answer back (offer/ice-restart buffer for the
        // callee's slot, answer for the caller's slot — independent keys,
        // see `bufferOffer`). Without this an answer arriving while the
        // caller's socket is briefly down was silently dropped with no
        // recovery path, stalling the call one-sided. The caller still gets
        // success:false so its at-least-once retry can also fire; the
        // buffer is the backstop.
        if (data.signal.type === 'ice-candidate') {
          deps.signalReplay.candidateRelayed(`${data.callId}:${data.signal.to}`, { callId: validation.data.callId, signal: validation.data.signal });
        }
        if (data.signal.type === 'offer' || data.signal.type === 'ice-restart' || data.signal.type === 'answer') {
          deps.bufferOffer(data.callId, validation.data as CallSignalEvent);
          logger.info('📦 [CALL] Buffered signal for late (re)join', {
            callId: data.callId,
            to: data.signal.to,
            type: data.signal.type
          });
        }
        logger.warn('Target participant has no active sockets', {
          callId: data.callId,
          targetUserId
        });
        await markCallParticipantsAnswered(deps.prisma, answering);
        // Audit 2026-07-11 #3 — le mirror answered-elsewhere part MÊME quand
        // l'appelant n'a aucun socket à l'instant de l'answer (churn) : sans
        // lui les autres devices du callee sonnaient jusqu'à leur timeout.
        if (shouldMirrorAnsweredElsewhere({
          signalType: data.signal.type, answererUserId: userId,
          initiatorId: callSession.initiatorId, alreadyAnswered
        })) {
          mirrorAnsweredElsewhere({ socket, pushService: deps.pushService(), callId: data.callId, userId });
        }
        refuse(CALL_ERROR_CODES.TARGET_NOT_FOUND, 'Target participant has no active connection');
        return;
      }

      // Relay the Zod-validated payload (validation.data), not the raw
      // client object — socketSignalSchema is a plain z.object() so
      // schema.parse() strips any field not declared in it. Forwarding
      // the unvalidated `data` would let a client smuggle arbitrary extra
      // fields into the peer's signaling payload.
      // Cycle 107 — recomposé en littéral plutôt que relayé tel quel, et SANS
      // cast. Zod 4 infère toute propriété d'union comme OPTIONNELLE sous le
      // `strictNullChecks: false` de la passerelle (artefact d'INFÉRENCE : à
      // l'exécution, `signal` est requis et `socketSignalSchema` refuse une
      // charge qui l'omet). `{ signal?: WebRTCSignal }` n'est donc pas
      // assignable à `CallSignalEvent`, qui le déclare requis — alors que
      // LIRE la propriété rend bien l'union, `strictNullChecks` étant désactivé.
      // Reconstruire le littéral suffit à rétablir la correspondance ; le
      // `as CallSignalEvent` d'en dessous, lui, était une porte (cycle 105) et
      // part avec.
      const relayedSignal: CallSignalEvent = {
        callId: validation.data.callId,
        signal: validation.data.signal
      };
      for (const targetSocketId of targetSocketIds) {
        io.to(targetSocketId).emit(CALL_EVENTS.SIGNAL, relayedSignal);
      }

      // §4.6 — also buffer successfully-relayed offers. The target may have
      // received it but then churn its socket before answering; the buffer
      // lets it recover on rejoin (epoch-guarded, last-write-wins).
      if (data.signal.type === 'offer' || data.signal.type === 'ice-restart') {
        deps.bufferOffer(data.callId, relayedSignal);
        deps.signalReplay.delivered(`${data.callId}:${data.signal.to}`, targetSocketIds);
      }
      if (data.signal.type === 'ice-candidate') {
        deps.signalReplay.candidateRelayed(`${data.callId}:${data.signal.to}`, relayedSignal);
      }

      // Transition to active on first successful signal exchange
      if (data.signal.type === 'answer') {
        // Phase 1 fix P2 — answer signal transitions ringing → active.
        //
        // Calling-stack audit (group-calls gap analysis S3) — this must NOT
        // clear the call-wide ring timer for a GROUP call. `ringingTimeouts`
        // is keyed by callId, not by pair: in a mesh call to N callees, the
        // FIRST pair to complete SDP negotiation used to cancel the timer
        // for the entire call, so every callee who never answered at all
        // (never even opened the app) permanently lost their missed-call
        // notification — the ring-timeout callback that would eventually
        // run `createMissedCallNotifications` via `getUnrespondedParticipants`
        // simply never fired again for that call. Direct 1:1 calls keep the
        // original immediate clear (nothing left to wait for once the only
        // callee answers). For a group call the timer is left armed; when
        // it fires at its original deadline `buildRingingTimeoutHandler`'s
        // now-active branch runs the notify-only path (no call-state
        // mutation) — a no-op once everyone has actually joined.
        if (callSession.conversation?.type !== 'group') {
          deps.callService.clearRingingTimeout(data.callId);
        }
        // §4.6 — negotiation between the answerer (userId) and the offerer
        // (targetUserId) is complete, so any buffered offer left over on
        // EITHER of their own two slots is now stale. Vague 139 — this used
        // to call whole-call `clearBufferedOffer(data.callId)`, the exact
        // same over-clear bug fixed for call:leave/call:force-leave/
        // call:end/call:join (Vague 137/138): the buffer is keyed strictly
        // per RECIPIENT (`bufferOffer`'s doc comment), so a THIRD, unrelated
        // participant's own still-pending buffered offer on the SAME call
        // (e.g. their socket hasn't (re)joined the room yet) has nothing to
        // do with THIS pair's negotiation finishing and must survive it —
        // a call-wide sweep here silently starves that third participant's
        // mesh connection, `bufferedOfferFor` finding nothing left to
        // replay on their own eventual `call:join`.
        deps.clearBufferedOfferFor(
          data.callId,
          userId,
          senderParticipant.participantId,
          targetUserId,
          targetParticipant.participantId
        );
        // #18242 B1 — le décroché se porte par ligne : celui qui répond, et l'offrant dont l'offre est connue.
        await markCallParticipantsAnswered(deps.prisma, answering);
        // #11468 — l'appareil qui répond devient la seule socket de son utilisateur dans la room.
        await evictStaleSameUserSockets({ io, callId: data.callId, userId, socketId: socket.id, getUserId, takeOver: alreadyAnswered ? deps.callHolders.takeOver : undefined });
        await deps.callService.updateCallStatus(data.callId, CallStatus.active).catch((err) => logger.warn('call:status update failed (active on answer)', { callId: data.callId, err }));

        // Audit Vague 27 / 104 — le « callee answered » réel est ICI, sur la
        // réponse SDP (le FSM n'écrit jamais `connecting` à call:join) : push
        // silencieuse et `call:already-answered` partagent la même porte, à la
        // première réponse de CE compte, jamais à l'initiateur ni à une
        // renégociation.
        if (shouldMirrorAnsweredElsewhere({
          signalType: data.signal.type, answererUserId: userId,
          initiatorId: callSession.initiatorId, alreadyAnswered
        })) {
          mirrorAnsweredElsewhere({ socket, pushService: deps.pushService(), callId: data.callId, userId });
        }
      }

      ack?.({ success: true });

      logger.info('Signal forwarded (targeted)', {
        callId: data.callId,
        from: data.signal.from,
        to: targetUserId,
        type: data.signal.type,
        targetSockets: targetSocketIds.length
      });
    } catch (error) {
      logger.error('❌ Socket: Error forwarding signal', error);

      refuse('SIGNAL_FAILED', 'Failed to forward WebRTC signal');
    }
  });
}
