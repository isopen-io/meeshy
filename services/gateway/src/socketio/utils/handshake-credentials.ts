/**
 * **Les créances d'une socket ne survivent pas à son authentification** (#23701).
 *
 * `@socket.io/redis-adapter` répond à `FETCH_SOCKETS` en sérialisant le
 * `handshake` COMPLET de chaque socket de la room, moins le seul `sessionStore`.
 * Or `handshake.auth` est exactement où les trois clients posent leurs créances
 * (`auth: { token, sessionToken }`), et `handshake.headers` porte
 * `authorization`, `cookie` et `x-session-token`. Chaque `fetchSockets()`
 * inter-nœuds publiait donc, en clair sur le canal pub/sub Redis, le JWT et le
 * jeton de session de chaque socket de la room lue — et `clusterViewersOf` lit
 * délibérément la room de CONVERSATION, celle dont le dépôt dit qu'elle contient
 * à peu près toutes les sockets de la grappe dans le salon global (#21124).
 *
 * La passerelle ne contrôle pas ce que l'adaptateur publie : cette sérialisation
 * vit dans son état privé. Elle contrôle ce que le `handshake` CONTIENT au
 * moment où il est lu. Les créances n'y ont de raison d'être que pendant
 * l'authentification ; après, plus personne ne les lit (mesuré : les quatre
 * sites qui les extraient vivent tous dans la porte d'authentification).
 *
 * ─── UNE LISTE BLANCHE, ET C'EST LA LEÇON 261 QUI LA DÉCIDE ────────────────
 *
 * Retirer `token`, `authToken`, `sessionToken`, `authorization`, `cookie` et
 * `x-session-token` serait une liste NOIRE, et une liste noire porte la seconde
 * affirmation que personne ne vérifie : « ce sont LES créances ». Elle est
 * fausse le jour où un client en annonce une septième, et son silence a la forme
 * d'une autorisation.
 *
 * Ce module énumère donc ce qui est **LU**, jamais ce qui est secret :
 *
 * | ce qui reste | qui le lit | quand |
 * |---|---|---|
 * | `auth.client` | `readClientSessionAuth`, `readSocketVersionClaim` | pendant l'authentification |
 * | `auth.capabilities` | `readClientCapabilities` | **APRÈS**, et sur une socket DISTANTE (`callRoomRecipients`) |
 * | `headers['x-forwarded-for']` | `attestedSocketAddress` | **APRÈS** — l'authentification MANUELLE y limite son débit |
 * | `headers['user-agent']`, `headers['x-meeshy-platform']` | `deviceSignatureOf` (#26712) | **APRÈS**, et sur une socket DISTANTE — aucune créance |
 *
 * `auth.capabilities` est la raison pour laquelle le `handshake` ne peut pas
 * être vidé en bloc : `callRoomRecipients` le lit sur le RÉSULTAT d'un
 * `fetchSockets()`, donc sur la charge même que ce module assainit. Et
 * `x-forwarded-for` est la raison pour laquelle les en-têtes ne peuvent pas
 * l'être non plus : `handleManualAuthentication` l'interroge APRÈS la porte
 * automatique, et sans lui le seau d'anti-bourrage de créances recompterait
 * toute la planète dans l'adresse de Traefik (#9608, P3).
 *
 * `query` ne sert à PERSONNE (mesuré : aucun lecteur dans la passerelle ni dans
 * `packages/shared`), et Socket.IO n'en relit rien après avoir bâti le
 * handshake. Il part donc en entier — un client peut y écrire `?token=`.
 *
 * ─── LE RETRAIT REMPLACE, IL NE MUTE PAS ──────────────────────────────────
 *
 * `buildHandshake` pose `headers: this.request?.headers` : le handshake PARTAGE
 * la référence des en-têtes de la requête HTTP. Supprimer des clés muterait la
 * requête elle-même. Chaque champ reçoit donc une COPIE filtrée.
 *
 * ─── CE QUE CE RETRAIT NE FERME PAS ───────────────────────────────────────
 *
 * **La fenêtre de l'authentification.** Entre la connexion et la fin de la porte
 * automatique, les créances sont encore dans le handshake, et un `fetchSockets()`
 * concurrent venu d'un autre nœud les publierait. Aucune écriture ne peut fermer
 * cette fenêtre : les créances doivent être LÀ pour être lues, et les déplacer
 * dans `socket.data` serait pire — l'adaptateur publie `data` aussi. La fenêtre
 * est bornée par la durée d'une porte d'authentification là où elle était bornée,
 * avant ce lot, par la vie entière de la socket.
 */

