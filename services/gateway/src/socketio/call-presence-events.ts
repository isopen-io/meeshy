/**
 * L'APP PASSE DEVANT OU DERRIÈRE, ET CE QUI SONNAIT PENDANT SON ABSENCE (appels-12, #26465).
 */
import { CallStatus } from '@meeshy/shared/prisma/client';
import { CLIENT_EVENTS } from '@meeshy/shared/types/socketio-events';
import { CALL_EVENTS } from '@meeshy/shared/types/video-call';
import { isInvitedToCall } from '../services/calls/callInvitation';
import { logger } from '../utils/logger';
import { SOCKET_RATE_LIMITS, checkSocketRateLimit } from '../utils/socket-rate-limiter';
import { buildCallInitiatedEvent } from './call-ring';
import { participantKeyWhere } from './departed-member-participant-where';
import { callErrorMessageOf } from './utils/call-error-parsing';
import type { CallEventDeps, CallSocketContext } from './call-event-deps';
import type { MeeshySocket as Socket } from './typed-socket';

export type CallPresenceEventsDeps = Pick<CallEventDeps, 'callService' | 'prisma' | 'rateLimiter'>;

export function registerCallPresenceEvents(deps: CallPresenceEventsDeps, socket: Socket, { getUserId, getUserInfo, rememberAuth }: CallSocketContext): void {
  // CALL-FIX 2026-06-06 — track app foreground/background so call:initiate can
  // choose socket delivery (in-app UI) vs VoIP push (CallKit) per callee. A
  // backgrounded iOS app keeps a live socket for ~45s (until ping timeout) but
  // CANNOT process socket events — without this signal the gateway treated it as
  // reachable and never sent the VoIP push, so incoming calls never rang unless
  // the app was foreground. iOS emits this on scenePhase transitions while the
  // socket is still alive (`.inactive` fires before suspension). Stored on the
  // socket so the per-user fanout (which uses fetchSockets) can read it.
  // Audit gateway calling-stack 2026-07-08 — this was the last call-adjacent
  // handler with no auth/rate-limit gate at all (every sibling lifecycle
  // event does). Impact per-event is minimal (flips a socket-local flag, no
  // DB write, no broadcast) but a flooding client should still be bounded
  // like every other handler here, not left as the one exception.
  socket.on(CLIENT_EVENTS.PRESENCE_APP_STATE, async (data: { foreground?: boolean }) => {
    try {
      const userId = getUserId(socket.id);
      if (!userId) return;
      rememberAuth(userId);

      const rateLimitPassed = await checkSocketRateLimit(
        socket,
        userId,
        SOCKET_RATE_LIMITS.PRESENCE_APP_STATE,
        deps.rateLimiter,
        CALL_EVENTS.ERROR
      );
      if (!rateLimitPassed) return;

      socket.data.appForeground = data?.foreground === true;
    } catch (err) {
      // Was the one handler in this file with no try/catch — every async
      // Socket.IO listener here must have one (emit() doesn't await
      // rejected promises, so an uncaught throw here becomes an unhandled
      // rejection instead of a logged, contained failure).
      logger.error('presence:app-state failed', { error: callErrorMessageOf(err, String(err)) });
    }
  });

  // CALL-FIX 2026-06-06 — replay any IN-PROGRESS (ringing) call to a socket that
  // just (re)connected. A user who was offline/backgrounded/app-closed when the
  // call started missed the original call:initiated; on reconnect the client emits
  // `call:check-active` and we re-send call:initiated so the incoming banner /
  // CallKit appears immediately ("I come online and a call started 20s ago → I see
  // it"; "I open the Mac app → the banner shows"). Scoped to the user's
  // conversations, the ringing window (<60s), calls they did NOT initiate, and only
  // if they haven't already left. The client dedups by callId.
  socket.on(CLIENT_EVENTS.CALL_CHECK_ACTIVE, async () => {
    try {
      const userId = getUserId(socket.id);
      if (!userId) return;

      // Calling-stack audit 2026-07-05 (2) — this was the last call:*
      // handler with no rate limit at all; it fans out into 2-4 Prisma
      // queries plus a TURN-secret HMAC mint per matching call, with no
      // client payload required to trigger it (see SOCKET_RATE_LIMITS.CALL_CHECK_ACTIVE).
      const rateLimitPassed = await checkSocketRateLimit(
        socket, userId, SOCKET_RATE_LIMITS.CALL_CHECK_ACTIVE, deps.rateLimiter, CALL_EVENTS.ERROR
      );
      if (!rateLimitPassed) return;

      // #10473 — la colonne se choisit sur la clé : un invité de lien se
      // reconnecte sous son `Participant.id`, son `userId` est nul.
      const myConvs = await deps.prisma.participant.findMany({
        where: { ...participantKeyWhere(userId), isActive: true },
        select: { conversationId: true }
      });
      const convIds = myConvs.map(p => p.conversationId);
      if (convIds.length === 0) return;
      const ringingWindowStart = new Date(Date.now() - 60_000);
      const activeCalls = await deps.prisma.callSession.findMany({
        where: {
          conversationId: { in: convIds },
          // `endedAt` is never explicitly written to `null` at call
          // creation (CallService.initiateCall omits it) — a plain
          // `endedAt: null` equality filter only matches an EXPLICIT
          // null, never an unset field, so it silently matched zero
          // rows for every real ringing call (audit calling-stack
          // 2026-08-04). Same class of bug as `leftAt`/`activeCallId`
          // elsewhere in this file — mirror their `isSet: false` guard.
          OR: [{ endedAt: null }, { endedAt: { isSet: false } }],
          initiatorId: { not: userId },
          // No `connecting` here — the FSM (CallService Item F) never
          // persists that status, so it can never match.
          status: { in: [CallStatus.initiated, CallStatus.ringing] },
          startedAt: { gte: ringingWindowStart }
        },
        select: { id: true }
      });
      const callIds = activeCalls.map(c => c.id);
      const myParticipants = callIds.length > 0
        ? await deps.prisma.callParticipant.findMany({
            where: { callSessionId: { in: callIds }, participant: participantKeyWhere(userId) }
          })
        : [];
      // Vague 177 — a leave-then-rejoin (network blip, app relaunch mid-ring)
      // never reuses the departed `CallParticipant` row (`joinCall` only
      // reuses a row while `!leftAt`), so a user can own MULTIPLE rows for
      // the SAME callSessionId: one departed, one active. Collapsing them
      // into a `Map<callSessionId, row>` kept only the LAST row `findMany`
      // (no `orderBy`, no ordering guarantee) happened to return, silently
      // discarding the other — a leave-then-rejoin is exactly the moment
      // `call:check-active` fires (it runs on reconnect), so this hit the
      // target scenario, not a corner case. `leftAllRows` instead reduces
      // per call: skip the replay only when EVERY row for that call has
      // `leftAt` set — one active row is always enough to keep replaying.
      const leftAllRowsByCall = new Map<string, boolean>();
      for (const p of myParticipants) {
        const key = p.callSessionId as string;
        const leftThisRow = Boolean((p as { leftAt: Date | null }).leftAt);
        leftAllRowsByCall.set(key, (leftAllRowsByCall.get(key) ?? true) && leftThisRow);
      }
      for (const c of activeCalls) {
        if (leftAllRowsByCall.get(c.id)) continue;

        const full = await deps.callService.getCallSession(c.id);
        if (getUserInfo?.(socket.id)?.isAnonymous && !isInvitedToCall(full, userId)) continue;
        const event = buildCallInitiatedEvent(full, full.conversationId);
        const iceServers = deps.callService.generateIceServers(userId);
        socket.emit(CALL_EVENTS.INITIATED, { ...event, iceServers });
        logger.info('📲 Replayed in-progress call:initiated on (re)connect', { callId: c.id, userId });
      }
    } catch (err) {
      logger.error('call:check-active failed', { error: callErrorMessageOf(err, String(err)) });
    }
  });
}
