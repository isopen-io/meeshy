import type { MeeshySocket as Socket } from '../typed-socket';
import { ROOMS } from '@meeshy/shared/types/socketio-events';

/**
 * L'AUDIENCE D'UNE ANNONCE DE POSITION — le salon moins les pairs bloqués.
 *
 * Extraite de `LocationHandler` par #23711 (budget de taille), et elle n'a
 * jamais eu besoin de `this` : ses deux fonctions ne lisent que la socket du
 * partageur et l'ensemble d'exclusion que le filtre d'annonce a composé.
 */

/**
 * Les ROOMS PERSONNELLES des comptes à exclure — O(|bloqués|), comme chez les
 * jumeaux. **#21081 — c'étaient leurs `socket.id`** (en-tête de
 * `LocationHandler`, § « ce que cet invariant couvre »).
 *
 * La substitution ne change RIEN à un nœud unique : le doc-comment de
 * `getBlockRelatedUserIds` dit déjà qu'« un id de cet ensemble qui ne possède
 * aucune socket n'apporte rien », et c'est aussi vrai d'une room vide. Ce qui
 * change est que chaque nœud résout la room CHEZ LUI.
 */
export function liveLocationPersonalRooms(userIds: ReadonlySet<string>): string[] {
  if (userIds.size === 0) return [];
  return [...userIds].map(id => ROOMS.user(id));
}

/**
 * Le salon MOINS les pairs bloqués, depuis le socket du partageur — qui
 * s'exclut déjà lui-même.
 *
 * L'UNIQUE composeur d'exclusion de la famille, et il n'a que deux appelants :
 * `started` et `updated`, les deux ANNONCES. Il n'existe pas de jumeau côté
 * serveur (`io.to(...)`) parce qu'aucune rétractation ne se filtre (#16745), et
 * que les rétractations sont les seules émissions que ce handler fait depuis le
 * serveur plutôt que depuis le socket du partageur.
 *
 * La forme conditionnelle est celle du voisin (`StatusHandler._typingAudienceVerdict`
 * et ses deux sites d'émission) et elle n'est pas cosmétique : sans blocage —
 * le cas de la quasi-totalité des partages — la chaîne d'émission est
 * EXACTEMENT celle d'avant #16745, donc aucune diffusion nominale ne change de
 * forme.
 */
export function liveLocationAudienceFrom(socket: Socket, room: string, hidden: ReadonlySet<string>) {
  const excluded = liveLocationPersonalRooms(hidden);
  return excluded.length > 0 ? socket.to(room).except(excluded) : socket.to(room);
}
