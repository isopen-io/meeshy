import type { Socket } from 'socket.io';
import { ROOMS } from '@meeshy/shared/types/socketio-events';

import { JOIN_RETRY_ATTEMPTS } from './join-user-conversations';

/**
 * Ce qu'une jonction de room a fait, dit en TROIS états et non en deux
 * (#20817).
 *
 * `'not-requested'` existe parce que la porte INVITÉE ne demande pas de room
 * de fil : un booléen `false` la ferait passer pour échouée — donc ferait
 * refuser tout invité — et un booléen `true` affirmerait une jonction qui n'a
 * pas eu lieu. C'est le `[]` contre `undefined` de `joinUserConversations`
 * (#16687) rejoué sur une room : les deux formes se lisent pareil au site
 * d'appel et ne disent pas la même chose.
 */
export type RoomJoinOutcome = 'joined' | 'failed' | 'not-requested';

/**
 * Le code du refus que les deux portes servent quand la room `user:` reste
 * injoignable (#20817).
 *
 * Il vit ICI, avec l'unité qui rend le verdict, et non dans `AUTH_ERROR_CODES`
 * — ceux-là nomment des refus 401, c'est-à-dire des CRÉANCES refusées. Celui-ci
 * dit l'inverse : la créance est bonne, c'est le transport qui n'a pas pu
 * s'armer. Aucun client ne branche dessus aujourd'hui (mesuré : les trois ne
 * traitent que `ACCOUNT_DELETED`, `UPGRADE_REQUIRED`, `SHARE_LINK_EXPIRED` et
 * `GUEST_ACCESS_REVOKED`), et c'est voulu : un code inconnu est INERTE — il
 * n'ordonne ni purge ni déconnexion de compte — et reste branchable le jour où
 * un client veut distinguer ce refus d'une coupure réseau.
 */
export const ROOMS_UNAVAILABLE = 'ROOMS_UNAVAILABLE';

/**
 * **LES DEUX ROOMS PERSONNELLES NE SE VALENT PAS, ET LE VERDICT LES SÉPARE.**
 *
 * - `ROOMS.user(clé)` décide des EXCLUSIONS, et pas seulement de celles des
 *   compagnons d'un post : `except(ROOMS.user(…))` gouverne aussi les lecteurs
 *   BLOQUÉS d'un `message:new` (`messageNewEmission.ts`), les scellés et
 *   bloqués d'une édition (`editedAudience.ts`) et `flooredAudience.ts`, en
 *   plus de `exceptSeparated` (#20338, #20711). C'est par ce nom de room
 *   qu'une diffusion RETIRE d'un coup toutes les adresses d'un lecteur. Une
 *   socket qui n'y est pas n'est retirée par RIEN, et reçoit depuis la room du
 *   post où `post:join` l'a mise la charge COMMUNE — contenu du compagnon
 *   bloqué compris — comme elle recevrait les messages d'un expéditeur bloqué.
 *   (Le littéral `ROOMS.post` ne s'écrit pas ici avec sa parenthèse : le
 *   cliquet de #20430 le relève sur la source BRUTE, commentaires compris.)
 * - `ROOMS.feed(clé)` est une adresse de LIVRAISON du fil social, et rien de
 *   plus : aucune exclusion ne s'y ancre (mesuré — les `separated` sont
 *   composés par `ROOMS.user`, `separatedRooms.ts`).
 *
 * D'où deux sorts opposés chez l'appelant, écrits là où il décide.
 */
export type PersonalRoomsVerdict = {
  readonly personalRoom: 'joined' | 'failed';
  readonly feedRoom: RoomJoinOutcome;
};

