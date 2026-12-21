/**
 * LE CLASSEMENT DE MES AMIS (#22743) — la loi pure et ses vecteurs partagés
 * (`packages/shared/design/friends/friends-order-vectors.json`), PRODUITS par la loi TS et rejoués par
 * iOS, Android et le web. Sur divergence, le TS a raison.
 *
 * Régénération voulue : `UPDATE_FRIENDS_VECTORS=1 npx vitest run __tests__/friends-order.test.ts`.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  FRIENDS_ORDER_CIRCLES,
  FRIENDS_ORDER_DEFAULT,
  FRIENDS_ORDER_DEFAULT_CHOICE,
  FRIENDS_ORDER_KEYS,
  FRIENDS_ORDER_OTHER_LETTER,
  FRIENDS_ORDER_RANKS,
  availableFriendsOrders,
  friendsOrderGroups,
  friendsOrderHasDatum,
  friendsOrderLetter,
  friendsOrderSections,
  isFriendsOrderKey,
  orderFriends,
  resolveFriendsOrder,
  type FriendsOrderFacts,
  type FriendsOrderKey,
} from '../utils/friends-order';

const FILE = join(__dirname, '../design/friends/friends-order-vectors.json');

type Friend = FriendsOrderFacts & { readonly id: string };

const factsOf = (friend: Friend): FriendsOrderFacts => friend;

const ids = (friends: readonly Friend[]): string[] => friends.map((friend) => friend.id);

const order = (friends: readonly Friend[], key: FriendsOrderKey, reversed = false, locale = 'fr'): string[] =>
  ids(orderFriends(friends, { key, reversed, locale, factsOf }));

describe('l’ordre alphabétique', () => {
  const friends: Friend[] = [
    { id: 'zoe', name: 'Zoé' },
    { id: 'elodie', name: 'Élodie' },
    { id: 'emma', name: 'emma' },
    { id: 'alice', name: 'Alice' },
    { id: 'eric', name: 'Eric' },
  ];

  it('range de A à Z, accents et casse repliés', () => {
    expect(order(friends, 'alphabet')).toEqual(['alice', 'elodie', 'emma', 'eric', 'zoe']);
  });

  it('se retourne de Z à A', () => {
    expect(order(friends, 'alphabet', true)).toEqual(['zoe', 'eric', 'emma', 'elodie', 'alice']);
  });

  it('lit les nombres comme des nombres', () => {
    const jeans: Friend[] = [
      { id: 'j10', name: 'Jean 10' },
      { id: 'j2', name: 'Jean 2' },
    ];
    expect(order(jeans, 'alphabet')).toEqual(['j2', 'j10']);
  });

  it('garde l’ordre servi entre deux homonymes, dans les deux sens', () => {
    const bobs: Friend[] = [
      { id: 'bob-1', name: 'Bob' },
      { id: 'bob-2', name: 'bob' },
      { id: 'bob-3', name: 'BOB' },
    ];
    expect(order(bobs, 'alphabet')).toEqual(['bob-1', 'bob-2', 'bob-3']);
    expect(order(bobs, 'alphabet', true)).toEqual(['bob-1', 'bob-2', 'bob-3']);
  });

  it('passe après les lettres ce qui se range sous « # », dans les deux sens', () => {
    const mixed: Friend[] = [
      { id: 'digit', name: '42 Max' },
      { id: 'empty', name: '   ' },
      { id: 'bea', name: 'Béa' },
      { id: 'arabic', name: 'أحمد' },
      { id: 'ana', name: 'Ana' },
    ];
    expect(order(mixed, 'alphabet').slice(0, 2)).toEqual(['ana', 'bea']);
    expect(order(mixed, 'alphabet', true).slice(0, 2)).toEqual(['bea', 'ana']);
    expect(new Set(order(mixed, 'alphabet').slice(2))).toEqual(new Set(['digit', 'empty', 'arabic']));
    expect(order(mixed, 'alphabet').slice(2)).toEqual(order(mixed, 'alphabet', true).slice(2));
  });

  it('range la lettre avant la langue : un en-tête ne paraît qu’une fois, même en suédois où Å suit Z', () => {
    const swedes: Friend[] = [
      { id: 'zlatan', name: 'Zlatan' },
      { id: 'asa', name: 'Åsa' },
      { id: 'bo', name: 'Bo' },
    ];
    expect(order(swedes, 'alphabet', false, 'sv')).toEqual(['asa', 'bo', 'zlatan']);
  });

  it('ne modifie pas la liste remise', () => {
    const before = ids(friends);
    orderFriends(friends, { key: 'alphabet', locale: 'fr', factsOf });
    expect(ids(friends)).toEqual(before);
  });
});

describe('la lettre d’un nom', () => {
  it('replie les accents, les ligatures et la casse', () => {
    expect(friendsOrderLetter('Élodie')).toBe('E');
    expect(friendsOrderLetter('  zoé')).toBe('Z');
    expect(friendsOrderLetter('Œdipe')).toBe('O');
    expect(friendsOrderLetter('Ælfred')).toBe('A');
    expect(friendsOrderLetter('Ñandú')).toBe('N');
    expect(friendsOrderLetter('ça va')).toBe('C');
  });

  it('range sous « # » un chiffre, un signe, un émoji, une autre écriture et un nom vide', () => {
    for (const name of ['42 Max', '_sam', '🎉 Léa', 'أحمد', '山田', 'Дмитрий', '', '   ']) {
      expect(friendsOrderLetter(name)).toBe(FRIENDS_ORDER_OTHER_LETTER);
    }
  });
});

describe('les tris par donnée', () => {
  it('flamme : les séries les plus longues d’abord, sans série en dernier', () => {
    const friends: Friend[] = [
      { id: 'none', name: 'Aline', streakDays: 0 },
      { id: 'short', name: 'Bruno', streakDays: 3 },
      { id: 'long', name: 'Chloé', streakDays: 40 },
      { id: 'absent', name: 'Abel' },
    ];
    expect(order(friends, 'streak')).toEqual(['long', 'short', 'absent', 'none']);
    expect(order(friends, 'streak', true)).toEqual(['short', 'long', 'absent', 'none']);
  });

  it('niveau : les plus hauts d’abord, le nom départage', () => {
    const friends: Friend[] = [
      { id: 'zed', name: 'Zed', level: 12 },
      { id: 'amy', name: 'Amy', level: 12 },
      { id: 'top', name: 'Milo', level: 30 },
      { id: 'hidden', name: 'Abby', level: null },
      { id: 'broken', name: 'Aaron', level: Number.NaN },
    ];
    expect(order(friends, 'level')).toEqual(['top', 'amy', 'zed', 'broken', 'hidden']);
    expect(order(friends, 'level', true)).toEqual(['amy', 'zed', 'top', 'broken', 'hidden']);
  });

  it('rang : le rang, puis la division (I au-dessus de V), puis la Gloire ; le Mythe au sommet', () => {
    const friends: Friend[] = [
      { id: 'voix-3', name: 'Ugo', rank: 'voix', division: 3, glory: 9000 },
      { id: 'voix-1', name: 'Tess', rank: 'voix', division: 1, glory: 14000 },
      { id: 'mythe', name: 'Yan', rank: 'mythe', division: null, glory: 1_200_000 },
      { id: 'echo-5', name: 'Rita', rank: 'echo', division: 5, glory: 2100 },
      { id: 'voix-3-rich', name: 'Val', rank: 'voix', division: 3, glory: 9500 },
      { id: 'voix-3-secret', name: 'Adam', rank: 'voix', division: 3 },
      { id: 'unknown', name: 'Abel', rank: 'inconnu', division: 1, glory: 5 },
      { id: 'unranked', name: 'Zack' },
    ];
    expect(order(friends, 'rank')).toEqual(['mythe', 'voix-1', 'voix-3-rich', 'voix-3', 'voix-3-secret', 'echo-5', 'unknown', 'unranked']);
    expect(order(friends, 'rank', true)).toEqual(['echo-5', 'voix-3', 'voix-3-rich', 'voix-3-secret', 'voix-1', 'mythe', 'unknown', 'unranked']);
  });

  it('rang : deux amis sans Gloire servie se départagent par le nom', () => {
    const friends: Friend[] = [
      { id: 'b', name: 'Basile', rank: 'echo', division: 2 },
      { id: 'a', name: 'Anouk', rank: 'echo', division: 2 },
    ];
    expect(order(friends, 'rank')).toEqual(['a', 'b']);
  });

  it('ancienneté : l’amitié la plus ancienne d’abord', () => {
    const friends: Friend[] = [
      { id: 'new', name: 'Ada', friendsSince: '2026-11-20T10:00:00.000Z' },
      { id: 'old', name: 'Zia', friendsSince: '2021-03-02T08:00:00.000Z' },
      { id: 'broken', name: 'Bea', friendsSince: 'hier' },
      { id: 'absent', name: 'Cid' },
    ];
    expect(order(friends, 'seniority')).toEqual(['old', 'new', 'broken', 'absent']);
    expect(order(friends, 'seniority', true)).toEqual(['new', 'old', 'broken', 'absent']);
  });

  it('cercle : Sang, Proche, Ami, Connaissance ; un cercle inconnu en dernier', () => {
    const friends: Friend[] = [
      { id: 'acq', name: 'Ava', circle: 'ACQUAINTANCE' },
      { id: 'friend', name: 'Eli', circle: 'FRIEND' },
      { id: 'blood', name: 'Zoé', circle: 'BLOOD' },
      { id: 'close-b', name: 'Bao', circle: 'CLOSE' },
      { id: 'close-a', name: 'Ali', circle: 'CLOSE' },
      { id: 'stranger', name: 'Abe', circle: 'STRANGER' },
    ];
    expect(order(friends, 'circle')).toEqual(['blood', 'close-a', 'close-b', 'friend', 'acq', 'stranger']);
    expect(order(friends, 'circle', true)).toEqual(['acq', 'friend', 'close-a', 'close-b', 'blood', 'stranger']);
  });

  it('activité : en ligne d’abord par le nom, puis la dernière activité la plus récente, puis ceux dont on ne sait rien', () => {
    const friends: Friend[] = [
      { id: 'yesterday', name: 'Ana', online: false, lastActiveAt: '2026-12-06T09:00:00.000Z' },
      { id: 'online-z', name: 'Zoé', online: true },
      { id: 'hour', name: 'Bob', online: false, lastActiveAt: '2026-12-07T08:00:00.000Z' },
      { id: 'online-a', name: 'Aya', online: true, lastActiveAt: '2026-12-01T00:00:00.000Z' },
      { id: 'hidden', name: 'Abe', online: false },
    ];
    expect(order(friends, 'activity')).toEqual(['online-a', 'online-z', 'hour', 'yesterday', 'hidden']);
    expect(order(friends, 'activity', true)).toEqual(['yesterday', 'hour', 'online-a', 'online-z', 'hidden']);
  });
});

describe('la donnée d’un tri', () => {
  it('n’est servie que lisible', () => {
    expect(friendsOrderHasDatum({ name: 'Ana' }, 'alphabet')).toBe(true);
    expect(friendsOrderHasDatum({ name: '007' }, 'alphabet')).toBe(false);
    expect(friendsOrderHasDatum({ name: 'Ana', streakDays: 1 }, 'streak')).toBe(true);
    expect(friendsOrderHasDatum({ name: 'Ana', streakDays: 0 }, 'streak')).toBe(false);
    expect(friendsOrderHasDatum({ name: 'Ana', level: 1 }, 'level')).toBe(true);
    expect(friendsOrderHasDatum({ name: 'Ana', level: 0 }, 'level')).toBe(false);
    expect(friendsOrderHasDatum({ name: 'Ana', rank: 'mythe' }, 'rank')).toBe(true);
    expect(friendsOrderHasDatum({ name: 'Ana', rank: null }, 'rank')).toBe(false);
    expect(friendsOrderHasDatum({ name: 'Ana', friendsSince: '2026-01-01T00:00:00.000Z' }, 'seniority')).toBe(true);
    expect(friendsOrderHasDatum({ name: 'Ana', friendsSince: null }, 'seniority')).toBe(false);
    expect(friendsOrderHasDatum({ name: 'Ana', circle: 'BLOOD' }, 'circle')).toBe(true);
    expect(friendsOrderHasDatum({ name: 'Ana', circle: null }, 'circle')).toBe(false);
    expect(friendsOrderHasDatum({ name: 'Ana', online: true }, 'activity')).toBe(true);
    expect(friendsOrderHasDatum({ name: 'Ana', online: false, lastActiveAt: '2026-01-01T00:00:00.000Z' }, 'activity')).toBe(true);
    expect(friendsOrderHasDatum({ name: 'Ana', online: null, lastActiveAt: null }, 'activity')).toBe(false);
  });
});

describe('le menu « Classer »', () => {
  it('ne propose que l’alphabet quand aucune donnée n’est servie', () => {
    expect(availableFriendsOrders([{ id: 'a', name: 'Ana' }], factsOf)).toEqual(['alphabet']);
    expect(availableFriendsOrders([], factsOf)).toEqual(['alphabet']);
  });

  it('propose un tri dès qu’UN ami porte sa donnée, dans l’ordre du menu', () => {
    const friends: Friend[] = [
      { id: 'a', name: 'Ana', circle: 'FRIEND' },
      { id: 'b', name: 'Bob', level: 4, friendsSince: '2025-05-05T00:00:00.000Z' },
    ];
    expect(availableFriendsOrders(friends, factsOf)).toEqual(['alphabet', 'level', 'seniority', 'circle']);
  });

  it('garde le choix de l’appareil s’il paraît au menu, sinon retombe sur l’alphabet', () => {
    expect(resolveFriendsOrder({ key: 'level', reversed: true }, ['alphabet', 'level'])).toEqual({ key: 'level', reversed: true });
    expect(resolveFriendsOrder({ key: 'level', reversed: 'oui' }, ['alphabet', 'level'])).toEqual({ key: 'level', reversed: false });
    expect(resolveFriendsOrder({ key: 'rank', reversed: true }, ['alphabet', 'level'])).toEqual(FRIENDS_ORDER_DEFAULT_CHOICE);
    expect(resolveFriendsOrder({ key: 'karma' }, ['alphabet'])).toEqual(FRIENDS_ORDER_DEFAULT_CHOICE);
    expect(resolveFriendsOrder(null, ['alphabet'])).toEqual(FRIENDS_ORDER_DEFAULT_CHOICE);
    expect(resolveFriendsOrder(undefined, ['alphabet'])).toEqual(FRIENDS_ORDER_DEFAULT_CHOICE);
  });

  it('reconnaît ses sept clés et pas une de plus', () => {
    expect(FRIENDS_ORDER_KEYS).toEqual(['alphabet', 'streak', 'level', 'rank', 'seniority', 'circle', 'activity']);
    expect(FRIENDS_ORDER_DEFAULT).toBe('alphabet');
    expect(isFriendsOrderKey('circle')).toBe(true);
    expect(isFriendsOrderKey('karma')).toBe(false);
    expect(isFriendsOrderKey(3)).toBe(false);
  });

  it('range les rangs de Gloire du Murmure au Mythe', () => {
    expect(FRIENDS_ORDER_RANKS[0]).toBe('murmure');
    expect(FRIENDS_ORDER_RANKS[FRIENDS_ORDER_RANKS.length - 1]).toBe('mythe');
    expect(FRIENDS_ORDER_RANKS).toHaveLength(11);
  });
});

describe('les en-têtes', () => {
  it('sont des lettres sous l’alphabet, des cercles sous le cercle, aucun ailleurs', () => {
    expect(friendsOrderSections('alphabet')).toBe('letters');
    expect(friendsOrderSections('circle')).toBe('circles');
    for (const key of ['streak', 'level', 'rank', 'seniority', 'activity'] as const) expect(friendsOrderSections(key)).toBe('none');
  });

  it('coiffent chacun une suite de lignes voisines', () => {
    const friends: Friend[] = [
      { id: 'eric', name: 'Eric' },
      { id: 'digit', name: '9 Lives' },
      { id: 'alice', name: 'Alice' },
      { id: 'elodie', name: 'Élodie' },
    ];
    const ordered = orderFriends(friends, { key: 'alphabet', locale: 'fr', factsOf });
    const groups = friendsOrderGroups(ordered, { key: 'alphabet', factsOf });
    expect(groups.map((group) => [group.header, ids(group.items)])).toEqual([
      ['A', ['alice']],
      ['E', ['elodie', 'eric']],
      ['#', ['digit']],
    ]);
  });

  it('rangent sous un groupe sans en-tête les amis dont le cercle n’est pas servi', () => {
    const friends: Friend[] = [
      { id: 'close', name: 'Bao', circle: 'CLOSE' },
      { id: 'none', name: 'Abe' },
      { id: 'blood', name: 'Zoé', circle: 'BLOOD' },
    ];
    const ordered = orderFriends(friends, { key: 'circle', locale: 'fr', factsOf });
    expect(friendsOrderGroups(ordered, { key: 'circle', factsOf }).map((group) => [group.header, ids(group.items)])).toEqual([
      ['BLOOD', ['blood']],
      ['CLOSE', ['close']],
      [null, ['none']],
    ]);
  });

  it('ne font qu’un groupe sans en-tête sous les autres tris, aucun groupe sur une liste vide', () => {
    const friends: Friend[] = [
      { id: 'a', name: 'Ana', level: 3 },
      { id: 'b', name: 'Bob', level: 9 },
    ];
    const ordered = orderFriends(friends, { key: 'level', locale: 'fr', factsOf });
    expect(friendsOrderGroups(ordered, { key: 'level', factsOf })).toEqual([{ header: null, items: ordered }]);
    expect(friendsOrderGroups([], { key: 'alphabet', factsOf })).toEqual([]);
  });
});

/**
 * La troupe des vecteurs. Les noms tiennent en un mot ou portent un nombre : ICU, Foundation et le JDK les
 * rangent de la même façon une fois accents et casse repliés.
 */
