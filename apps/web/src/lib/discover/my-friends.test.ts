import { describe, expect, test } from 'bun:test';

import type { RelationLevel } from '@meeshy/shared/types/relation';

import type { FriendRequestRecord, PersonSummary } from '@/lib/api/friend-requests';
import type { RelationLink } from '@/lib/api/relations';

import { friendOf, isFriendsSearch, matchingFriends, myFriendsBodyOf, myFriendsOf, presenceWordOf } from './my-friends';

/**
 * « MES AMIS » (#21589) — la règle de la liste : qui, dans quel ordre, à quel
 * niveau, ce que la recherche garde, ce que la présence dit, et l'état peint.
 */

const ME = 'u-me';

const person = (id: string, overrides: Partial<PersonSummary> = {}): PersonSummary => ({ id, username: id.replace('u-', ''), displayName: null, avatar: null, ...overrides });

const accepted = (params: { readonly id: string; readonly sender: PersonSummary; readonly receiver: PersonSummary }): FriendRequestRecord => ({
  id: params.id,
  senderId: params.sender.id,
  receiverId: params.receiver.id,
  status: 'accepted',
  message: null,
  createdAt: '2026-12-01T10:00:00.000Z',
  sender: params.sender,
  receiver: params.receiver,
});

const link = (userId: string, effectiveLevel: RelationLevel): RelationLink => ({
  userId,
  effectiveLevel,
  grantedByMe: effectiveLevel,
  since: null,
  progress: { activeWeeks: 0, needed: null, missing: [] },
  eligibleFor: null,
});

const me = person(ME, { displayName: 'Moi' });
const lina = person('u-lina', { displayName: 'Lina Haddad' });
const bruno = person('u-bruno', { displayName: 'bruno' });
const ana = person('u-ana', { displayName: 'Zoé', contactName: 'Ana du club' });

describe('qui est dans « Mes amis »', () => {
  test('l’autre partie de chaque demande acceptée, quel qu’en soit le sens', () => {
    expect(friendOf(accepted({ id: 'r1', sender: me, receiver: lina }), ME)).toEqual(lina);
    expect(friendOf(accepted({ id: 'r2', sender: lina, receiver: me }), ME)).toEqual(lina);
    expect(friendOf(accepted({ id: 'r3', sender: lina, receiver: bruno }), ME)).toBeNull();
    expect(friendOf(accepted({ id: 'r4', sender: lina, receiver: me }), null)).toBeNull();
  });

  test('une personne, une ligne, triées par le nom affiché (le nom donné d’abord)', () => {
    const friends = myFriendsOf({
      viewerId: ME,
      accepted: [
        accepted({ id: 'r1', sender: me, receiver: lina }),
        accepted({ id: 'r2', sender: bruno, receiver: me }),
        accepted({ id: 'r3', sender: ana, receiver: me }),
        accepted({ id: 'r4', sender: lina, receiver: me }),
      ],
      links: [],
    });
    expect(friends.map((friend) => friend.person.id)).toEqual(['u-ana', 'u-bruno', 'u-lina']);
  });

  test('le niveau est celui que le lien sert ; sans lien listé, aucun', () => {
    const friends = myFriendsOf({
      viewerId: ME,
      accepted: [accepted({ id: 'r1', sender: me, receiver: lina }), accepted({ id: 'r2', sender: bruno, receiver: me }), accepted({ id: 'r3', sender: ana, receiver: me })],
      links: [link('u-lina', 'CLOSE'), link('u-ana', 'PUBLIC')],
    });
    expect(friends.map((friend) => [friend.person.id, friend.level])).toEqual([
      ['u-ana', null],
      ['u-bruno', null],
      ['u-lina', 'CLOSE'],
    ]);
  });

  test('une charge sans personne décodée ne fabrique pas de ligne', () => {
    const broken: FriendRequestRecord = { ...accepted({ id: 'r1', sender: me, receiver: lina }), receiver: null };
    expect(myFriendsOf({ viewerId: ME, accepted: [broken], links: [] })).toEqual([]);
  });
});

describe('la recherche filtre sur place', () => {
  const friends = myFriendsOf({
    viewerId: ME,
    accepted: [accepted({ id: 'r1', sender: me, receiver: lina }), accepted({ id: 'r2', sender: bruno, receiver: me }), accepted({ id: 'r3', sender: ana, receiver: me })],
    links: [],
  });

  test('sous deux caractères, tout reste', () => {
    expect(isFriendsSearch(' l ')).toBe(false);
    expect(matchingFriends(friends, 'l')).toEqual(friends);
  });

  test('nom de profil, nom donné et pseudo, sans casse', () => {
    expect(isFriendsSearch('li')).toBe(true);
    expect(matchingFriends(friends, 'HADD').map((f) => f.person.id)).toEqual(['u-lina']);
    expect(matchingFriends(friends, 'club').map((f) => f.person.id)).toEqual(['u-ana']);
    expect(matchingFriends(friends, 'zo').map((f) => f.person.id)).toEqual(['u-ana']);
    expect(matchingFriends(friends, 'brun').map((f) => f.person.id)).toEqual(['u-bruno']);
    expect(matchingFriends(friends, 'xyz')).toEqual([]);
  });
});

describe('la présence se dit, elle ne trie pas', () => {
  test('en ligne, actif il y a peu, puis rien', () => {
    expect(presenceWordOf('online')).toBe('online');
    expect(presenceWordOf('away')).toBe('recent');
    expect(presenceWordOf('idle')).toBe('recent');
    expect(presenceWordOf('offline')).toBeNull();
  });
});

describe('ce que l’écran peint', () => {
  test('avant la première page : l’état froid', () => {
    expect(myFriendsBodyOf({ cold: 'loading', total: 0, shown: 0 })).toBe('loading');
    expect(myFriendsBodyOf({ cold: 'error', total: 0, shown: 0 })).toBe('error');
    expect(myFriendsBodyOf({ cold: 'offline', total: 0, shown: 0 })).toBe('offline');
  });

  test('cache d’abord : vide, sans réponse, ou la liste', () => {
    expect(myFriendsBodyOf({ cold: 'ready', total: 0, shown: 0 })).toBe('empty');
    expect(myFriendsBodyOf({ cold: 'ready', total: 3, shown: 0 })).toBe('noMatch');
    expect(myFriendsBodyOf({ cold: 'ready', total: 3, shown: 2 })).toBe('list');
  });
});