/**
 * Rejoint les rooms personnelles d'une socket et REND ce qu'il en est de
 * chacune.
 *
 * ─── POURQUOI CE MODULE EXISTE (#20817) ────────────────────────────────────
 *
 * Les deux gates d'`AuthHandler` enveloppaient leur jonction d'un `try/catch`
 * autour de `Promise.allSettled`. **`allSettled` ne rejette jamais** : un
 * `socket.join` refusé est « settled as rejected », son issue est jetée, le
 * `catch` ne peut pas se déclencher et le `logger.error` qu'il porte ne sort
 * jamais. La socket était ensuite inscrite comme connectée, sans sa room
 * d'exclusion et sans la moindre trace.
 *
 * La réparation n'est pas de remplacer `allSettled` par `all` — un `feed:`
 * échoué emporterait alors la jonction de la room `user:`, qui est la seule
 * qui décide d'une fuite — mais de LIRE les `PromiseSettledResult`, room par
 * room. Les deux rooms sont donc jointes ENSEMBLE (un aller-retour
 * d'adaptateur, pas deux) et jugées SÉPARÉMENT.
 *
 * ─── CE QUE CE LOT DURCIT, ET CE QU'IL NE RÉPARE PAS (mesuré) ──────────────
 *
 * **`socket.join()` ne peut pas rejeter avec les adaptateurs de ce dépôt**, et
 * il faut le dire : `Socket.join` délègue à `Adapter.addAll`, qui est
 * SYNCHRONE, ne rend rien et ne lève pas (`socket.io-adapter`, in-memory) ; et
 * `@socket.io/redis-adapter` n'override pas `addAll` — il n'utilise Redis que
 * pour le pub/sub de diffusion. Le défaut décrit ci-dessus est donc une
 * propriété exacte du CODE et **pas un incident atteignable en production** :
 * ce module est un durcissement préventif, pour un adaptateur futur
 * (multi-nœuds, `redis-streams`), pas la fermeture d'une fuite vécue.
 *
 * L'issue #20817 supposait l'inverse (« sous l'adaptateur Redis, il peut
 * échouer ») ; c'est sa prémisse de MÉCANISME qui est fausse, pas son constat
 * de code. Et le vrai mode de panne d'un `addAll` asynchrone ne serait pas une
 * socket sans room : `Socket._onconnect` appelle `this.join(this.id)` sans
 * `await` ni `.catch`, donc un rejet y tuerait le process (leçon 230) AVANT
 * qu'`AuthHandler` ait l'occasion de refuser.
 *
 * ─── LE RÉESSAI ────────────────────────────────────────────────────────────
 *
 * Même borne que la porte des conversations, et la constante est PARTAGÉE
 * plutôt que recopiée : deux bornes jumelles divergent au premier lot qui
 * touche l'une.
 *
 * **Il est SANS DÉLAI** (trois tentatives consécutives, hérité de
 * `joinConversationRoomsWithRetry`), donc il n'absorbe pas un refus
 * transitoire de quelques millisecondes — la première rédaction de ce
 * doc-comment affirmait qu'il « absorbe le cas fréquent », ce que rien
 * n'étaye. Il ne couvre qu'un refus qui cesse d'un appel à l'autre.
 */
export async function joinPersonalRoomsWithRetry(
  socket: Socket,
  options: { readonly personalRoomKey: string; readonly withFeedRoom: boolean },
): Promise<PersonalRoomsVerdict> {
  // Une clé VIDE ou absente ne se joint pas, elle se refuse. `ROOMS.user('')`
  // rend `'user:'` et `ROOMS.user(undefined)` rend `'user:undefined'` — une
  // room PARTAGÉE par toutes les sockets dans ce cas, donc une diffusion
  // croisée. Les deux portes tirent leur clé d'un `select` Prisma, et le type
  // la dit `string` : le cas est inatteignable, c'est un piège qu'on désarme.
  // La garde est ÉLARGIE à la forme falsy, parce que l'ancien code la portait
  // (`if (user.id && typeof user.id === 'string')`) et que la rétrécir à
  // `=== ''` aurait perdu `undefined` pour économiser un `if`.
  if (!options.personalRoomKey) {
    return {
      personalRoom: 'failed',
      feedRoom: options.withFeedRoom ? 'failed' : 'not-requested',
    };
  }

  const maxAttempts = 1 + JOIN_RETRY_ATTEMPTS;
  const rooms = [
    { room: ROOMS.user(options.personalRoomKey), kind: 'personal' as const },
    ...(options.withFeedRoom
      ? [{ room: ROOMS.feed(options.personalRoomKey), kind: 'feed' as const }]
      : []),
  ];

  let pending = rooms;
  for (let attempt = 1; attempt <= maxAttempts && pending.length > 0; attempt++) {
    const results = await Promise.allSettled(pending.map(({ room }) => socket.join(room)));
    pending = pending.filter((_, i) => results[i].status === 'rejected');
  }

  const failed = new Set(pending.map(({ kind }) => kind));
  return {
    personalRoom: failed.has('personal') ? 'failed' : 'joined',
    feedRoom: options.withFeedRoom ? (failed.has('feed') ? 'failed' : 'joined') : 'not-requested',
  };
}
