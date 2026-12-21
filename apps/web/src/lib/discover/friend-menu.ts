/**
 * **LE MENU DE L'APERÇU D'UN AMI** (#22495, B2) — pur : l'ordre des gestes et leurs groupes, chacun présent
 * SEULEMENT si le geste existe pour cette personne, sur ce client.
 *
 *   Voir le profil · Écrire · Appeler · Voir notre cercle
 *   ─ Itinéraire (sa position est partagée) · « Tu as la charge ? » (un Sang) · Renommer
 *   ─ Bloquer (destructif, en dernier)
 *
 * Un groupe vide ne se pose pas ; ses séparateurs non plus.
 */

export type FriendMenuItem = 'profile' | 'write' | 'call' | 'circle' | 'directions' | 'battery' | 'rename' | 'block';

const GROUPS: readonly (readonly FriendMenuItem[])[] = [['profile', 'write', 'call', 'circle'], ['directions', 'battery', 'rename'], ['block']];

export type FriendMenuAvailability = Readonly<Record<FriendMenuItem, boolean>>;

export function friendMenuOf(available: FriendMenuAvailability): readonly (readonly FriendMenuItem[])[] {
  return GROUPS.map((group) => group.filter((item) => available[item])).filter((group) => group.length > 0);
}

/** Bloquer est le seul geste destructif du menu. */
export const isDestructiveFriendMenuItem = (item: FriendMenuItem): boolean => item === 'block';
