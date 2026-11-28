import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';

import { enhancedLogger } from '../../utils/logger-enhanced';
import type { ServerEmitSocket } from '../serverEmit';

const logger = enhancedLogger.child({ module: 'SocketIdentityBinding' });

/**
 * Le code du refus : cette socket porte déjà une AUTRE identité (#20826).
 *
 * Comme `ROOMS_UNAVAILABLE` (#20817), il est INERTE chez les trois clients —
 * ils ne branchent que sur `ACCOUNT_DELETED`, `UPGRADE_REQUIRED`,
 * `SHARE_LINK_EXPIRED` et `GUEST_ACCESS_REVOKED` — donc il n'ordonne ni purge
 * ni déconnexion de compte. Il est là pour qu'un client fabriqué ne confonde
 * pas un refus avec un succès silencieux, et pour qu'un journal d'exploitation
 * puisse le compter.
 */
export const SOCKET_IDENTITY_BOUND = 'SOCKET_IDENTITY_BOUND';

/** La surface dont la loi a besoin : émettre, et se nommer. */
export type IdentityBindingSocket = ServerEmitSocket & { readonly id: string };

/**
 * **UNE SOCKET PORTE UNE IDENTITÉ, ET LA LIAISON EST PAR SOCKET** (#20826).
 *
 * ─── CE QUE LE REBIND CASSAIT ──────────────────────────────────────────────
 *
 * `_registerUser` est clé de TROIS façons, et aucune n'est « une identité par
 * socket » : `connectedUsers` par COMPTE (une seconde identité AJOUTE une
 * entrée), `socketToUser` par SOCKET (donc ÉCRASÉE), `userSockets` par COMPTE
 * (la première garde le socket id). Aucune étape ne désinscrivait la
 * précédente, et `handleDisconnection` résout la socket vers UNE clé — il ne
 * peut donc nettoyer que la DERNIÈRE.
 *
 * La première identité restait dans `connectedUsers` et `userSockets` avec un
 * identifiant de socket MORT, pour toute la vie du process : « en ligne » pour
 * tous ses amis (`PresenceForeground.isPresent` parcourt ses sockets et n'y
 * trouve rien de caché), et INJOIGNABLE — `io.to(ROOMS.user(…))` n'atteint
 * aucune socket vivante, et `reachableHere` la croit joignable, donc la file
 * hors ligne n'enfile rien. Ni émission, ni entrée de file, rien à rejouer.
 * Et sans réparation possible : au départ d'une socket ULTÉRIEURE,
 * `hasRemainingSockets` voit encore le socket mort et retourne tôt.
 *
 * ─── POURQUOI CETTE LOI S'APPELLE AVANT TOUTE JONCTION ─────────────────────
 *
 * Les deux portes joignent les rooms — personnelles, conversations, appareil
 * E2EE — AVANT d'inscrire. Une garde posée sur l'INSCRIPTION arriverait donc
 * trop tard : elle laisserait la socket d'Alice DANS les rooms de Bob, à
 * recevoir ses messages. **Un défaut pire que celui qu'on corrige.**
 *
 * Sur la porte inscrite, la clé est connue dès le `jwt.verify` : le refus
 * précède alors toute lecture de base. Sur la porte invitée, elle vient de la
 * ligne `Participant`, donc le refus suit cette lecture et précède la première
 * jonction. `socket-identity-binding-guard.test.ts` le vérifie sur la SOURCE,
 * et dérive sa liste des portes du fichier plutôt que de l'énumérer.
 *
 * ─── LE REFUS NE DÉCONNECTE PAS ────────────────────────────────────────────
 *
 * Couper la socket punirait la PREMIÈRE identité pour un message que seul un
 * client fabriqué envoie : mesuré, **aucun client livré n'émet
 * `authenticate`** (#20791). Le refus laisse donc la session d'Alice intacte et
 * nie la bascule. Il est fail-closed sur ce qui compte — la seconde identité
 * n'obtient ni room, ni inscription, ni présence — et le moins destructeur sur
 * le reste.
 *
 * Rend `true` quand la socket peut porter `key` : jamais liée, ou liée à la
 * MÊME identité (une ré-auth du même compte sur le même socket est un chemin
 * vivant, que le doc-comment de `_registerUser` nomme).
 */
export function admitSocketIdentity(
  socket: IdentityBindingSocket,
  boundIdentities: ReadonlyMap<string, string>,
  key: string,
): boolean {
  const bound = boundIdentities.get(socket.id);
  if (bound === undefined || bound === key) return true;

  logger.error('second `authenticate` refusé — cette socket porte déjà une autre identité', {
    socketId: socket.id,
    bound,
  });
  socket.emit(SERVER_EVENTS.ERROR, {
    message: 'This connection is already authenticated as another identity.',
    code: SOCKET_IDENTITY_BOUND,
  });
  return false;
}