const TROUPE: readonly Friend[] = [
  { id: 'u-zoe', name: 'Zoé', streakDays: 5, level: 14, rank: 'voix', division: 2, glory: 11_000, friendsSince: '2024-02-10T08:00:00.000Z', circle: 'CLOSE', online: true, lastActiveAt: '2026-12-07T09:58:00.000Z' },
  { id: 'u-elodie', name: 'Élodie', streakDays: 120, level: 41, rank: 'legende', division: 1, glory: 990_000, friendsSince: '2019-06-01T12:00:00.000Z', circle: 'BLOOD', online: false, lastActiveAt: '2026-12-07T07:30:00.000Z' },
  { id: 'u-emma', name: 'emma', streakDays: null, level: 14, rank: 'voix', division: 2, glory: null, friendsSince: '2026-11-30T18:45:00.000Z', circle: 'FRIEND', online: false, lastActiveAt: null },
  { id: 'u-jean10', name: 'Jean 10', streakDays: 5, level: null, rank: null, division: null, glory: null, friendsSince: '2023-09-09T09:09:09.000Z', circle: 'ACQUAINTANCE', online: null, lastActiveAt: null },
  { id: 'u-jean2', name: 'Jean 2', streakDays: 0, level: 3, rank: 'murmure', division: 5, glory: 120, friendsSince: '2023-09-09T09:09:09.000Z', circle: 'ACQUAINTANCE', online: false, lastActiveAt: '2026-12-01T22:00:00.000Z' },
  { id: 'u-bob-1', name: 'Bob', streakDays: 30, level: 22, rank: 'voix', division: 4, glory: 7200, friendsSince: '2022-01-15T00:00:00.000Z', circle: 'FRIEND', online: true, lastActiveAt: null },
  { id: 'u-bob-2', name: 'bob', streakDays: 30, level: 22, rank: 'voix', division: 4, glory: 7200, friendsSince: '2022-01-15T00:00:00.000Z', circle: 'FRIEND', online: true, lastActiveAt: null },
  { id: 'u-yan', name: 'Yan', streakDays: 2, level: 60, rank: 'mythe', division: null, glory: 1_450_000, friendsSince: '2025-07-04T16:20:00.000Z', circle: 'CLOSE', online: false, lastActiveAt: '2026-12-06T23:10:00.000Z' },
  { id: 'u-007', name: '007', streakDays: null, level: 9, rank: 'echo', division: 3, glory: 3900, friendsSince: null, circle: null, online: false, lastActiveAt: null },
  { id: 'u-ahmad', name: 'أحمد', streakDays: 8, level: null, rank: null, division: null, glory: null, friendsSince: '2020-12-25T00:00:00.000Z', circle: 'BLOOD', online: false, lastActiveAt: '2026-12-07T07:30:00.000Z' },
];

