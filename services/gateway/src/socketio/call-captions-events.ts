/**
 * LES SOUS-TITRES D'UN APPEL, CÔTÉ ÉCOUTE (appels-12, #26465).
 *
 * Le panneau ouvert et le segment dit. L'admission (appel terminé, chiffrement) vit dans `call-captions-admission.ts`,
 * le relais dans `call-transcription-segment.ts`.
 */
import { CLIENT_EVENTS, ROOMS } from '@meeshy/shared/types/socketio-events';
import { CALL_EVENTS } from '@meeshy/shared/types/video-call';
import { validateSocketEvent } from '../middleware/validation';
import { logger } from '../utils/logger';
import { SOCKET_RATE_LIMITS, checkSocketRateLimit } from '../utils/socket-rate-limiter';
import { socketTranscriptionActiveSchema, socketTranscriptionSegmentSchema } from '../validation/call-schemas';
import { admitCallCaptions } from './call-captions-admission';
import { relayTranscriptionSegment } from './call-transcription-segment';
import type { AckOf } from '@meeshy/shared/types/socketio-events';
import type { CallTranscriptionActiveEvent, CallTranscriptionSegmentEvent } from '@meeshy/shared/types/video-call';
import type { CallEventDeps, CallSocketContext } from './call-event-deps';
import type { MeeshySocket as Socket } from './typed-socket';

export type CallCaptionsEventsDeps = Pick<CallEventDeps, 'callService' | 'prisma' | 'rateLimiter' | 'resolveActiveCallParticipantId' | 'transcriptionRelayDependencies'>;

export function registerCallCaptionsEvents(deps: CallCaptionsEventsDeps, socket: Socket, { getUserId }: CallSocketContext): void {
  /**
   * call:transcription-active — signal de présence : un participant a
   * activé (ou fermé) son panneau de transcription. Relayé estampillé à la
   * room (émetteur exclu) pour afficher l'indicateur d'invitation sur
   * l'icône de transcription des autres. Silent-drop intégral (pas de
   * CALL_ERROR) : signal cosmétique, jamais bloquant pour l'appel — même
   * posture que call:backgrounded/foregrounded.
   */
  socket.on(CALL_EVENTS.TRANSCRIPTION_ACTIVE, async (data: CallTranscriptionActiveEvent, ack?: AckOf<typeof CLIENT_EVENTS.CALL_TRANSCRIPTION_ACTIVE>) => {
    try {
      const userId = getUserId(socket.id);
      if (!userId) return;

      // Rate limiting — the last call:* lifecycle signal left unthrottled
      // (every sibling — BACKGROUNDED/FOREGROUNDED/CHECK_ACTIVE — already
      // checks). Each event triggers a nested Prisma call-session lookup
      // plus a second unconditional status read, so a flooding client
      // could still amplify DB load even though authorization is enforced
      // below. Same fix as BACKGROUNDED/FOREGROUNDED.
      const rateLimitPassed = await checkSocketRateLimit(
        socket, userId, SOCKET_RATE_LIMITS.CALL_TRANSCRIPTION_ACTIVE, deps.rateLimiter, CALL_EVENTS.ERROR
      );
      if (!rateLimitPassed) return;

      const validation = validateSocketEvent(socketTranscriptionActiveSchema, data);
      if (!validation.success) return;

      const participantId = await deps.resolveActiveCallParticipantId(userId, data.callId);
      if (!participantId) return;

      // #13720 — appel terminé : silence ; conversation e2ee ou régime illisible : refus.
      if (!(await admitCallCaptions(deps.prisma, { callId: data.callId, userId, event: CALL_EVENTS.TRANSCRIPTION_ACTIVE, ack }))) return;

      socket.to(ROOMS.call(data.callId)).emit(CALL_EVENTS.TRANSCRIPTION_ACTIVE, {
        callId: data.callId,
        speakerId: userId,
        active: data.active
      });
    } catch (error) {
      logger.error('Error handling transcription-active signal', { error });
    }
  });

  /**
   * call:transcription-segment - Real-time transcription segment from participant
   * Validates, checks participation, and relays to other call participants
   * If translation is enabled on the call, forwards to ZMQ translator
   */
  socket.on(CALL_EVENTS.TRANSCRIPTION_SEGMENT, async (data: CallTranscriptionSegmentEvent, ack?: AckOf<typeof CLIENT_EVENTS.CALL_TRANSCRIPTION_SEGMENT>) => {
    try {
      const userId = getUserId(socket.id);
      if (!userId) return;

      // Rate limiting — SOCKET_RATE_LIMITS.CALL_TRANSCRIPTION_SEGMENT was
      // defined but never enforced, leaving this handler unthrottled: every
      // final segment triggers a DB read (and potentially a ZMQ translation
      // request), so a flooding client could amplify load onto the DB and
      // the translator service.
      const rateLimitPassed = await checkSocketRateLimit(
        socket, userId, SOCKET_RATE_LIMITS.CALL_TRANSCRIPTION_SEGMENT, deps.rateLimiter, CALL_EVENTS.ERROR
      );
      if (!rateLimitPassed) return;

      const validation = validateSocketEvent(socketTranscriptionSegmentSchema, data);
      if (!validation.success) return;

      // #16575 — locuteur, admission e2ee et auditeurs lus EN PARALLÈLE,
      // décidés dans l'ordre : voir call-transcription-segment.ts.
      await relayTranscriptionSegment(
        { ...deps.transcriptionRelayDependencies(), callService: deps.callService },
        socket,
        { userId, data, ack }
      );
    } catch (error) {
      logger.error('Error handling transcription segment', { error });
    }
  });
}
