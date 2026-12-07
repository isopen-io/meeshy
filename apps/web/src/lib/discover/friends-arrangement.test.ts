import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'bun:test';

import {
  FRIENDS_ORDER_KEYS,
  friendsOrderGroups,
  friendsOrderLetter,
  friendsOrderSections,
  orderFriends,
  resolveFriendsOrder,
  type FriendsOrderFacts,
  type FriendsOrderKey,
} from '@meeshy/shared/utils/friends-order';

import {
  FRIENDS_ORDER_MIN_ROWS,
  SHOWN_FRIENDS_ORDERS,
  choosingFriendsOrder,
  friendOrderFactsOf,
  friendsArrangementOf,
  reversingFriendsOrder,
  showsFriendsOrder,
} from './friends-arrangement';
import type { MyFriend } from './my-friends';

/**
 * LA SECTION AMIS RANGÉE (#22742, L1–L5, M1) — la loi partagée du classement, rejouée par le web sur les vecteurs du
 * dépôt (`packages/shared/design/friends/friends-order-vectors.json`, produits par la loi TS), puis ce que le web y
 * ajoute : les tris qu'il offre, les filtres, les en-têtes, la recherche.
 */

type VectorFriend = FriendsOrderFacts & { readonly id: string };

type Vectors = {
  readonly keys: readonly FriendsOrderKey[];
  readonly cases: readonly {
    readonly name: string;
    readonly locale: string;
    readonly key: FriendsOrderKey;
    readonly reversed: boolean;
    readonly friends: readonly VectorFriend[];
    readonly expected: {
      readonly order: readonly string[];
      readonly sections: string;
      readonly groups: readonly { readonly header: string | null; readonly ids: readonly string[] }[];
      readonly available: readonly FriendsOrderKey[];
    };
  }[];
  readonly letters: readonly { readonly name: string; readonly letter: string }[];
  readonly choices: readonly { readonly name: string; readonly stored: { readonly key?: unknown; readonly reversed?: unknown } | null; readonly available: readonly FriendsOrderKey[]; readonly expected: { readonly key: string; readonly reversed: boolean } }[];
};

const VECTORS: Vectors = JSON.parse(readFileSync(fileURLToPath(new URL('../../../../../packages/shared/design/friends/friends-order-vectors.json', import.meta.url)), 'utf8'));

const factsOf = (friend: VectorFriend): FriendsOrderFacts => friend;
const ids = (friends: readonly VectorFriend[]): readonly string[] => friends.map((friend) => friend.id);
const shape = (groups: readonly { readonly header: string | null; readonly items: readonly VectorFriend[] }[]) => groups.map((group) => ({ header: group.header, ids: ids(group.items) }));

describe('les vecteurs partagés du classement, rejoués par le web', () => {
  test('le fichier porte les sept tris et des cas pour chacun', () => {
    expect(VECTORS.keys).toEqual([...FRIENDS_ORDER_KEYS]);
    expect(VECTORS.cases.length).toBeGreaterThanOrEqual(FRIENDS_ORDER_KEYS.length * 2);
    for (const key of FRIENDS_ORDER_KEYS) expect({ key, cases: VECTORS.cases.filter((entry) => entry.key === key).length }).not.toEqual({ key, cases: 0 });
  });

  for (const entry of VECTORS.cases) {
    test(`la loi consommée — ${entry.name}`, () => {
      const ordered = orderFriends(entry.friends, { key: entry.key, reversed: entry.reversed, locale: entry.locale, factsOf });
      expect(ids(ordered)).toEqual([...entry.expected.order]);
      expect(friendsOrderSections(entry.key)).toBe(entry.expected.sections as ReturnType<typeof friendsOrderSections>);
      expect(shape(friendsOrderGroups(ordered, { key: entry.key, factsOf }))).toEqual(entry.expected.groups.map((group) => ({ header: group.header, ids: [...group.ids] })));
    });
  }

  for (const entry of VECTORS.cases.filter((candidate) => candidate.expected.available.includes(candidate.key))) {
    test(`la section rangée — ${entry.name}`, () => {
      const arranged = friendsArrangementOf({
        friends: entry.friends,
        offered: FRIENDS_ORDER_KEYS,
        stored: { key: entry.key, reversed: entry.reversed },
        requestedFilter: 'all',
        alone: false,
        searching: false,
        locale: entry.locale,
        factsOf,
      });
      expect(arranged.available).toEqual([...entry.expected.available]);
      expect(arranged.choice).toEqual({ key: entry.key, reversed: entry.reversed });
      expect(ids(arranged.friends)).toEqual([...entry.expected.order]);
      expect(arranged.sections).toBe(entry.expected.sections as typeof arranged.sections);
      expect(shape(arranged.groups)).toEqual(entry.expected.groups.map((group) => ({ header: group.header, ids: [...group.ids] })));
    });
  }

  test('la lettre d’en-tête d’un nom', () => {
    for (const entry of VECTORS.letters) expect({ name: entry.name, letter: friendsOrderLetter(entry.name) }).toEqual({ name: entry.name, letter: entry.letter });
  });

  test('le choix gardé, relu', () => {
    for (const entry of VECTORS.choices) expect({ name: entry.name, choice: resolveFriendsOrder(entry.stored, entry.available) }).toEqual({ name: entry.name, choice: entry.expected });
  });
});