/** Une troupe dont le serveur ne sert ni le jeu ni la présence : seuls l'alphabet, l'ancienneté et le cercle paraissent. */
const SANS_JEU: readonly Friend[] = [
  { id: 'v-lea', name: 'Léa', friendsSince: '2025-01-01T00:00:00.000Z', circle: 'FRIEND' },
  { id: 'v-abel', name: 'Abel', friendsSince: '2024-01-01T00:00:00.000Z', circle: 'FRIEND' },
  { id: 'v-lou', name: 'lou', friendsSince: '2026-01-01T00:00:00.000Z', circle: 'CLOSE' },
];

type Plan = { readonly name: string; readonly locale: string; readonly key: FriendsOrderKey; readonly reversed: boolean; readonly friends: readonly Friend[] };

const PLAN: readonly Plan[] = [
  ...FRIENDS_ORDER_KEYS.flatMap((key) => [
    { name: `${key} — sens naturel`, locale: 'fr', key, reversed: false, friends: TROUPE },
    { name: `${key} — inversé`, locale: 'fr', key, reversed: true, friends: TROUPE },
  ]),
  { name: 'alphabet — lecteur anglophone', locale: 'en', key: 'alphabet', reversed: false, friends: TROUPE },
  { name: 'alphabet — sans jeu ni présence', locale: 'fr', key: 'alphabet', reversed: false, friends: SANS_JEU },
  { name: 'seniority — sans jeu ni présence', locale: 'fr', key: 'seniority', reversed: false, friends: SANS_JEU },
  { name: 'circle — sans jeu ni présence, inversé', locale: 'fr', key: 'circle', reversed: true, friends: SANS_JEU },
  { name: 'level — donnée servie pour personne : l’ordre des noms', locale: 'fr', key: 'level', reversed: false, friends: SANS_JEU },
  { name: 'alphabet — liste vide', locale: 'fr', key: 'alphabet', reversed: false, friends: [] },
];

