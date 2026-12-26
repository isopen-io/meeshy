/**
 * QUITTER UN APPEL, OU TOUS CEUX D'UNE CONVERSATION (appels-12, #26465).
 *
 * `call:leave` et `call:force-leave` partagent le même budget et la même fin : annoncer, résumer, prévenir de
 * l'appel manqué, vider la salle.
 */
import { CallEndReason } from '@meeshy/shared/prisma/client';
import { CLIENT_EVENTS, ROOMS } from '@meeshy/shared/types/socketio-events';
import { CALL_ERROR_CODES, CALL_EVENTS } from '@meeshy/shared/types/video-call';
import { PARTICIPATION_VIVANTE } from '@meeshy/shared/utils/participation-vivante';
import { isValidationFailure, validateSocketEvent } from '../middleware/validation';
import { CallAlreadyEndedError } from '../services/CallService';
import { notifyMissedCallAfterEndDetached } from '../services/calls/missedCallAfterEnd';
import { logger } from '../utils/logger';
import { emitSocketRateLimitRefusal } from '../utils/socket-rate-limiter';
import { socketForceLeaveSchema, socketLeaveCallSchema } from '../validation/call-schemas';
import { dismissLosingDevice } from './call-device-holders';
import { forceLeaveSparesLiveCall } from './call-force-leave-scope';
import { emptyCallRoom } from './call-room-sockets';
import { callErrorMessageOf, parseCallHandlerError } from './utils/call-error-parsing';
import { spendCallLeaveBudget } from './utils/call-leave-budget';
import type { CallEndedEvent, CallError, CallParticipantLeftEvent } from '@meeshy/shared/types/video-call';
import type { CallEventDeps, CallSocketContext } from './call-event-deps';
import type { MeeshySocket as Socket } from './typed-socket';

export type CallLeaveEventsDeps = Pick<CallEventDeps,
  | 'absorbAlreadyEndedLeave'
  | 'broadcastCallEnded'
  | 'callHolders'
  | 'callService'
  | 'clearBufferedOfferFor'
  | 'handleMissedCall'
  | 'invalidateSignalSession'
  | 'postCallSummary'
  | 'prisma'
  | 'rateLimiter'
  | 'recoverDeparture'
>;

