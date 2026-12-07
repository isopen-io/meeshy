import { describe, expect, test } from 'bun:test';

import { friendMenuOf, isDestructiveFriendMenuItem, type FriendMenuAvailability } from './friend-menu';

/** Le menu de l'aperçu d'un ami (#22495, B2) : l'ordre, et chaque geste seulement s'il existe. */

const every: FriendMenuAvailability = { profile: true, write: true, call: true, circle: true, directions: true, battery: true, rename: true, block: true };

describe('le menu de l’aperçu', () => {
  test('tous les gestes : trois groupes, dans l’ordre de la maquette', () => {
    expect(friendMenuOf(every)).toEqual([['profile', 'write', 'call', 'circle'], ['directions', 'battery', 'rename'], ['block']]);
  });

  test('sans position partagée, pas d’itinéraire ; hors Sang, pas de batterie', () => {
    expect(friendMenuOf({ ...every, directions: false, battery: false })).toEqual([['profile', 'write', 'call', 'circle'], ['rename'], ['block']]);
  });

  test('un groupe vide ne se pose pas', () => {
    expect(friendMenuOf({ ...every, directions: false, battery: false, rename: false })).toEqual([['profile', 'write', 'call', 'circle'], ['block']]);
  });

  test('Bloquer seul est destructif', () => {
    expect(isDestructiveFriendMenuItem('block')).toBe(true);
    expect(isDestructiveFriendMenuItem('rename')).toBe(false);
  });
});
