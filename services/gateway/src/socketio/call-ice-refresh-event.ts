/**
 * DE NOUVEAUX IDENTIFIANTS DE RELAIS PENDANT UN APPEL (appels-12, #26465).
 */
import { CALL_ERROR_CODES, CALL_EVENTS } from '@meeshy/shared/types/video-call';
import { isValidationFailure, validateSocketEvent } from '../middleware/validation';
import { logger } from '../utils/logger';
import { SOCKET_RATE_LIMITS, checkSocketRateLimit } from '../utils/socket-rate-limiter';
import { socketRequestIceServersSchema } from '../validation/call-schemas';
import type { CallError, CallIceServersRefreshedEvent } from '@meeshy/shared/types/video-call';
import type { CallEventDeps, CallSocketContext } from './call-event-deps';
import type { MeeshySocket as Socket } from './typed-socket';

export type CallIceRefreshEventDeps = Pick<CallEventDeps, 'callService' | 'rateLimiter' | 'resolveActiveCallParticipantId'>;

export function registerCallIceRefreshEvent(deps: CallIceRefreshEventDeps, socket: Socket, { getUserId, rememberAuth }: CallSocketContext): void {
  /**
   * call:request-ice-servers — refresh TURN credentials before TTL expiry.
   * The client requests this at ~80% of the credential TTL so long calls (>10 min)
   * always have valid TURN credentials for ICE restart.
   *
   * Quasi-inerte PAR CONSTRUCTION avec les valeurs par défaut (audit
   * 2026-07-11 #8) : le TTL est clampé ≥ CallCleanupService.MAX_ACTIVE_MS
   * (2 h, TURNCredentialService) et les appels sont capés à cette même durée
   * — les credentials survivent donc toujours à l'appel et le seuil des 80 %
   * n'est jamais atteint. Garder ce chemin : c'est le filet si un opérateur
   * relève MAX_ACTIVE_MS ou si un client garde une session au-delà du cap ;
   * ne pas s'étonner qu'il ne fire jamais en prod, ne pas le « réparer ».
   */
  socket.on(CALL_EVENTS.REQUEST_ICE_SERVERS, async (data: { callId: string }) => {
    try {
      const userId = getUserId(socket.id);
      if (!userId) return;
      rememberAuth(userId);

      const rateLimitPassed = await checkSocketRateLimit(
        socket, userId, SOCKET_RATE_LIMITS.CALL_ICE_SERVERS_REFRESH, deps.rateLimiter, CALL_EVENTS.ERROR
      );
      if (!rateLimitPassed) return;

      const validation = validateSocketEvent(socketRequestIceServersSchema, data);
      if (isValidationFailure(validation)) {
        socket.emit(CALL_EVENTS.ERROR, {
          code: CALL_ERROR_CODES.VALIDATION_ERROR,
          message: validation.error,
          details: validation.details ? { issues: validation.details } : undefined,
          callId: data?.callId
        } as CallError);
        return;
      }

      // #11463 — l'autorisation est la PARTICIPATION ACTIVE ci-dessous, pas
      // l'appartenance de la socket à la room. La room n'est qu'un détail de
      // routage : une socket fraîchement reconnectée, ou qui demande avant
      // la fin de l'`await socket.join` de son `call:join`, n'y est pas
      // encore. Elle recevait `NOT_A_PARTICIPANT « Not in call room »`, que
      // l'iOS publié traite comme fatal — l'appel …dbe19a du 2026-10-21 s'est
      // terminé ainsi 0,3 s après que l'appelé eut rejoint. Les identifiants
      // ne servent que leur propriétaire, et la socket n'est remise dans
      // aucune room (une socket évincée par C8 reste dehors).
      //
      // Confirm the caller is still an active participant
      // of THIS call (not just that their socket is in the room — room
      // membership and participant state could diverge if cleanup ever
      // races — and not merely a member of its conversation, which is all
      // `resolveParticipantIdFromCall` verifies) before minting fresh TURN
      // credentials for them. Same fix as QUALITY_REPORT / TRANSCRIPTION_SEGMENT
      // (audit gateway prod 2026-07-02, backlog item "authz call:request-ice-servers").
      const iceParticipantId = await deps.resolveActiveCallParticipantId(userId, data.callId);
      if (!iceParticipantId) {
        socket.emit(CALL_EVENTS.ERROR, {
          code: CALL_ERROR_CODES.NOT_A_PARTICIPANT,
          message: 'Not a participant in this call',
          callId: data?.callId
        } as CallError);
        return;
      }

      const iceServers = deps.callService.generateIceServers(userId);
      const ttl = deps.callService.getIceServerTtl();
      const refreshedEvent: CallIceServersRefreshedEvent = {
        callId: data.callId,
        iceServers,
        ttl,
      };
      socket.emit(CALL_EVENTS.ICE_SERVERS_REFRESHED, refreshedEvent);

      logger.debug('🔐 ICE servers refreshed for call', {
        callId: data.callId,
        userId,
        ttl,
        serverCount: iceServers.length
      });
    } catch (error) {
      logger.error('Error handling call:request-ice-servers', { error });
    }
  });
}
