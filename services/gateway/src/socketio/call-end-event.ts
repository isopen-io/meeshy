/**
 * RACCROCHER OU REFUSER UN APPEL (appels-12, #26465).
 *
 * L'autorisation précède toute diffusion ; la salle est prévenue avant l'écriture, l'audience entière après elle.
 */
import { CallEndReason } from '@meeshy/shared/prisma/client';
import { ROOMS } from '@meeshy/shared/types/socketio-events';
import { CALL_ERROR_CODES, CALL_EVENTS, CALL_TERMINAL_STATUSES } from '@meeshy/shared/types/video-call';
import { isValidationFailure, validateSocketEvent } from '../middleware/validation';
import { CallAlreadyEndedError } from '../services/CallService';
import { leaveIsRefusal } from '../services/calls/groupDeclines';
import { notifyMissedCallAfterEndDetached } from '../services/calls/missedCallAfterEnd';
import { logger } from '../utils/logger';
import { SOCKET_RATE_LIMITS, checkSocketRateLimit } from '../utils/socket-rate-limiter';
import { socketEndCallSchema } from '../validation/call-schemas';
import { dismissLosingDevice } from './call-device-holders';
import { announceHangUpToRoom } from './call-end-fast-path';
import { silenceDecliningAccountDevices } from './call-group-decline';
import { emptyCallRoom } from './call-room-sockets';
import { parseCallHandlerError } from './utils/call-error-parsing';
import type { CallEndedEvent, CallError } from '@meeshy/shared/types/video-call';
import type { CallEventDeps, CallSocketContext } from './call-event-deps';
import type { MeeshySocket as Socket } from './typed-socket';

export type CallEndEventDeps = Pick<CallEventDeps,
  | 'broadcastCallEnded'
  | 'callHolders'
  | 'callInvitations'
  | 'callService'
  | 'clearBufferedOffer'
  | 'clearBufferedOfferFor'
  | 'handleMissedCall'
  | 'invalidateSignalSession'
  | 'postCallSummary'
  | 'pushService'
  | 'rateLimiter'
  | 'recoverDeparture'
  | 'resolveActiveCallParticipantDetailed'
  | 'resolvePreJoinDeclineParticipantId'
>;

