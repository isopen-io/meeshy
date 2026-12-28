/**
 * LA COUPURE D'UNE SOCKET N'EST PAS UN RACCROCHÉ (appels-12, #26465).
 *
 * Chaque appel vivant du compte reçoit un délai de grâce ; `call:join` le lève, son échéance fait le départ.
 */
import { ROOMS } from '@meeshy/shared/types/socketio-events';
import { CALL_TERMINAL_STATUSES } from '@meeshy/shared/types/video-call';
import { LIVE_CALL_PARTICIPATION, accountParticipantIds } from '../services/calls/liveCallParticipations';
import { logger } from '../utils/logger';
import { DISCONNECT_GRACE_MS } from './call-rejoin';
import { callSocketIdsOf } from './call-room-sockets';
import type { CallEventDeps, CallSocketContext, DisconnectParticipation } from './call-event-deps';
import type { MeeshySocket as Socket } from './typed-socket';

export type CallDisconnectEventDeps = Pick<CallEventDeps, 'armDisconnectGrace' | 'callHolders' | 'isShuttingDown' | 'peerReconnection' | 'prisma'>;

const CALL_ROOM_PREFIX = ROOMS.call('');

// Pre-answer disconnects: long enough to absorb a socket churn / transport
// blip of the caller mid-ring, short enough that a real crash still resolves
// the ring quickly (the 60s ringing timeout remains the hard cap).
const PRE_ANSWER_GRACE_MS = 10_000;

export function registerCallDisconnectEvent(deps: CallDisconnectEventDeps, socket: Socket, { io, getUserId, recoverUserId }: CallSocketContext): void {
  /**
   * #26712 — la coupure se lit AVANT que la socket quitte ses salles : celle qui tenait un appel y laisse la
   * signature de son appareil, que le geste qui reprendra l'appel ailleurs retiendra. Rien pendant un arrêt.
   */
  socket.on('disconnecting', () => {
    const userId = recoverUserId();
    if (!userId || deps.isShuttingDown()) return;
    const callIds = [...socket.rooms].filter((room) => room.startsWith(CALL_ROOM_PREFIX)).map((room) => room.slice(CALL_ROOM_PREFIX.length));
    callIds.forEach((callId) => {
      deps.callHolders.noteCut({ io, callId, userId, socketId: socket.id, handshake: socket.handshake })
        .catch((error: unknown) => logger.warn('📞 #26712 — call holder cut not noted', { callId, userId, error }));
    });
  });

  /**
   * Handle disconnect - auto-leave any active calls
   *
   * Audit P1-28 — `getUserId(socket.id)` may already return undefined here
   * if MeeshySocketIOManager's own disconnect listener ran first and purged
   * its socketToUser map. Fall back to the cached userId we captured during
   * the last authenticated event handled by this socket.
   */
  socket.on('disconnect', async () => {
    try {
      const userId = recoverUserId();
      if (!userId) return;

      // CALL-RESILIENCE — during a graceful shutdown the mass socket drop is
      // NOT a hangup. Leave every active call untouched so the P2P media
      // survives and clients transparently re-join the restarted instance.
      // Stale ringing/pre-answer calls (and active calls nobody reconnects to)
      // are reaped by the restarted instance's CallCleanupService.
      if (deps.isShuttingDown()) {
        logger.info('📞 Socket disconnect during shutdown — preserving active calls', {
          socketId: socket.id,
          userId
        });
        return;
      }

      logger.info('📞 Socket: disconnect - checking for active calls', {
        socketId: socket.id,
        userId
      });

      // Active calls keyed on the account's Participant ids (indexed), never the
      // `participant: { userId }` relation filter — a full-collection `$lookup` (#10831).
      const participantIds = await accountParticipantIds(deps.prisma, userId);
      const activeParticipations = participantIds.length === 0 ? [] : await deps.prisma.callParticipant.findMany({
        where: { ...LIVE_CALL_PARTICIPATION, participantId: { in: participantIds } },
        include: {
          callSession: true
        }
      });

      if (activeParticipations.length > 0) {
        logger.debug('disconnect-cleanup-path', {
          socketId: socket.id,
          userId,
          count: activeParticipations.length,
          callIds: activeParticipations.map(p => p.callSessionId)
        });
      }

      for (const participation of activeParticipations) {
        // Skip ANY terminal status — a leftAt:null participant row on a
        // missed/failed/rejected call is bookkeeping residue, not a live
        // call; arming a grace for it ends with leaveCall rewriting the
        // terminal row (probe prod 2026-07-02 22:41Z).
        if ((CALL_TERMINAL_STATUSES as readonly string[]).includes(participation.callSession.status)) continue;

        // CALL-RESILIENCE — an ANSWERED call (active/reconnecting) rides on a
        // direct P2P media connection that a transient socket drop does NOT
        // sever. Arm a reconnect grace window instead of ending it now; a
        // re-join cancels it, expiry ends it.
        //
        // Pre-answer calls (initiated/ringing/connecting) get a SHORT grace
        // instead of the historical immediate end (chaos-test prod
        // 2026-07-02, callId 6a466a60…): the caller's sockets churned within
        // 100ms during RINGING and the immediate end resolved the call
        // missed while the caller's app was alive — its re-join 3s later hit
        // "Call is in terminal state". A REAL cancel/decline goes through an
        // explicit call:end; this path only serves crash/force-quit, for
        // which a few extra ringing seconds are harmless (the 60s ringing
        // timeout stays the hard cap).
        const dcStatus = participation.callSession.status as string;
        const isAnswered = dcStatus === 'active' || dcStatus === 'reconnecting';
        const callId = participation.callSessionId;

        // ZOMBIE-SOCKET GUARD (2026-07-02, scoped per-call 2026-07-08) — a
        // stale socket from a previous session expiring must NOT tear down
        // a call the user is actively on through ANOTHER live socket (prod:
        // two expired zombies killed call 6a464c61 mid-ring while the
        // active socket still received messages). This handler listens on
        // 'disconnect', so the closing socket has already left its rooms.
        //
        // Pre-answer calls have no `ROOMS.call` membership yet (joined only
        // on answer/explicit join) — the only signal of "user is still
        // here" is a live socket anywhere in their user room. Answered
        // calls DO have call-room membership, and checking there instead
        // (rather than the user's global presence) is what actually proves
        // the user is still on THIS call: an unrelated idle second device
        // (never joined to this call) must not mask a crashed in-call
        // device and suppress grace for a call nobody is actually still on.
        if (!isAnswered) {
          const remainingUserSockets =
            io?.sockets?.adapter?.rooms?.get(ROOMS.user(userId))?.size ?? 0;
          if (remainingUserSockets > 0) {
            logger.info('📞 Socket disconnect ignored for pre-answer call — user still has live sockets', {
              socketId: socket.id, userId, callId, remainingUserSockets
            });
            continue;
          }
        } else {
          if ((await callSocketIdsOf({ io, callId, userId, getUserId })).length > 0) {
            logger.info('📞 Socket disconnect ignored for call — user still has a live socket in the call room', {
              socketId: socket.id, userId, callId
            });
            continue;
          }
        }

        deps.armDisconnectGrace(
          {
            io,
            getUserId,
            participation: participation as unknown as DisconnectParticipation,
            userId
          },
          isAnswered
            ? DISCONNECT_GRACE_MS
            : PRE_ANSWER_GRACE_MS
        );
        if (isAnswered) deps.peerReconnection.socketDropped(io, { callId, participantId: participation.participantId, userId }, participation);
      }
    } catch (error) {
      logger.error('❌ Socket: Error handling disconnect for calls', error);
    }
  });
}
