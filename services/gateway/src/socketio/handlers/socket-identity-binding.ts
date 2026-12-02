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

/**
 * La clé où la liaison d'identité est rangée sur le socket, à côté de
 * `SOCKET_SESSION_ID` et sous le même idiome.
 *
 * **Pourquoi `socket.data` et non la carte `socketToUser`** : la carte n'est
 * écrite qu'à l'INSCRIPTION, c'est-à-dire après quatre à sept `await`. Une loi
 * qui la lit est un `check-then-act`, et deux portes concurrentes la passent
 * toutes les deux (voir le doc de `admitSocketIdentity`). `socket.data` se
 * pose SYNCHRONIQUEMENT, au moment de la décision — et meurt avec la socket,
 * donc il n'y a aucune carte à nettoyer et aucune liaison fantôme possible.
 */
export const SOCKET_BOUND_IDENTITY = 'boundIdentity' as const;

/** La surface dont la loi a besoin : émettre, se nommer, et porter sa liaison. */
export type IdentityBindingSocket = ServerEmitSocket & {
  readonly id: string;
  readonly data?: unknown;
};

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
 * ─── LA LIAISON SE POSE À LA DÉCISION, PAS À L'INSCRIPTION ─────────────────
 *
 * Le premier jet de cette loi lisait `socketToUser`, une carte que seule la FIN
 * de la porte écrit (`_registerUser`, après quatre à sept `await`). C'était un
 * `check-then-act`, et l'audit adversarial du lot l'a cassé par un témoin :
 * deux authentifications CONCURRENTES sur la même socket passaient toutes les
 * deux la garde — `bound === undefined` pour les deux — joignaient toutes les
 * deux leurs rooms, et inscrivaient toutes les deux. **La faille reproduisait
 * INTÉGRALEMENT le défaut que cette loi existe pour fermer.**
 *
 * Et la fenêtre n'avait pas à être cherchée : `MeeshySocketIOManager` appelle
 * `handleTokenAuthentication(socket)` **sans `await`**, puis enregistre
 * l'écouteur `authenticate` synchroniquement juste après.
 *
 * La liaison est donc RÉCLAMÉE ici, sur `socket.data`, avant que la fonction
 * ne rende `true` : entre la lecture et l'écriture il n'y a aucun `await`,
 * donc la seconde porte voit la première, quel que soit l'entrelacement.
 * `socketToUser` reste lue en second — elle dit la même chose une fois
 * l'inscription faite, et la lire garde la loi vraie pour une socket liée par
 * un chemin qui ne passerait pas par ici.
 *
 * Rend `true` quand la socket peut porter `key` : jamais liée, ou liée à la
 * MÊME identité (une ré-auth du même compte sur le même socket est un chemin
 * vivant, que le doc-comment de `_registerUser` nomme).
 *
 * **Ce que ce refus ne promet PAS** : que la socket ne sera jamais coupée.
 * C'est le REBIND qui ne coupe pas. Une créance invalide présentée sur une
 * socket déjà liée tombe, elle, sur les refus existants de sa porte — un
 * `sessionToken` inconnu ou un `jwt.verify` qui lève coupent la socket, et
 * c'est auto-infligé (seule la socket d'Alice peut émettre sur la socket
 * d'Alice). Le rendre muet pour une socket déjà liée est une amélioration
 * possible, pas un invariant de ce lot.
 */
export function admitSocketIdentity(
  socket: IdentityBindingSocket,
  boundIdentities: ReadonlyMap<string, string>,
  key: string,
): boolean {
  const data = socket.data as Record<string, unknown> | undefined;
  const claimed = data?.[SOCKET_BOUND_IDENTITY];
  const bound = typeof claimed === 'string' ? claimed : boundIdentities.get(socket.id);

  if (bound !== undefined && bound !== key) {
    // `warn` et non `error` : c'est un refus ATTENDU d'un client fabriqué, et
    // le seau d'authentification en autorise dix par minute — en `error`, un
    // seul socket suffirait à teinter le journal d'exploitation.
    //
    // Le champ s'appelle `userId` pour que le rédacteur de PII le HACHE
    // (`PII_FIELDS`, `logger-enhanced.ts`) : sous son premier nom (`bound`) il
    // sortait en clair, à côté de voisins immédiats qui, eux, étaient hachés.
    logger.warn('second `authenticate` refusé — cette socket porte déjà une autre identité', {
      socketId: socket.id,
      userId: bound,
    });
    socket.emit(SERVER_EVENTS.ERROR, {
      message: 'This connection is already authenticated as another identity.',
      code: SOCKET_IDENTITY_BOUND,
    });
    return false;
  }

  // LA RÉCLAMATION, synchrone : aucun `await` entre la lecture ci-dessus et
  // cette ligne, donc aucune porte concurrente ne peut s'intercaler.
  if (data !== undefined) data[SOCKET_BOUND_IDENTITY] = key;
  return true;
}
