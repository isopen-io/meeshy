import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import type { MeeshyIOServer, MeeshySocket } from './typed-socket';

/**
 * Celui qui est resté dans l'appel apprend que l'autre se reconnecte, au lieu
 * d'attendre la fin de la grâce : `call:peer-reconnecting`, puis
 * `call:peer-reconnected` (serveur → client). Deux sources, une seule voix :
 *
 * - #24471 — le CLIENT le dit (`call:reconnecting` / `call:reconnected`, sur
 *   une relance ICE locale) ; le serveur relaie à la room de l'appel, émetteur
 *   exclu, après avoir ADMIS la transition de statut.
 * - #25850 — le réseau tombé emporte la socket, donc rien ne part du client :
 *   c'est le SERVEUR qui le dit quand la grâce de rejointe s'arme (appel
 *   répondu, ligne `tookPart`, aucune socket du compte restée dans la room), puis dit le retour
 *   quand le `call:join` revient dans la fenêtre. L'expiration ne dit rien :
 *   `call:participant-left` ou la fin de l'appel s'en chargent.
 *
 * Le registre retient ce qui a été annoncé pour (appel, utilisateur) : une
 * chute ne redouble pas l'annonce que le client avait faite juste avant de
 * perdre sa socket, et un retour ne se dit que si une chute a été dite. Les
 * entrées s'oublient au bout d'une heure : un appel qui finit sans retour ne
 * laisse rien derrière lui.
 *
 * Le relais du CLIENT est borné aux appels à UN lien (deux participants vivants
 * au plus). Le client émet un `call:reconnecting` pour tout l'appel dès qu'UN
 * de ses liens tombe : en maillage, celui qui est resté relance son lien vers
 * celui qui est tombé, et les tiers liraient « <celui qui est resté> se
 * reconnecte… » sur un lien qui va bien. En groupe, c'est l'annonce serveur de
 * la chute qui nomme la bonne personne.
 *
 * Deux lois, qui ne se négocient pas :
 * - l'identité est ESTAMPILLÉE par le serveur (`participantId` résolu par la
 *   garde d'autorisation ou lu sur la ligne de participation, `userId` de la
 *   socket authentifiée) — celle de la charge du client n'est jamais relayée ;
 * - l'appelant a déjà passé la garde « participant de CET appel » : ce module
 *   ne la rejoue pas, il refuse seulement une identité vide.
 *
 * Additif : un ancien client ignore ces deux événements (rétrocompatibilité).
 */
export type PeerReconnectionSender = {
  readonly callId: string;
  readonly participantId: string;
  readonly userId: string;
};

export type LiveRoster = {
  readonly participants: ReadonlyArray<{ readonly leftAt: Date | null }>;
};

export type DroppedLine = {
  readonly role?: string | null;
  readonly answeredAt?: Date | null;
};

/**
 * #26036 — on ne « se reconnecte » qu'à un appel où l'on est entré : la ligne
 * de l'initiateur, ou une ligne répondue (`answeredAt`, réponse SDP). Un membre
 * de groupe dont l'appareil sonne encore tient une ligne vivante dans un appel
 * déjà `active` : le statut de l'appel ne dit rien de lui.
 */
export const tookPart = (line: DroppedLine): boolean => line.role === 'initiator' || Boolean(line.answeredAt);

const ANNOUNCEMENT_TTL_MS = 60 * 60 * 1000;

const identified = (peer: PeerReconnectionSender): boolean => Boolean(peer.participantId && peer.userId);

const singleLink = (roster: LiveRoster): boolean => roster.participants.filter((p) => !p.leftAt).length <= 2;

const stamped = (peer: PeerReconnectionSender): PeerReconnectionSender => ({
  callId: peer.callId,
  participantId: peer.participantId,
  userId: peer.userId,
});

export class PeerReconnectionAnnouncer {
  private readonly announcedAt = new Map<string, number>();

  constructor(private readonly now: () => number = Date.now) {}

  clientReconnecting(socket: MeeshySocket, sender: PeerReconnectionSender, attempt: number, roster: LiveRoster): void {
    if (!identified(sender) || !singleLink(roster)) return;
    socket.to(ROOMS.call(sender.callId)).emit(SERVER_EVENTS.CALL_PEER_RECONNECTING, { ...stamped(sender), attempt });
    this.remember(sender);
  }

  clientReconnected(socket: MeeshySocket, sender: PeerReconnectionSender, roster: LiveRoster): void {
    this.forget(sender.callId, sender.userId);
    if (!identified(sender) || !singleLink(roster)) return;
    socket.to(ROOMS.call(sender.callId)).emit(SERVER_EVENTS.CALL_PEER_RECONNECTED, stamped(sender));
  }

  socketDropped(io: Pick<MeeshyIOServer, 'to'>, peer: PeerReconnectionSender): void {
    if (!identified(peer) || !this.remember(peer)) return;
    io.to(ROOMS.call(peer.callId)).emit(SERVER_EVENTS.CALL_PEER_RECONNECTING, { ...stamped(peer), attempt: 1 });
  }

  rejoined(socket: MeeshySocket, peer: PeerReconnectionSender): void {
    if (!identified(peer) || !this.forget(peer.callId, peer.userId)) return;
    socket.to(ROOMS.call(peer.callId)).emit(SERVER_EVENTS.CALL_PEER_RECONNECTED, stamped(peer));
  }

  forget(callId: string, userId: string): boolean {
    return this.announcedAt.delete(`${callId}:${userId}`);
  }

  private remember(peer: PeerReconnectionSender): boolean {
    const limit = this.now() - ANNOUNCEMENT_TTL_MS;
    for (const [key, at] of this.announcedAt) if (at < limit) this.announcedAt.delete(key);
    const key = `${peer.callId}:${peer.userId}`;
    if (this.announcedAt.has(key)) return false;
    this.announcedAt.set(key, this.now());
    return true;
  }
}
