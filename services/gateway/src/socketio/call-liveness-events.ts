/**
 * CE QUI DIT QU'UN PARTICIPANT EST TOUJOURS LÀ, ET COMMENT IL ENTEND (appels-12, #26465).
 *
 * Battement, mesure de qualité, coupure et reprise du média : quatre événements qui ne font ni naître ni terminer
 * un appel. Seul un participant actif de CET appel y est écouté.
 */
import { CallStatus } from '@meeshy/shared/prisma/client';
import { ROOMS } from '@meeshy/shared/types/socketio-events';
import { CALL_EVENTS } from '@meeshy/shared/types/video-call';
import { validateSocketEvent } from '../middleware/validation';
import { logger } from '../utils/logger';
import { SOCKET_RATE_LIMITS, checkSocketRateLimit } from '../utils/socket-rate-limiter';
import {
  socketHeartbeatSchema,
  socketQualityReportSchema,
  socketReconnectedSchema,
  socketReconnectingSchema,
} from '../validation/call-schemas';
import { resolveQualityReporter } from './call-participants';
import type {
  CallHeartbeatEvent,
  CallQualityReportEvent,
  CallReconnectedEvent,
  CallReconnectingEvent,
} from '@meeshy/shared/types/video-call';
import type { CallEventDeps, CallSocketContext } from './call-event-deps';
import type { MeeshySocket as Socket } from './typed-socket';

export type CallLivenessEventsDeps = Pick<CallEventDeps,
  | 'callHolders'
  | 'callService'
  | 'participantResolverDependencies'
  | 'peerReconnection'
  | 'qualityDegradedStreaks'
  | 'rateLimiter'
  | 'refreshLateCallSummary'
  | 'resolveActiveCallParticipantId'
>;

const QUALITY_ALERT_SUSTAINED_REPORTS = 2;
const QUALITY_STREAK_STALE_MS = 60_000;
const QUALITY_STREAK_MAP_MAX = 5_000;

