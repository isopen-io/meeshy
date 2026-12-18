import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import type { MeeshySocket } from './typed-socket';

/**
 * #24471 — celui qui est resté dans l'appel apprend que l'autre se reconnecte,
 * au lieu d'attendre la fin de la grâce.
 *
 * `call:reconnecting` / `call:reconnected` (client → serveur) ne faisaient que
 * poser le statut de l'appel. Ce module relaie, en plus, aux AUTRES sockets de
 * la room de l'appel (émetteur exclu) un événement serveur → client dédié.
 *
 * Deux lois, qui ne se négocient pas :
 * - l'identité est ESTAMPILLÉE par le serveur (`participantId` résolu par la
 *   garde d'autorisation, `userId` de la socket authentifiée) — celle de la
 *   charge du client n'est jamais relayée, sinon on usurperait un pair ;
 * - l'appelant a déjà passé la garde « participant actif de CET appel » : ce
 *   module ne la rejoue pas, il refuse seulement une identité vide.
 *
 * Additif : un ancien client ignore ces deux événements (rétrocompatibilité).
 */
export type PeerReconnectionSender = {
  readonly callId: string;
  readonly participantId: string;
  readonly userId: string;
};

export function relayPeerReconnecting(socket: MeeshySocket, sender: PeerReconnectionSender, attempt: number): void {
  if (!sender.participantId || !sender.userId) return;
  socket.to(ROOMS.call(sender.callId)).emit(SERVER_EVENTS.CALL_PEER_RECONNECTING, {
    callId: sender.callId,
    participantId: sender.participantId,
    userId: sender.userId,
    attempt,
  });
}

export function relayPeerReconnected(socket: MeeshySocket, sender: PeerReconnectionSender): void {
  if (!sender.participantId || !sender.userId) return;
  socket.to(ROOMS.call(sender.callId)).emit(SERVER_EVENTS.CALL_PEER_RECONNECTED, {
    callId: sender.callId,
    participantId: sender.participantId,
    userId: sender.userId,
  });
}
