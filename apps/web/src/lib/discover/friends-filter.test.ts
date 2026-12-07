import { describe, expect, test } from 'bun:test';

import { applyFriendsFilter, friendsFilterChips, resolveFriendsFilter, type FriendsFilterFacts } from './friends-filter';

/**
 * LES FILTRES DE LA SECTION AMIS (#22742, M1) — Tous · Sang n · Proches n · Amis n · Connaissances n · En ligne n,
 * seules les puces non vides, avec leur compte.
 */

type Friend = FriendsFilterFacts & { readonly id: string };

const factsOf = (friend: Friend): FriendsFilterFacts => friend;

const friends: readonly Friend[] = [
  { id: 'ana', circle: 'FRIEND', online: true },
  { id: 'bob', circle: 'BLOOD', online: false },
  { id: 'cy', circle: 'FRIEND', online: null },
  { id: 'dee', circle: null, online: true },
  { id: 'eve', circle: 'CLOSE' },
];

describe('les puces de filtre', () => {
  test('« Tous », puis les cercles qui comptent des amis du plus proche au moins proche, puis « En ligne »', () => {
    expect(friendsFilterChips(friends, factsOf)).toEqual([
      { filter: 'all', count: null },
      { filter: 'BLOOD', count: 1 },
      { filter: 'CLOSE', count: 1 },
      { filter: 'FRIEND', count: 2 },
      { filter: 'online', count: 2 },
    ]);
  });

  test('une puce vide ne paraît pas', () => {
    const chips = friendsFilterChips(friends, factsOf).map((chip) => chip.filter);
    expect(chips).not.toContain('ACQUAINTANCE');
  });

  test('sans cercle servi ni personne en ligne, aucune puce : la rangée ne se pose pas', () => {
    expect(friendsFilterChips([{ id: 'x' }, { id: 'y', circle: null, online: false }] as readonly Friend[], factsOf)).toEqual([]);
    expect(friendsFilterChips([], factsOf)).toEqual([]);
  });

  test('un cercle inconnu de la loi ne fait pas de puce', () => {
    expect(friendsFilterChips([{ id: 'x', circle: 'MOI' }] as readonly Friend[], factsOf)).toEqual([]);
  });
});

describe('le filtre en vigueur', () => {
  const chips = friendsFilterChips(friends, factsOf);

  test('celui demandé si sa puce paraît encore', () => {
    expect(resolveFriendsFilter('FRIEND', chips)).toBe('FRIEND');
    expect(resolveFriendsFilter('online', chips)).toBe('online');
  });

  test('« Tous » quand la puce a disparu, ou sans rangée', () => {
    expect(resolveFriendsFilter('ACQUAINTANCE', chips)).toBe('all');
    expect(resolveFriendsFilter('BLOOD', [])).toBe('all');
  });
});

describe('ce que le filtre retient', () => {
  const ids = (list: readonly Friend[]): readonly string[] => list.map((friend) => friend.id);

  test('« Tous » rend la liste remise', () => {
    expect(applyFriendsFilter('all', friends, factsOf)).toBe(friends);
  });

  test('un cercle retient ses amis, dans l’ordre remis', () => {
    expect(ids(applyFriendsFilter('FRIEND', friends, factsOf))).toEqual(['ana', 'cy']);
    expect(ids(applyFriendsFilter('ACQUAINTANCE', friends, factsOf))).toEqual([]);
  });

  test('« En ligne » ne retient que ceux dont la présence servie dit en ligne', () => {
    expect(ids(applyFriendsFilter('online', friends, factsOf))).toEqual(['ana', 'dee']);
  });
});