import { CLIENT_CAPABILITIES_AUTH_KEY } from '@meeshy/shared/utils/client-capabilities';
import { CLIENT_SESSION_AUTH_KEY } from '@meeshy/shared/utils/client-session';

/** Les clés de `handshake.auth` qu'un lecteur du dépôt consomme. */
export const HANDSHAKE_AUTH_SERVED_KEYS: readonly string[] = [
  CLIENT_SESSION_AUTH_KEY,
  CLIENT_CAPABILITIES_AUTH_KEY,
];

/** Les clés de `handshake.headers` qu'un lecteur du dépôt consomme. */
export const HANDSHAKE_HEADERS_SERVED_KEYS: readonly string[] = ['x-forwarded-for', 'user-agent', 'x-meeshy-platform'];

/** Aucun lecteur : `handshake.query` part en entier. */
export const HANDSHAKE_QUERY_SERVED_KEYS: readonly string[] = [];

export type ScrubbableHandshake = {
  auth?: Record<string, unknown> | null;
  headers?: Record<string, string | string[] | undefined> | null;
  query?: Record<string, string | string[] | undefined> | null;
};

export type SocketWithScrubbableHandshake = { readonly handshake: ScrubbableHandshake };

/**
 * Rend la COPIE filtrée d'un champ du handshake, ou le champ tel quel quand il
 * n'est pas un objet. Ne JETTE jamais : voir le contrat de `scrubHandshakeCredentials`.
 */
const onlyServed = <V, F extends Readonly<Record<string, V>> | null | undefined>(
  source: F,
  served: readonly string[]
): F | Record<string, V> =>
  source === null || typeof source !== 'object'
    ? source
    : Object.fromEntries(
        served.filter((key) => source[key] !== undefined).map((key) => [key, source[key]])
      );

/**
 * Retire du handshake tout ce qu'aucun lecteur ne consomme — donc les créances,
 * nommées ou non. Idempotent : une seconde authentification sur la même socket
 * ne retire rien de plus.
 *
 * **Cette fonction ne JETTE jamais, et ce n'est pas une politesse.** Son unique
 * appelant est le `finally` de `handleTokenAuthentication`, que
 * `_setupSocketEvents` lance **sans `await` et sans `.catch`** : un throw y
 * deviendrait un rejet SANS ÉCOUTEUR, donc la fin du processus sous le
 * `--unhandled-rejections=throw` par défaut de Node 22 — toute la passerelle
 * tombée pour un champ absent (leçon 230). D'où la totalité de `onlyServed` :
 * un champ qui n'est pas un objet est laissé TEL QUEL, jamais remplacé.
 *
 * Et le cas n'est pas théorique : `handshake.auth` est construit depuis la
 * charge CONNECT du client, donc il est nullish quand le client n'annonce rien
 * — ce que `extractJWTToken` dit déjà par son `?.`.
 */
export function scrubHandshakeCredentials(socket: SocketWithScrubbableHandshake): void {
  const { handshake } = socket;
  handshake.auth = onlyServed(handshake.auth, HANDSHAKE_AUTH_SERVED_KEYS);
  handshake.headers = onlyServed(handshake.headers, HANDSHAKE_HEADERS_SERVED_KEYS);
  handshake.query = onlyServed(handshake.query, HANDSHAKE_QUERY_SERVED_KEYS);
}
