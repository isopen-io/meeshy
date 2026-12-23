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

/**
 * #25850 — la socket d'un participant tombe : son réseau est tombé avec elle,
 * donc AUCUN `call:reconnecting` ne part du client. C'est le serveur qui le dit
 * à ceux qui restent, dès que la grâce s'arme, puis `call:peer-reconnected`
 * quand son `call:join` la désarme. L'expiration ne dit rien : la fin de
 * l'appel s'en charge.
 *
 * Le registre se souvient de ce qui a déjà été annoncé pour (appel, utilisateur)
 * afin de ne pas doubler un `peer-reconnecting` que le client avait dit lui-même
 * juste avant de perdre sa socket. Les entrées expirent : un appel qui finit
 * sans retour ne laisse rien derrière lui.
 */
const ANNOUNCEMENT_TTL_MS = 60 * 60 * 1000;

export class PeerReconnectionLedger {
  private readonly announcedAt = new Map<string, number>();

  constructor(private readonly now: () => number = Date.now) {}

  private key(callId: string, userId: string): string {
    return `${callId}:${userId}`;
  }

  private purge(): void {
    const limit = this.now() - ANNOUNCEMENT_TTL_MS;
    for (const [key, at] of this.announcedAt) if (at < limit) this.announcedAt.delete(key);
  }

  /** `true` quand l'annonce est NOUVELLE pour ce participant. */
  note(callId: string, userId: string): boolean {
    this.purge();
    const key = this.key(callId, userId);
    if (this.announcedAt.has(key)) return false;
    this.announcedAt.set(key, this.now());
    return true;
  }

  /** `true` quand une annonce `peer-reconnecting` était en cours. */
  settle(callId: string, userId: string): boolean {
    return this.announcedAt.delete(this.key(callId, userId));
  }
}

type RoomEmitter = { to: (room: string) => { emit: (event: string, payload: unknown) => unknown } };

export type DroppedPeer = PeerReconnectionSender & { readonly answered: boolean };

export function announcePeerDropped(io: RoomEmitter, ledger: PeerReconnectionLedger, peer: DroppedPeer): void {
  if (!peer.answered || !peer.participantId || !peer.userId) return;
  if (!ledger.note(peer.callId, peer.userId)) return;
  io.to(ROOMS.call(peer.callId)).emit(SERVER_EVENTS.CALL_PEER_RECONNECTING, {
    callId: peer.callId,
    participantId: peer.participantId,
    userId: peer.userId,
    attempt: 1,
  });
}

export function announcePeerBack(socket: MeeshySocket, ledger: PeerReconnectionLedger, peer: PeerReconnectionSender): void {
  if (!peer.participantId || !peer.userId) return;
  if (!ledger.settle(peer.callId, peer.userId)) return;
  relayPeerReconnected(socket, peer);
}