export function registerCallLeaveEvents(deps: CallLeaveEventsDeps, socket: Socket, { io, getUserId, rememberAuth }: CallSocketContext): void {
  /**
   * call:leave - Client leaves a call
   * CVE-002: Added rate limiting (20 req/min)
   * CVE-006: Added input validation
   */
  socket.on(CALL_EVENTS.LEAVE, async (data: { callId: string }) => {
    try {
      const userId = getUserId(socket.id);
      if (!userId) {
        socket.emit(CALL_EVENTS.ERROR, {
          code: 'NOT_AUTHENTICATED',
          message: 'User not authenticated',
          callId: data?.callId
        } as CallError);
        return;
      }

      /* CVE-002: Rate limiting check — DÉPENSÉ DE FAÇON RENDABLE (#23404) :
         la branche « participant déjà parti » plus bas se tait SANS ERREUR,
         sans rien écrire ni diffuser, et son jeton restait consommé sur le
         seau de 20 que ce verbe PARTAGE avec `call:end`. */
      const leaveBudget = await spendCallLeaveBudget({ limiter: deps.rateLimiter, actorKey: userId });
      if (!leaveBudget.allowed) {
        emitSocketRateLimitRefusal(socket, leaveBudget.resetInMs, CALL_EVENTS.ERROR);
        return;
      }

      // CVE-006: Validate input data
      const validation = validateSocketEvent(socketLeaveCallSchema, data);
      if (isValidationFailure(validation)) {
        const { error: validationError, details: validationDetails } = validation;
        socket.emit(CALL_EVENTS.ERROR, {
          code: CALL_ERROR_CODES.VALIDATION_ERROR,
          message: validationError,
          details: validationDetails ? { issues: validationDetails } : undefined,
          callId: data?.callId
        } as CallError);
        return;
      }

      logger.info('📞 Socket: call:leave', {
        socketId: socket.id,
        userId,
        callId: data.callId
      });

      // #26202 — l'appareil perdant ne quitte pas au nom du compte.
      if (await deps.callHolders.refusesHangup({ io, callId: data.callId, userId, socketId: socket.id })) {
        dismissLosingDevice(socket, data.callId, { takenOver: deps.callHolders.wasTakenFrom({ callId: data.callId, userId, socketId: socket.id }) });
        await leaveBudget.rendre();
        return;
      }

      // Find participant before leaving
      const callBefore = await deps.callService.getCallSession(data.callId);
      const participant = callBefore.participants.find(
        p => ((p.participant?.userId || p.participantId) === userId) && !p.leftAt
      );

      if (!participant) {
        logger.warn('⚠️ Socket: User not in call', { userId, callId: data.callId });
        /* Rien n'a été quitté : le jeton se rend (#23404). Un geste REFUSÉ ou
           une lecture qui a LEVÉ ne passent pas ici — ils ne se rendent pas. */
        await leaveBudget.rendre();
        return;
      }

      // Resolve participantId from userId + callId
      const leaveParticipantId = participant.participantId;

      // Leave call via service
      const callSession = await deps.callService.leaveCall({
        callId: data.callId,
        userId,
        participantId: leaveParticipantId || userId
      });
      deps.invalidateSignalSession(data.callId);

      // §4.6 — drop only THIS leaver's own buffered slot (calling-stack
      // audit 2026-08-16 — see clearBufferedOfferFor's doc comment). A
      // group call keeps running for whoever remains; a sibling pair's
      // still-pending buffered offer (e.g. a slow joiner not yet in the
      // room) must survive this one participant's leave. The rare case
      // where this leave actually ends the call for everyone self-heals
      // via the periodic TTL sweep (60s) — see the constructor's own
      // comment on that sweep.
      deps.clearBufferedOfferFor(data.callId, userId, leaveParticipantId);

      // Prepare event data BEFORE leaving room
      const leftEvent: CallParticipantLeftEvent = {
        callId: callSession.id,
        participantId: participant.id,
        userId: participant.participant?.userId || participant.participantId,
        mode: callSession.mode
      };

      logger.info('📤 Broadcasting call:participant-left event', {
        callId: data.callId,
        participantId: participant.id,
        userId: participant.participant?.userId || participant.participantId,
        remainingParticipants: callSession.participants.filter(p => !p.leftAt).length,
        roomName: ROOMS.call(data.callId),
        leavingSocketId: socket.id
      });

      // IMPORTANT: Broadcast BEFORE leaving room to ensure message delivery
      io.to(ROOMS.call(data.callId)).emit(
        CALL_EVENTS.PARTICIPANT_LEFT,
        leftEvent
      );

      // Leave call room AFTER broadcasting
      await socket.leave(ROOMS.call(data.callId));

      // Audit P1-29 — leaveCall service now maps pre-answer last-leave to
      // `missed` (with endReason=missed). Handle both terminal statuses:
      // emit `call:ended` always, plus `call:missed` + create missed-call
      // notifications when the leave actually means "the call never
      // connected".
      const finalStatus = callSession.status as string;
      if (finalStatus === 'ended' || finalStatus === 'missed') {
        // Phase 1 fix P2 — caller cancel or callee reject ends ringing.
        // Scoped to the terminal branch (calling-stack audit 2026-08-16
        // follow-up): `ringingTimeouts` is call-wide, keyed by callId, not
        // by participant — clearing it unconditionally on every leave,
        // including a group-call leave that leaves the call `active` for
        // remaining invitees, silently dropped the missed-call
        // notification for whoever never answered, with no recovery path.
        deps.callService.clearRingingTimeout(data.callId);

        const endedEvent: CallEndedEvent = {
          callId: callSession.id,
          duration: callSession.duration || 0,
          endedBy: userId,
          reason: (callSession.endReason || 'completed') as CallEndReason
        };

        await deps.broadcastCallEnded(io, data.callId, callSession.conversationId, endedEvent);

        // P3 — post the call-summary system message ("Appel … · MM:SS" /
        // "… manqué" / "Appel refusé"). Idempotent across terminal paths.
        await deps.postCallSummary(callSession.id);

        // Reuse the same missed-call notification path as the ringing
        // timeout so the UX is identical (push notification + in-app banner)
        // regardless of whether the call was cancelled by the initiator or
        // timed out server-side.
        notifyMissedCallAfterEndDetached(
          { notify: (id) => deps.handleMissedCall(id), label: 'leave' },
          { callId: callSession.id, status: finalStatus },
        );

        // Room-membership leak fix — mirrors call:end (line ~2789): the
        // leave above only evicted the LEAVING user's own socket. Every
        // OTHER socket still in the room (e.g. the other 1:1 participant
        // who declined/left via this same handler) never left it, so it
        // stayed a member of a now-permanently-dead room until its own
        // disconnect — a per-session Socket.IO room membership leak.
        emptyCallRoom(io, data.callId);

        logger.info('Call closed - last participant left', {
          callId: data.callId,
          duration: callSession.duration,
          status: finalStatus,
          endReason: callSession.endReason
        });
      } else {
        logger.info('✅ Socket: User left call', {
          callId: data.callId,
          userId
        });
      }
    } catch (error) {
      // Vague 182 — absorb the idempotent no-op (see
      // absorbAlreadyEndedLeave's doc comment) BEFORE the generic
      // force-end fallback below, which would otherwise force-end an
      // already-ended call a second time and surface a spurious error to
      // a user who, in fact, successfully hung up.
      if (error instanceof CallAlreadyEndedError) {
        await deps.absorbAlreadyEndedLeave(io, data.callId, error);
        return;
      }

      logger.error('❌ Socket: Error leaving call', error);

      // Sibling-drift fix (Vague 27, mirrors call:end's catch) — if
      // leaveCall() itself threw, the CallSession may be left stuck
      // non-terminal (ACTIVE), blocking every future call:initiate in this
      // conversation until CallCleanupService's GC tier reaps it (~120s).
      // Do what the leave would have done, and only that (#26465): the
      // other members of a group keep their call. `userId` is out of scope
      // here — re-resolve it the same way call:end's catch does.
      await deps.recoverDeparture(io, socket, { callId: data?.callId, userId: getUserId(socket.id), error });

      const { code: errorCode, message } = parseCallHandlerError(error, 'Failed to leave call');

      socket.emit(CALL_EVENTS.ERROR, {
        code: errorCode,
        message,
        callId: data?.callId
      } as CallError);
    }
  });

  /**
   * call:force-leave - Force cleanup of any active calls in a conversation
   * This is used when "call already active" error occurs to cleanup stale calls
   */
  socket.on(CLIENT_EVENTS.CALL_FORCE_LEAVE, async (data: { conversationId: string }) => {
    try {
      const userId = getUserId(socket.id);
      if (!userId) {
        socket.emit(CALL_EVENTS.ERROR, {
          code: 'NOT_AUTHENTICATED',
          message: 'User not authenticated'
        } as CallError);
        return;
      }
      rememberAuth(userId);

      /* Audit P1-22 — Rate limit (reuse CALL_LEAVE budget — same intent),
         DÉPENSÉ DE FAÇON RENDABLE (#23404). Ce verbe est le pré-vol de
         nettoyage de zombie qu'iOS émet avant CHAQUE appel sortant : **son
         no-op est le cas NOMINAL**, il n'a aucun ack, et son jeton restait
         consommé sur le seau de 20 qui sert aussi à TERMINER l'appel. Le seau
         reste PARTAGÉ — « même intention » est juste des gestes qui FONT
         quelque chose ; le rendu ne dispense que celui qui n'a rien fait. */
      const forceLeaveBudget = await spendCallLeaveBudget({ limiter: deps.rateLimiter, actorKey: userId });
      if (!forceLeaveBudget.allowed) {
        emitSocketRateLimitRefusal(socket, forceLeaveBudget.resetInMs, CALL_EVENTS.ERROR);
        return;
      }

      // Audit P1-22 — Validate conversationId is a valid ObjectId before
      // running an unbounded `findMany` against the conversation_id index.
      const validation = validateSocketEvent(socketForceLeaveSchema, data);
      if (isValidationFailure(validation)) {
        const { error: validationError, details: validationDetails } = validation;
        socket.emit(CALL_EVENTS.ERROR, {
          code: CALL_ERROR_CODES.VALIDATION_ERROR,
          message: validationError,
          details: validationDetails ? { issues: validationDetails } : undefined
        } as CallError);
        return;
      }

      // Audit P1-22 — Membership check: a user must belong to the
      // conversation before they can list / terminate its active calls.
      // Without this gate any authenticated user could iterate over guessed
      // conversation IDs and force-end every active call on the platform.
      // #20310 — la participation doit être VIVANTE, pas seulement active.
      // Une ligne active-et-bannie laissait un membre EXCLU énumérer et
      // TERMINER tout appel en cours de la conversation. `userId` nommant
      // une colonne (pas un `OR`), le spread de la loi est ici sans piège.
      const membership = await deps.prisma.participant.findFirst({
        where: {
          conversationId: data.conversationId,
          userId,
          ...PARTICIPATION_VIVANTE
        },
        select: { id: true }
      });
      if (!membership) {
        socket.emit(CALL_EVENTS.ERROR, {
          code: CALL_ERROR_CODES.NOT_A_PARTICIPANT,
          message: 'You are not a participant in this conversation'
        } as CallError);
        return;
      }

      logger.info('📞 Socket: call:force-leave', {
        socketId: socket.id,
        userId,
        conversationId: data.conversationId
      });

      // Find any active calls in this conversation.
      //
      // CRITICAL FIX (2026-05-12) — Audit force-leave participantId mismatch :
      // le query ne chargeait que `participants: true` (=== CallParticipant
      // sans la relation `participant`). En conséquence le find() suivant
      // comparait `p.participantId` (= Participant.id ObjectId) avec
      // `userId` (= User.id ObjectId distinct) → la comparaison était
      // TOUJOURS FALSE et le handler force-leave silently no-op-ait.
      // Symptôme : zombie call jamais nettoyé, `CALL_ALREADY_ACTIVE`
      // bloquant tous les call:initiate suivants dans la conversation.
      // On charge maintenant la relation imbriquée pour pouvoir comparer
      // sur le vrai userId.
      // Aussi élargi le filtre statuses pour couvrir `connecting` et
      // `reconnecting` (cohérent avec ACTIVE_STATUSES dans CallService).
      const activeCalls = await deps.prisma.callSession.findMany({
        where: {
          conversationId: data.conversationId,
          status: { in: ['initiated', 'ringing', 'connecting', 'active', 'reconnecting'] }
        },
        include: {
          participants: {
            include: { participant: true }
          }
        }
      });

      /* A-t-on quitté QUOI QUE CE SOIT ? Discriminant du rendu (#23404), et
         volontairement CONSERVATEUR : il est vrai dès qu'une participation a
         été trouvée et traitée, même si `leaveCall` a ensuite levé — une
         tentative d'écriture n'est pas un no-op. Faux seulement quand la
         boucle n'a rien eu à faire, ce qui est le cas nominal du pré-vol. */
      let aQuitteQuelqueChose = false;

      // Force leave each active call where user is a participant
      for (const call of activeCalls) {
        const participant = call.participants.find(
          (p) => p.participant?.userId === userId && !p.leftAt
        );

        if (participant && !forceLeaveSparesLiveCall(call, userId)) {
          aQuitteQuelqueChose = true;
          logger.info('🔄 Force leaving call', {
            callId: call.id,
            userId,
            participantId: participant.id
          });

          try {
            // Resolve participantId for cleanup
            const cleanupParticipantId = participant.participantId;

            // Leave the call
            const callSession = await deps.callService.leaveCall({
              callId: call.id,
              userId,
              participantId: cleanupParticipantId || userId
            });
            deps.invalidateSignalSession(call.id);

            // Sibling-drift fix — mirrors the `call:leave` handler above:
            // this is an explicit leave just like `call:leave`, so it must
            // clear the same per-call in-memory state. Without this, a
            // still-armed buffered offer for this callId lingers in memory
            // until its own unrelated sweep/timeout, instead of being
            // released the moment the leave is known.
            // Leaver-scoped (calling-stack audit 2026-08-16), same fix as
            // `call:leave` — see `clearBufferedOfferFor`'s doc comment.
            deps.clearBufferedOfferFor(call.id, userId, cleanupParticipantId);

            // Broadcast participant left event
            const leftEvent: CallParticipantLeftEvent = {
              callId: callSession.id,
              participantId: participant.id,
              userId: participant.participant?.userId || /* istanbul ignore next */ participant.participantId,
              mode: callSession.mode
            };

            io.to(ROOMS.call(call.id)).emit(
              CALL_EVENTS.PARTICIPANT_LEFT,
              leftEvent
            );

            // Leave the room
            await socket.leave(ROOMS.call(call.id));

            // Audit C7 (2026-07-02) — mirror the `call:leave` handler above:
            // a pre-answer force-leave (e.g. idempotent leave on CallKit
            // teardown) lands the session in `missed`, not `ended`. This
            // branch used to only fire on `ended`, so those calls got no
            // summary message and no missed-call notification — the callee
            // had no UX trace the call ever happened, even after answering.
            const forceLeaveStatus = callSession.status as string;
            if (forceLeaveStatus === 'ended' || forceLeaveStatus === 'missed') {
              // Scoped to the terminal branch (calling-stack audit
              // 2026-08-16 follow-up, same fix as `call:leave` above):
              // `ringingTimeouts` is call-wide, keyed by callId, not by
              // participant — clearing it unconditionally, including on a
              // group-call force-leave that leaves the call `active` for
              // remaining invitees, silently dropped their missed-call
              // notification with no recovery path.
              deps.callService.clearRingingTimeout(call.id);

              const endedEvent: CallEndedEvent = {
                callId: callSession.id,
                duration: callSession.duration || 0,
                endedBy: userId,
                reason: (callSession.endReason || 'completed') as CallEndReason
              };

              // CALL-RESILIENCE — shared fanout (call + conversation + every
              // active member's user room); see broadcastCallEnded.
              await deps.broadcastCallEnded(io, callSession.id, callSession.conversationId, endedEvent);

              // P3 — post the call-summary system message (idempotent).
              await deps.postCallSummary(callSession.id);

              notifyMissedCallAfterEndDetached(
                { notify: (id) => deps.handleMissedCall(id), label: 'force-leave' },
                { callId: callSession.id, status: forceLeaveStatus },
              );

              // Room-membership leak fix — mirrors the same fix in
              // call:leave above: this only evicted the FORCING user's own
              // socket, leaving every other participant's socket a member
              // of the now-dead room until its own disconnect.
              emptyCallRoom(io, call.id);
            }
          } catch (leaveError) {
            // Vague 182 — see absorbAlreadyEndedLeave's doc comment: skip
            // the generic force-end fallback below for the idempotent
            // no-op case, or a call another path already correctly ended
            // gets force-ended a second time and re-broadcast.
            if (leaveError instanceof CallAlreadyEndedError) {
              await deps.absorbAlreadyEndedLeave(io, call.id, leaveError);
              continue;
            }

            logger.error('❌ Error force leaving call', { callId: call.id, error: leaveError });

            // Sibling-drift fix (Vague 27, mirrors call:end/call:leave's
            // catch) — if leaveCall() itself threw, this specific call may
            // be left stuck non-terminal (ACTIVE), blocking every future
            // call:initiate in this conversation until CallCleanupService's
            // GC tier reaps it (~120s) — defeating the whole point of
            // call:force-leave, whose job is exactly to unstick this.
            await deps.recoverDeparture(io, socket, { callId: call.id, userId, error: leaveError });
          }
        }
      }

      logger.info('✅ Force cleanup completed', {
        conversationId: data.conversationId,
        userId,
        callsProcessed: activeCalls.length
      });

      /* Un nettoyage qui n'a rien nettoyé ne paie pas (#23404). Posé APRÈS la
         boucle et DANS le `try` : un `catch` plus bas émet `FORCE_LEAVE_ERROR`,
         et un geste qui ÉCHOUE ne se rend pas (#20795). */
      if (!aQuitteQuelqueChose) await forceLeaveBudget.rendre();
    } catch (error) {
      logger.error('❌ Socket: Error force leaving calls', error);
      socket.emit(CALL_EVENTS.ERROR, {
        code: 'FORCE_LEAVE_ERROR',
        message: callErrorMessageOf(error, 'Failed to force leave calls')
      } as CallError);
    }
  });
}