const evaluate = (plan: Plan) => {
  const ordered = orderFriends(plan.friends, { key: plan.key, reversed: plan.reversed, locale: plan.locale, factsOf });
  return {
    order: ids(ordered),
    sections: friendsOrderSections(plan.key),
    groups: friendsOrderGroups(ordered, { key: plan.key, factsOf }).map((group) => ({ header: group.header, ids: ids(group.items) })),
    available: availableFriendsOrders(plan.friends, factsOf),
  };
};

const LETTERS: readonly string[] = ['Alice', 'Élodie', 'emma', '  zoé', 'Œdipe', 'Ælfred', 'Ñandú', 'ça va', 'Åsa', '42 Max', '_sam', '🎉 Léa', 'أحمد', '山田', 'Дмитрий', '', '   '];

const CHOICES: readonly { readonly name: string; readonly stored: unknown; readonly available: readonly FriendsOrderKey[] }[] = [
  { name: 'rien de gardé : l’alphabet', stored: null, available: ['alphabet', 'level'] },
  { name: 'choix gardé et servi : gardé', stored: { key: 'level', reversed: true }, available: ['alphabet', 'level'] },
  { name: 'choix gardé sans sens : sens naturel', stored: { key: 'circle' }, available: ['alphabet', 'circle'] },
  { name: 'choix gardé dont la donnée n’est plus servie : l’alphabet, sens naturel', stored: { key: 'rank', reversed: true }, available: ['alphabet', 'level'] },
  { name: 'clé inconnue : l’alphabet', stored: { key: 'karma', reversed: true }, available: ['alphabet', 'level'] },
  { name: 'sens illisible : sens naturel', stored: { key: 'alphabet', reversed: 'yes' }, available: ['alphabet'] },
];