export function registerCallLivenessEvents(deps: CallLivenessEventsDeps, socket: Socket, { getUserId, rememberAuth }: CallSocketContext): void {
  /**
   * call:heartbeat - Fire-and-forget heartbeat to prevent zombie calls
   */
  socket.on(CALL_EVENTS.HEARTBEAT, async (data: CallHeartbeatEvent) => {
    try {
      const userId = getUserId(socket.id);
      if (!userId) return;

      const rateLimitPassed = await checkSocketRateLimit(
        socket,
        userId,
        SOCKET_RATE_LIMITS.CALL_HEARTBEAT,
        deps.rateLimiter,
        CALL_EVENTS.ERROR
      );
      if (!rateLimitPassed) return;

      const validation = validateSocketEvent(socketHeartbeatSchema, data);
      if (!validation.success) return;

      // Authorization — only an ACTIVE PARTICIPANT OF THIS CALL may record a
      // heartbeat against it (not merely a member of its conversation).
      // `resolveParticipantIdFromCall` only checked conversation membership,
      // letting any other conversation member plant a phantom in-memory
      // heartbeat entry for a call they never joined (or already left) —
      // polluting `CallService.hasHeartbeatData`/`getStaleHeartbeats`, which
      // `CallCleanupService` relies on to reap zombie calls.
      const participantId = await deps.resolveActiveCallParticipantId(userId, data.callId);
      if (participantId) {
        deps.callService.recordHeartbeat(data.callId, participantId);
        await deps.callHolders.beat({ callId: data.callId, userId, socketId: socket.id });
      }
    } catch (error) {
      logger.error('Error recording heartbeat', { error });
    }
  });

  /**
   * call:quality-report - Fire-and-forget quality stats
   */
  socket.on(CALL_EVENTS.QUALITY_REPORT, async (data: CallQualityReportEvent) => {
    try {
      const userId = getUserId(socket.id);
      if (!userId) return;

      const rateLimitPassed = await checkSocketRateLimit(
        socket,
        userId,
        SOCKET_RATE_LIMITS.CALL_QUALITY_REPORT,
        deps.rateLimiter,
        CALL_EVENTS.ERROR
      );
      if (!rateLimitPassed) return;

      const validation = validateSocketEvent(socketQualityReportSchema, data);
      if (!validation.success) return;

      // Authorization — an ACTIVE participant of THIS call, or one who left it
      // within `QUALITY_REPORT_GRACE_MS` (#20459: last report after call:end),
      // never a mere member of its conversation. A departed reporter never alerts.
      const reporter = await resolveQualityReporter(deps.participantResolverDependencies(), userId, data.callId);
      if (!reporter) return;
      const { participantId, userId: reporterUserId, departed } = reporter;

      // Check quality thresholds and emit alerts if needed
      const { stats } = data;

      const summaryMayBeStale = await deps.callService.persistCallStats(data.callId, {
        bytesSent: stats.bytesSent, bytesReceived: stats.bytesReceived, level: stats.level
      });
      if (departed && summaryMayBeStale) await deps.refreshLateCallSummary(data.callId);

      const isDegraded = stats.rtt > 300 || stats.packetLoss > 5;
      const streakKey = `${data.callId}:${participantId}`;
      if (departed || !isDegraded) {
        deps.qualityDegradedStreaks.delete(streakKey);
      } else {
        const nowMs = Date.now();
        const prev = deps.qualityDegradedStreaks.get(streakKey);
        const consecutive = prev && nowMs - prev.lastAt <= QUALITY_STREAK_STALE_MS
          ? prev.streak
          : 0;
        const streak = consecutive + 1;
        deps.qualityDegradedStreaks.set(streakKey, { streak, lastAt: nowMs });

        // Leak guard: calls that end on a degraded report leave their entry
        // behind — sweep stale entries when the map grows unusually large.
        if (deps.qualityDegradedStreaks.size > QUALITY_STREAK_MAP_MAX) {
          for (const [key, entry] of deps.qualityDegradedStreaks) {
            if (nowMs - entry.lastAt > QUALITY_STREAK_STALE_MS) {
              deps.qualityDegradedStreaks.delete(key);
            }
          }
        }

        if (streak >= QUALITY_ALERT_SUSTAINED_REPORTS) {
          const metric = stats.rtt > 300 ? 'rtt' : 'packetLoss';
          const value = metric === 'rtt' ? stats.rtt : stats.packetLoss;
          const threshold = metric === 'rtt' ? 300 : 5;

          // `socket.to` (NOT `io.to`): the reporter must never receive the
          // "your contact has a bad connection" alert about ITS OWN link —
          // its local pill already covers that, and the double banner read
          // as contradictory. Re-emitted on every sustained report so the
          // remote's 15 s auto-clear keeps being refreshed while the link
          // stays bad.
          socket.to(ROOMS.call(data.callId)).emit(CALL_EVENTS.QUALITY_ALERT, {
            callId: data.callId,
            participantId,
            // Vague 132 — `participantId` alone (CallParticipant.participantId,
            // a Participant.id) never matches a registered peer's roster
            // entry, whose `.userId` is a real User.id. See
            // `resolveActiveCallParticipant`'s doc comment.
            userId: reporterUserId,
            metric,
            value,
            threshold
          });
        }
      }
    } catch (error) {
      logger.error('Error processing quality report', { error });
    }
  });

  /**
   * call:reconnecting - Client notifies server of ICE restart attempt
   */
  socket.on(CALL_EVENTS.RECONNECTING, async (data: CallReconnectingEvent) => {
    try {
      const userId = getUserId(socket.id);
      if (!userId) return;
      rememberAuth(userId);

      const rateLimitPassed = await checkSocketRateLimit(
        socket, userId, SOCKET_RATE_LIMITS.CALL_RECONNECTING, deps.rateLimiter, CALL_EVENTS.ERROR
      );
      if (!rateLimitPassed) return;

      const validation = validateSocketEvent(socketReconnectingSchema, data);
      if (!validation.success) return;

      // Audit P1-21 — Authorization: only an active participant of THIS
      // call can flip its status (not merely a member of its conversation).
      // Otherwise any authenticated user could toggle reconnecting/active
      // on arbitrary callIds.
      const membership = await deps.resolveActiveCallParticipantId(userId, data.callId);
      if (!membership) return;

      const settled = await deps.callService.updateCallStatus(data.callId, CallStatus.reconnecting).catch((err) => { logger.warn('call:status update failed (reconnecting)', { callId: data.callId, err }); return null; });

      // #24471 — relayé seulement si le serveur a ADMIS la transition : un appel
      // qui sonne encore ou déjà terminé ne se dit pas « en reconnexion ».
      if (settled?.status === CallStatus.reconnecting) deps.peerReconnection.clientReconnecting(socket, { callId: data.callId, participantId: membership, userId }, data.attempt, settled);

      logger.info('Call reconnecting', { callId: data.callId, participantId: data.participantId, attempt: data.attempt });
    } catch (error) {
      logger.error('Error handling reconnecting', { error });
    }
  });

  /**
   * call:reconnected - Client notifies server of successful reconnection
   */
  socket.on(CALL_EVENTS.RECONNECTED, async (data: CallReconnectedEvent) => {
    try {
      const userId = getUserId(socket.id);
      if (!userId) return;
      rememberAuth(userId);

      const rateLimitPassed = await checkSocketRateLimit(
        socket, userId, SOCKET_RATE_LIMITS.CALL_RECONNECTED, deps.rateLimiter, CALL_EVENTS.ERROR
      );
      if (!rateLimitPassed) return;

      const validation = validateSocketEvent(socketReconnectedSchema, data);
      if (!validation.success) return;

      // Audit P1-21 — Authorization: see RECONNECTING handler above.
      const membership = await deps.resolveActiveCallParticipantId(userId, data.callId);
      if (!membership) return;

      // FSM guard (2026-07-10) — symmetric with the RECONNECTING handler's
      // `!call.answeredAt` guard above: `reconnected` only makes sense once
      // a reconnect was actually recorded as in flight (or the call is
      // already active — a harmless idempotent re-send). Without this, a
      // stray/out-of-order/replayed call:reconnected on a still-ringing,
      // never-answered call would fabricate an `answeredAt` via
      // updateCallStatus(active), corrupting duration accounting and
      // bypassing ring-timeout semantics. `resolveActiveCallParticipantId`
      // only proves the caller is an active participant of THIS call — it
      // says nothing about whether a reconnect was ever actually underway.
      const callSession = await deps.callService.getCallSession(data.callId).catch(() => null);
      if (callSession?.status !== CallStatus.reconnecting && callSession?.status !== CallStatus.active) {
        logger.warn('⚠️ Ignoring reconnected transition — no reconnect was in flight', {
          callId: data.callId, currentStatus: callSession?.status
        });
        return;
      }

      const reopened = await deps.callService.updateCallStatus(data.callId, CallStatus.active).catch((err) => { logger.warn('call:status update failed (active on reconnect)', { callId: data.callId, err }); return null; });

      if (reopened?.status === CallStatus.active) deps.peerReconnection.clientReconnected(socket, { callId: data.callId, participantId: membership, userId }, reopened);

      logger.info('Call reconnected', { callId: data.callId, participantId: data.participantId });
    } catch (error) {
      logger.error('Error handling reconnected', { error });
    }
  });
}