const friend = (id: string, facts: Omit<FriendsOrderFacts, 'name'> & { readonly name?: string } = {}): VectorFriend => ({ id, name: facts.name ?? id, ...facts });

const crew: readonly VectorFriend[] = [
  friend('Zoé', { streakDays: 3, circle: 'CLOSE', online: true }),
  friend('alice', { streakDays: 12, circle: 'FRIEND', online: false, lastActiveAt: '2026-12-07T08:00:00.000Z' }),
  friend('Bob', { circle: 'BLOOD', online: true }),
  friend('Élodie', { streakDays: null, circle: 'FRIEND', online: false, lastActiveAt: '2026-12-07T09:00:00.000Z' }),
  friend('007', { circle: null }),
];

const arrange = (overrides: Partial<Parameters<typeof friendsArrangementOf<VectorFriend, (typeof SHOWN_FRIENDS_ORDERS)[number]>>[0]> = {}) =>
  friendsArrangementOf({ friends: crew, offered: SHOWN_FRIENDS_ORDERS, stored: null, requestedFilter: 'all', alone: true, searching: false, locale: 'fr', factsOf, ...overrides });

describe('le menu « Classer »', () => {
  test('ce client offre quatre tris : alphabet, série, cercle, activité récente', () => {
    expect([...SHOWN_FRIENDS_ORDERS]).toEqual(['alphabet', 'streak', 'circle', 'activity']);
    expect(arrange().available).toEqual(['alphabet', 'streak', 'circle', 'activity']);
  });

  test('un tri dont la donnée n’est servie pour aucun ami ne paraît pas', () => {
    const bare = [friend('Ana'), friend('Bo')];
    expect(arrange({ friends: bare }).available).toEqual(['alphabet']);
    expect(arrange({ friends: [friend('Ana', { streakDays: 2 }), friend('Bo')] }).available).toEqual(['alphabet', 'streak']);
  });

  test('un tri servi que ce client n’offre pas ne paraît pas', () => {
    const played = [friend('Ana', { level: 12, rank: 'voix', friendsSince: '2024-01-01T00:00:00.000Z' }), friend('Bo', { level: 3 })];
    expect(arrange({ friends: played }).available).toEqual(['alphabet']);
    expect(arrange({ friends: played, stored: { key: 'level', reversed: true } }).choice).toEqual({ key: 'alphabet', reversed: false });
  });

  test('rien de gardé : l’alphabet, dans son sens naturel', () => {
    expect(arrange().choice).toEqual({ key: 'alphabet', reversed: false });
    expect(ids(arrange().friends)).toEqual(['alice', 'Bob', 'Élodie', 'Zoé', '007']);
  });

  test('le choix gardé range, et « Inverser l’ordre » le retourne', () => {
    /* Sans série, les amis passent après les autres, par leur nom, dans les deux sens. */
    expect(ids(arrange({ stored: { key: 'streak', reversed: false } }).friends)).toEqual(['alice', 'Zoé', '007', 'Bob', 'Élodie']);
    expect(ids(arrange({ stored: { key: 'streak', reversed: true } }).friends)).toEqual(['Zoé', 'alice', '007', 'Bob', 'Élodie']);
  });

  test('un choix gardé dont la donnée n’est plus servie retombe sur l’alphabet', () => {
    const bare = [friend('Bo'), friend('Ana')];
    expect(arrange({ friends: bare, stored: { key: 'activity', reversed: true } }).choice).toEqual({ key: 'alphabet', reversed: false });
  });

  test('« Classer » se pose dès deux amis, hors recherche', () => {
    expect(FRIENDS_ORDER_MIN_ROWS).toBe(2);
    expect(showsFriendsOrder({ friends: 1, searching: false })).toBe(false);
    expect(showsFriendsOrder({ friends: 2, searching: false })).toBe(true);
    expect(showsFriendsOrder({ friends: 9, searching: true })).toBe(false);
  });

  test('toucher un autre tri le pose dans son sens naturel ; toucher le tri en vigueur ne change rien', () => {
    const current = { key: 'streak', reversed: true } as const;
    expect(choosingFriendsOrder(current, 'circle')).toEqual({ key: 'circle', reversed: false });
    expect(choosingFriendsOrder(current, 'streak')).toBe(current);
    expect(reversingFriendsOrder(current)).toEqual({ key: 'streak', reversed: false });
    expect(reversingFriendsOrder({ key: 'alphabet', reversed: false })).toEqual({ key: 'alphabet', reversed: true });
  });
});

