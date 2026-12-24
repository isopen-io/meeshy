import { CALL_EVENTS } from '@meeshy/shared/types/video-call';
import type { CallEndedEvent, CallMode, CallParticipantLeftEvent } from '@meeshy/shared/types/video-call';
import { ROOMS } from '@meeshy/shared/types/socketio-events';
import type { MeeshySocket } from './typed-socket';

/**
 * [Perf raccroché 2026-07-04] Le pair doit couper INSTANTANÉMENT : ce préavis en
 * mémoire pure précède les allers-retours MongoDB d'`endCall()`, dont la
 * diffusion autoritative (durée réelle, audience élargie) suit ; les clients
 * dédupliquent sur leur état terminal. L'appelant n'est servi qu'APRÈS la
 * vérification d'autorisation de `call:end` (Security fix 2026-07-10).
 *
 * `leaving` non nul : l'appel de groupe continue, seul ce membre part.
 * `participantId` y est `CallParticipant.id` — le même espace d'identité que
 * `call:leave` et que le roster des clients (Vague 142), jamais la FK
 * `CallParticipant.participantId`. `endReason` rend la raison NORMALISÉE, pour
 * que le préavis et la diffusion autoritative ne se contredisent pas ; elle n'est
 * lue que si le préavis de fin part.
 */
export function announceHangUpToRoom(params: {
  readonly socket: Pick<MeeshySocket, 'rooms' | 'to'>;
  readonly callId: string;
  readonly userId: string;
  readonly leaving: { readonly id: string; readonly mode: CallMode } | null | undefined;
  readonly endReason: () => CallEndedEvent['reason'];
}): void {
  const { socket, callId, userId, leaving, endReason } = params;
  const room = ROOMS.call(callId);
  if (!socket.rooms.has(room)) return;
  if (leaving) {
    socket.to(room).emit(CALL_EVENTS.PARTICIPANT_LEFT, {
      callId,
      participantId: leaving.id,
      userId,
      mode: leaving.mode,
    } as CallParticipantLeftEvent);
    return;
  }
  socket.to(room).emit(CALL_EVENTS.ENDED, { callId, duration: 0, endedBy: userId, reason: endReason() } as CallEndedEvent);
}
