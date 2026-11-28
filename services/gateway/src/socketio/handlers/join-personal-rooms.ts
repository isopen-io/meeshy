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
 * - `ROOMS.user(clé)` décide des EXCLUSIONS. `exceptSeparated` porte sur elle
 *   (#20338, #20711) : c'est par ce nom de room qu'une diffusion RETIRE d'un
 *   coup toutes les adresses d'un lecteur séparé. Une socket qui n'y est pas
 *   n'est retirée par RIEN — ni `separated`, ni `companionSilenced` — et
 *   reçoit, depuis la room du post où `post:join` l'a mise, la charge COMMUNE,
 *   contenu du compagnon bloqué compris. (Le littéral `ROOMS.post` ne s'écrit
 *   pas ici avec sa parenthèse : le cliquet de #20430 le relève sur la source
 *   BRUTE, commentaires compris.)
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
 * ─── LE RÉESSAI ────────────────────────────────────────────────────────────
 *
 * Même borne que la porte des conversations, et la constante est PARTAGÉE
 * plutôt que recopiée : deux bornes jumelles divergent au premier lot qui
 * touche l'une. Un refus transitoire de l'adaptateur ne doit pas coûter une
 * reconnexion — et l'arbitrage fail-closed de l'appelant n'est tenable que
 * parce que le réessai absorbe le cas fréquent.
 */
export async function joinPersonalRoomsWithRetry(
  socket: Socket,
  options: { readonly personalRoomKey: string; readonly withFeedRoom: boolean },
): Promise<PersonalRoomsVerdict> {
  // Une clé VIDE ne se joint pas, elle se refuse. `ROOMS.user('')` rend
  // `'user:'` — le PRÉFIXE même dont `separatedCompanionSpectators` dérive
  // l'identité d'un lecteur depuis ses rooms : une socket admise dans cette
  // room-là porterait un lecteur d'identifiant vide. Fail-closed, et le refus
  // de l'appelant s'en charge sans ligne de plus.
  if (options.personalRoomKey === '') {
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