export function registerCallEndEvent(deps: CallEndEventDeps, socket: Socket, { io, getUserId, getUserInfo, denyAnonymous }: CallSocketContext): void {
  /**
   * call:end - End a call (ANY active participant can end in P2P)
   * CVE-004: Anonymous users still blocked
   */
  socket.on(CALL_EVENTS.END, async (data: { callId: string; reason?: string }, ack?: (response: { success: boolean }) => void) => {
    try {
      const userId = getUserId(socket.id);
      if (!userId) {
        socket.emit(CALL_EVENTS.ERROR, {
          code: 'NOT_AUTHENTICATED',
          message: 'User not authenticated',
          callId: data?.callId
        } as CallError);
        ack?.({ success: false });
        return;
      }

      // Anonymous users cannot end calls — they cannot initiate or join them
      // either (denyAnonymous is checked at initiate/join). This gate prevents
      // a future bug where an anonymous user that somehow holds a callId
      // could end someone else's call by guessing or replaying an event.
      if (denyAnonymous()) { ack?.({ success: false }); return; }

      // Rate limiting
      const rateLimitPassed = await checkSocketRateLimit(
        socket, userId, SOCKET_RATE_LIMITS.CALL_LEAVE, deps.rateLimiter, CALL_EVENTS.ERROR
      );
      if (!rateLimitPassed) { ack?.({ success: false }); return; }

      // Validate
      const validation = validateSocketEvent(socketEndCallSchema, data);
      if (isValidationFailure(validation)) {
        const { error: validationError } = validation;
        socket.emit(CALL_EVENTS.ERROR, {
          code: CALL_ERROR_CODES.VALIDATION_ERROR,
          message: validationError,
          callId: data?.callId
        } as CallError);
        ack?.({ success: false });
        return;
      }

      // #26202 — AVANT toute diffusion : l'appareil perdant ne termine rien.
      // Un REFUS prouve que cette socket n'a pas décroché, quel que soit son
      // âge : le refus d'un appareil réveillé par la push VoIP, rejoué sur une
      // socket ouverte après le décroché, se juge comme une sonnerie (#24453).
      const declining = data.reason === CallEndReason.rejected;
      if (await deps.callHolders.refusesHangup({ io, callId: data.callId, userId, socketId: socket.id, onRing: declining })) {
        dismissLosingDevice(socket, data.callId, { takenOver: deps.callHolders.wasTakenFrom({ callId: data.callId, userId, socketId: socket.id }) });
        ack?.({ success: true });
        return;
      }

      const userInfo = getUserInfo?.(socket.id);
      const isAnonymous = userInfo?.isAnonymous || false;

      // Security fix 2026-07-10 (gateway): the fast-path broadcast below
      // MUST run after this authorization check, not before. It used to
      // trust call-room membership alone, reasoning "joining the room
      // already required a verified call:join" — true at join time, but
      // nothing evicts a socket from the call room if the underlying
      // authorization is later revoked (e.g. removed from the conversation
      // mid-call). A since-unauthorized caller whose socket lingers in the
      // room could otherwise fire a false call:ended at the real
      // participant before this rejection ever ran, desyncing client state
      // (call torn down client-side) from server state (session still
      // `active`) until the 120s zombie-GC tier self-heals it.
      //
      // Security fix 2026-07-10b (gateway): the check itself must be
      // `resolveActiveCallParticipantId`, not `resolveParticipantIdFromCall`
      // — the latter only verifies conversation membership, not that the
      // caller is an active (`!leftAt`) participant of THIS call. A caller
      // who already left this specific call (e.g. a stale/duplicate socket
      // left behind in the call room by a reconnect race) is still a
      // conversation member, so the weaker check kept authorizing exactly
      // the fast-path broadcast this comment describes guarding against.
      const endParticipantDetail = await deps.resolveActiveCallParticipantDetailed(userId, data.callId);
      let endParticipantId = endParticipantDetail?.participantId ?? null;
      // Decline-before-join fix (2026-08-14): a callee who declines while
      // still ringing has no CallParticipant row yet (`call:join` is the
      // only path that creates one for a callee) — the check above
      // correctly returns null for them. Fall back to the dedicated
      // pre-join decline check before rejecting outright — scoped to an
      // explicit reason='rejected' so every other `call:end` reason keeps
      // exactly its pre-existing (stricter) authorization surface.
      const preJoinDecline = (!endParticipantId && data.reason === 'rejected')
        ? await deps.resolvePreJoinDeclineParticipantId(userId, data.callId)
        : null;
      if (preJoinDecline) {
        endParticipantId = preJoinDecline;
      }
      // Group hang-up (calling-stack audit 2026-08-16) — an ACTIVE
      // participant (already in the call room) hanging up on a GROUP call
      // that still has other active participants must only remove
      // THEMSELVES, mirroring CallService.endCall()'s own group/direct
      // split (see its doc comment). Computed from the same read
      // `resolveActiveCallParticipantDetailed` already made above — no
      // extra query — so both the optimistic fast-path broadcast below
      // AND the post-`endCall()` branch agree on the same call-shape
      // snapshot.
      const willContinueAsGroupLeave = !preJoinDecline
        && !!endParticipantDetail
        && !endParticipantDetail.isDirectCall
        && endParticipantDetail.hasOtherActiveParticipants;
      // #8470 — une personne INVITÉE qui refuse n'a pas de participation : son refus se dit à l'appel, qui continue.
      if (!endParticipantId && data.reason === 'rejected' && await deps.callInvitations.decline(io, { callId: data.callId, userId })) {
        ack?.({ success: true });
        return;
      }
      if (!endParticipantId) {
        // Failing here means `userId` has no active CallParticipant row
        // for THIS call — either no conversation membership at all, or a
        // conversation member who already left this call. Neither is a
        // transient/data race a real active participant could hit.
        // Previously this branch force-ended the call regardless
        // (`forceEndOrphanedCallAfterOptimisticBroadcast` has no
        // authorization check of its own), which let ANY caller —
        // including a total stranger who merely guessed/observed a callId —
        // terminate a call they had no relationship to. Just reject; do not
        // force-end a call on an unauthorized caller's behalf.
        socket.emit(CALL_EVENTS.ERROR, {
          code: CALL_ERROR_CODES.NOT_A_PARTICIPANT,
          message: 'You are not a participant in this conversation',
          callId: data?.callId
        } as CallError);
        ack?.({ success: false });
        return;
      }

      // [Perf raccroché 2026-07-04] Fast-path : le pair doit couper
      // INSTANTANÉMENT quand l'autre raccroche — or le chemin terminal
      // ci-dessous enchaîne plusieurs allers-retours MongoDB (endCall →
      // resolveCallEndedRooms) avant le premier broadcast. L'autorisation
      // est maintenant vérifiée (ci-dessus) avant ce broadcast en mémoire
      // pure. Le broadcast autoritatif (durée réelle, raison normalisée,
      // audience élargie conversation + user rooms) suit — les clients
      // dédupliquent sur leur état terminal.
      const announceToRoom = (leaving: typeof endParticipantDetail) =>
        announceHangUpToRoom({ socket, callId: data.callId, userId, leaving, endReason: () => deps.callService.resolveEndReason(data.reason) });
      announceToRoom(willContinueAsGroupLeave ? endParticipantDetail : null);

      const callSession = await deps.callService.endCall(
        data.callId, userId, endParticipantId, isAnonymous, data.reason,
        { preJoinDecline: Boolean(preJoinDecline), session: endParticipantDetail?.session }
      );

      // Group pre-join decline (2026-08-15): CallService.endCall() no-ops
      // (session returned UNCHANGED, still non-terminal) when a
      // preJoinDecline lands on a group call — see its doc comment. Detect
      // that here and stop: no call:ended broadcast, no summary post, no
      // missed-call notification, no signal/buffer teardown — none of
      // which are correct for a decline that left the session running for
      // the other invitees. Clean ack; the decliner's other devices go quiet (#25563).
      if (preJoinDecline && !(CALL_TERMINAL_STATUSES as readonly string[]).includes(callSession.status)) {
        if (!(await deps.callInvitations.decline(io, { callId: data.callId, userId }))) await silenceDecliningAccountDevices({ io, pushService: () => deps.pushService() }, { callId: data.callId, userId });
        ack?.({ success: true });
        logger.info('Pre-join decline acknowledged — group call continues for other invitees', {
          callId: data.callId, declinedBy: userId
        });
        return;
      }

      // Group hang-up (calling-stack audit 2026-08-16) — mirrors the preJoinDecline branch
      // above. `endCall()` delegated to `leaveCall()` (see its doc comment) because other participants
      // were still active when we snapshotted the call; re-check the
      // AUTHORITATIVE post-transaction status, never the pre-call
      // `willContinueAsGroupLeave` flag: every other participant may have left
      // (normal call:ended path below), or one may have JOINED (#26465).
      // Cleanup here mirrors call:leave's own non-terminal branch exactly
      // (this participant's socket only — not the whole room; no
      // call:ended broadcast, no summary, no missed-call notification): the
      // PARTICIPANT_LEFT covers the room; a ring-joined REFUSAL also quiets the leaver's devices (#25563).
      if (!(CALL_TERMINAL_STATUSES as readonly string[]).includes(callSession.status)) {
        deps.invalidateSignalSession(data.callId);
        if (!willContinueAsGroupLeave && endParticipantDetail) announceToRoom(endParticipantDetail);
        // Group-calls gap analysis S3 regression fix: `ringingTimeouts` is
        // keyed by callId, not by participant (CallService.ts) — it is the
        // ONLY thing standing between "an invitee never answered" and a
        // missed-call notification for them. This branch is reached only
        // when the call is KNOWN to continue, so the call-wide timer is NOT
        // this hanger-up's to clear — `call:signal`'s answer handler
        // deliberately leaves it armed for exactly this reason. Do NOT
        // call `deps.callService.clearRingingTimeout(data.callId)` here.
        // Leaver-scoped (calling-stack audit 2026-08-16) — mirrors
        // `call:leave`'s own fix (see `clearBufferedOfferFor`'s doc
        // comment): the call continues for the other participants, whose
        // own buffered offers (e.g. a slow joiner not yet in the room)
        // must survive this one participant hanging up on themselves.
        deps.clearBufferedOfferFor(data.callId, userId, endParticipantId);
        await socket.leave(ROOMS.call(data.callId));
        if (leaveIsRefusal(data.reason, endParticipantDetail)) await silenceDecliningAccountDevices({ io, pushService: () => deps.pushService() }, { callId: data.callId, userId });
        ack?.({ success: true });
        logger.info('✅ Socket: call:end treated as a leave — group call continues for other participants', {
          callId: data.callId, userId
        });
        return;
      }

      deps.invalidateSignalSession(data.callId);

      // Phase 1 fix P2 — explicit end clears any pending ringing timeout
      deps.callService.clearRingingTimeout(data.callId);
      // §4.6 — drop any buffered offer for this terminated call.
      deps.clearBufferedOffer(data.callId);

      const endReason = (callSession.endReason || 'completed') as CallEndReason;

      const endedEvent: CallEndedEvent = {
        callId: callSession.id,
        duration: callSession.duration || 0,
        endedBy: userId,
        reason: endReason
      };

      // Broadcast to call room + conversation room + member user rooms
      // (deduplicated single emit — see broadcastCallEnded).
      await deps.broadcastCallEnded(io, data.callId, callSession.conversationId, endedEvent);

      // P3 — post the call-summary system message ("Appel … · MM:SS",
      // "Appel refusé", …). Primary hangup/reject path; idempotent.
      // Fire-and-forget (mirrors handleMissedCall below): postCallSummary
      // retries up to 3× with 1s/2s backoff on a transient DB failure —
      // awaiting it here delayed this ack past the client's 3s
      // emitCallEndWithAck timeout, which read as a failed hangup and
      // triggered a redundant fire-and-forget call:end + reconnect
      // reconciliation for a call that had, in fact, already ended cleanly.
      /* istanbul ignore next -- postCallSummary has its own internal catch and never rejects */
      deps.postCallSummary(callSession.id).catch((err) => {
        logger.error('❌ postCallSummary failed after call:end', { callId: data.callId, err });
      });

      // Audit C3/C4 (2026-07-02 prod audit) — endCall() now mirrors leaveCall()
      // and resolves a pre-answer end to `missed`. Mirror the call:leave handler:
      // trigger the same missed-call notification path (push + in-app banner) so
      // the OTHER party is notified, regardless of whether the call was ended via
      // call:leave or call:end.
      notifyMissedCallAfterEndDetached(
        { notify: (id) => deps.handleMissedCall(id), label: 'end' },
        { callId: callSession.id, status: callSession.status },
      );

      // Cleanup: remove all sockets from call room
      emptyCallRoom(io, data.callId);

      ack?.({ success: true });

      logger.info('Call ended by user', {
        callId: data.callId,
        endedBy: userId,
        duration: callSession.duration,
        reason: endReason
      });
    } catch (error) {
      // Issue #3581 — `endCall()` throws `CallAlreadyEndedError` when the
      // call was ALREADY in a terminal state (a retried/duplicate
      // `call:end`, or a race against another path that just resolved the
      // same call — e.g. the ringing-timeout's `markCallAsMissed`). This is
      // not a failure: the caller's intent (call ended) already holds, so
      // ack success and stop here — no `call:ended` re-broadcast, no
      // re-posted call-summary, no re-fired missed-call notification (all
      // already ran on whichever path ended the call first), and no
      // `forceEndOrphanedCallAfterOptimisticBroadcast`, which exists for
      // genuine failures, not for a call that is already correctly closed.
      if (error instanceof CallAlreadyEndedError) {
        logger.info('ℹ️ Socket: call:end no-op — call already ended', {
          callId: data.callId, endReason: error.endReason
        });
        ack?.({ success: true });
        return;
      }

      logger.error('Error ending call', error);
      const { code: errorCode, message } = parseCallHandlerError(error, 'Failed to end call');

      // The fast-path broadcast may already have told the room the call
      // ended before this failure (e.g. endCall() itself threw). Force the
      // session to a terminal state so it matches what clients were told —
      // a no-op if endCall() actually succeeded before a later step failed
      // (broadcastCallEnded/postCallSummary), since the session is already
      // terminal by then.
      //
      // Security fix 2026-07-10: skip this force-end when `endCall()`
      // itself rejected the caller's authorization (NOT_A_PARTICIPANT /
      // PERMISSION_DENIED) — that means the caller was never a genuine
      // participant of THIS call, and force-ending on their behalf let any
      // conversation member (or, via the branch above, any caller at all)
      // terminate a call they weren't part of. Only auto-recover for other
      // failure classes (e.g. a transient DB error after endCall() had
      // already validated the caller as an active participant).
      if (errorCode !== CALL_ERROR_CODES.NOT_A_PARTICIPANT && errorCode !== CALL_ERROR_CODES.PERMISSION_DENIED) {
        // `userId` was declared inside the try block above and is out of
        // scope here — re-resolve it the same way the try block did.
        await deps.recoverDeparture(io, socket, { callId: data?.callId, userId: getUserId(socket.id), error, reason: data?.reason, declines: true });
      }
      ack?.({ success: false });
      socket.emit(CALL_EVENTS.ERROR, { code: errorCode, message, callId: data?.callId } as CallError);
    }
  });
}