const render = (): string =>
  `${JSON.stringify(
    {
      $format: 'friends-order/1',
      $comment:
        'Le classement de mes amis (#22743) — produit par packages/shared/utils/friends-order.ts, rejoué tel quel par iOS, Android et le web, jamais copié. ' +
        'cases : locale (langue du lecteur, range les noms : accents et casse repliés, nombres lus comme des nombres), key, reversed, friends (dans l’ordre SERVI ; une donnée nulle n’est pas servie) ; ' +
        'expected.order (les id classés), expected.sections (letters | circles | none), expected.groups (en-tête puis id, par suites voisines ; header null = pas d’en-tête), ' +
        'expected.available (les tris du menu pour cette liste). letters : la lettre d’en-tête d’un nom. choices : le tri en vigueur d’après le choix gardé sur l’appareil et le menu.',
      keys: FRIENDS_ORDER_KEYS,
      defaultKey: FRIENDS_ORDER_DEFAULT,
      circles: FRIENDS_ORDER_CIRCLES,
      ranks: FRIENDS_ORDER_RANKS,
      otherLetter: FRIENDS_ORDER_OTHER_LETTER,
      cases: PLAN.map((plan) => ({ ...plan, expected: evaluate(plan) })),
      letters: LETTERS.map((name) => ({ name, letter: friendsOrderLetter(name) })),
      choices: CHOICES.map((choice) => ({ ...choice, expected: resolveFriendsOrder(choice.stored as never, choice.available) })),
    },
    null,
    2,
  )}\n`;

if (process.env.UPDATE_FRIENDS_VECTORS === '1') writeFileSync(FILE, render());

describe('friends-order-vectors.json ne diverge pas de la loi', () => {
  it('est exactement ce que la loi produit', () => {
    expect(JSON.parse(readFileSync(FILE, 'utf8'))).toEqual(JSON.parse(render()));
  });

  it('porte les sept tris dans les deux sens', () => {
    const seen = new Set(PLAN.filter((plan) => plan.friends === TROUPE && plan.locale === 'fr').map((plan) => `${plan.key}:${plan.reversed}`));
    expect(seen.size).toBe(FRIENDS_ORDER_KEYS.length * 2);
  });

  it('classe chaque ami une fois et une seule', () => {
    for (const plan of PLAN) expect([...evaluate(plan).order].sort()).toEqual(ids(plan.friends).sort());
  });
});