describe('les en-têtes de la liste', () => {
  test('les lettres sous l’alphabet seulement', () => {
    const arranged = arrange();
    expect(arranged.sections).toBe('letters');
    expect(shape(arranged.groups)).toEqual([
      { header: 'A', ids: ['alice'] },
      { header: 'B', ids: ['Bob'] },
      { header: 'E', ids: ['Élodie'] },
      { header: 'Z', ids: ['Zoé'] },
      { header: '#', ids: ['007'] },
    ]);
  });

  test('un en-tête par cercle sous le tri Cercle, les amis sans cercle servi à la suite, sans en-tête', () => {
    const arranged = arrange({ stored: { key: 'circle' } });
    expect(arranged.sections).toBe('circles');
    expect(shape(arranged.groups)).toEqual([
      { header: 'BLOOD', ids: ['Bob'] },
      { header: 'CLOSE', ids: ['Zoé'] },
      { header: 'FRIEND', ids: ['alice', 'Élodie'] },
      { header: null, ids: ['007'] },
    ]);
  });

  test('aucun en-tête sous la série ni sous l’activité récente', () => {
    for (const key of ['streak', 'activity'] as const) {
      const arranged = arrange({ stored: { key } });
      expect(arranged.sections).toBe('none');
      expect(arranged.groups.map((group) => group.header)).toEqual([null]);
    }
    expect(ids(arrange({ stored: { key: 'activity' } }).friends)).toEqual(['Bob', 'Zoé', 'Élodie', 'alice', '007']);
  });
});

describe('les filtres et le tri se combinent', () => {
  test('la rangée de filtres ne se pose que lorsque la section Amis est seule à l’écran', () => {
    expect(arrange({ alone: false }).chips).toEqual([]);
    expect(arrange().chips.map((chip) => [chip.filter, chip.count])).toEqual([
      ['all', null],
      ['BLOOD', 1],
      ['CLOSE', 1],
      ['FRIEND', 2],
      ['online', 2],
    ]);
  });

  test('le filtre retient, le tri range ce qui reste', () => {
    const arranged = arrange({ requestedFilter: 'FRIEND', stored: { key: 'streak' } });
    expect(arranged.filter).toBe('FRIEND');
    expect(ids(arranged.friends)).toEqual(['alice', 'Élodie']);
    expect(ids(arrange({ requestedFilter: 'online', stored: { key: 'alphabet', reversed: true } }).friends)).toEqual(['Zoé', 'Bob']);
  });

  test('les comptes des puces ne changent pas avec le filtre en vigueur', () => {
    expect(arrange({ requestedFilter: 'BLOOD' }).chips).toEqual(arrange().chips);
  });

  test('un filtre dont la puce a disparu, ou demandé quand la section n’est pas seule, retombe sur « Tous »', () => {
    expect(arrange({ requestedFilter: 'ACQUAINTANCE' }).filter).toBe('all');
    const shared = arrange({ requestedFilter: 'FRIEND', alone: false });
    expect(shared.filter).toBe('all');
    expect(shared.friends).toHaveLength(crew.length);
  });
});

describe('pendant une recherche, l’ordre de la recherche reste', () => {
  test('ni tri, ni filtre, ni en-tête : la liste remise, telle quelle', () => {
    const found = [crew[0], crew[3]].filter((entry): entry is VectorFriend => entry !== undefined);
    const arranged = arrange({ friends: found, searching: true, stored: { key: 'streak', reversed: true }, requestedFilter: 'FRIEND' });
    expect(arranged.friends).toBe(found);
    expect(arranged.chips).toEqual([]);
    expect(arranged.filter).toBe('all');
    expect(arranged.sections).toBe('none');
    expect(shape(arranged.groups)).toEqual([{ header: null, ids: ['Zoé', 'Élodie'] }]);
    expect(arrange({ friends: [], searching: true }).groups).toEqual([]);
  });
});

describe('ce que le web sait d’un ami', () => {
  const person = { id: 'u1', username: 'lea', displayName: 'Léa Martin', avatar: null, contactName: 'Ma Léa' };
  const base: MyFriend = { person, level: 'CLOSE' };

  test('le nom affiché, la flamme, le cercle, la présence vivante', () => {
    expect(friendOrderFactsOf({ friend: base, flameDays: 7, presence: 'online', lastActiveAt: '2026-12-07T09:58:00.000Z' })).toEqual({
      name: 'Ma Léa',
      streakDays: 7,
      circle: 'CLOSE',
      online: true,
      lastActiveAt: '2026-12-07T09:58:00.000Z',
    });
  });

  test('« en pause » et « hors ligne » ne sont pas en ligne ; rien de servi reste absent', () => {
    const away = friendOrderFactsOf({ friend: { person: { ...person, contactName: null }, level: null }, flameDays: null, presence: 'away', lastActiveAt: null });
    expect(away).toEqual({ name: 'Léa Martin', streakDays: null, circle: null, online: false, lastActiveAt: null });
    expect(friendOrderFactsOf({ friend: { person: { ...person, contactName: null, displayName: null }, level: null }, flameDays: null, presence: 'offline', lastActiveAt: null }).name).toBe('lea');
    expect(friendOrderFactsOf({ friend: { person: { ...person, contactName: null, displayName: null, username: '' }, level: null }, flameDays: null, presence: 'offline', lastActiveAt: null }).name).toBe('');
  });
});
