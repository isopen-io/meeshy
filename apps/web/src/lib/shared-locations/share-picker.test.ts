import { describe, expect, test } from 'bun:test';

import type { RelationLevel } from '@meeshy/shared/types/relation';

import { SECTION_RAIL_ALL } from '@/lib/discover/section-rail';

import type { ShareCandidate } from './share-candidates';
import { SHARE_RECENTS_LIMIT, decodeShareRecents, shareRecentsNoted, sharePickerOf, sharePickerSectionOf } from './share-picker';

/**
 * À QUI JE PARTAGE MA POSITION : RECHERCHE, PUCES DE CERCLE, RÉCENTS (#22735).
 */

const person = (userId: string, name: string, circle?: RelationLevel, handle?: string): ShareCandidate => ({
  userId,
  name,
  avatar: undefined,
  ...(circle === undefined ? {} : { circle }),
  ...(handle === undefined ? {} : { handle }),
});

const BOB = person('u-bob', 'Bob', 'BLOOD', 'bobby');
const CYD = person('u-cyd', 'Cyd', 'CLOSE', 'cyd');
const EVE = person('u-eve', 'Ève Martin', 'CLOSE', 'eve.m');
const ADA = person('u-ada', 'Ada', 'FRIEND', 'ada_l');
const DAN = person('u-dan', 'Dan', 'ACQUAINTANCE', 'dan');
const ZOE = person('u-zoe', 'Zoé');

const everyone = [BOB, CYD, EVE, ADA, DAN, ZOE];

const ids = (rows: readonly ShareCandidate[]): readonly string[] => rows.map((row) => row.userId);

describe('le rail de puces de la feuille de partage', () => {
  test('Tout par défaut, puis Récents · Sang · Proches · Amis · Connaissances, dans cet ordre', () => {
    const picker = sharePickerOf({ candidates: everyone, recents: ['u-ada'], requested: SECTION_RAIL_ALL, query: '' });
    expect(picker.rail.items).toEqual([SECTION_RAIL_ALL, 'recents', 'blood', 'close', 'friends', 'acquaintances']);
    expect(picker.rail.selection).toBe(SECTION_RAIL_ALL);
    expect(ids(picker.rows)).toEqual(ids(everyone));
  });

  test('une puce ne paraît que si sa section a quelqu’un : sans candidat Connaissance, pas de puce Connaissances', () => {
    const picker = sharePickerOf({ candidates: [BOB, CYD, ADA], recents: [], requested: SECTION_RAIL_ALL, query: '' });
    expect(picker.rail.items).toEqual([SECTION_RAIL_ALL, 'blood', 'close', 'friends']);
  });

  test('un récent que la loi ne sert plus ne fait pas paraître la puce Récents', () => {
    const picker = sharePickerOf({ candidates: [BOB, CYD, ADA], recents: ['u-gone'], requested: 'recents', query: '' });
    expect(picker.rail.items).not.toContain('recents');
    expect(picker.rail.selection).toBe(SECTION_RAIL_ALL);
  });

  test('moins de trois sections : pas de rail, tout se dessine', () => {
    const picker = sharePickerOf({ candidates: [CYD, ADA], recents: [], requested: 'close', query: '' });
    expect(picker.rail.items).toEqual([]);
    expect(ids(picker.rows)).toEqual(['u-cyd', 'u-ada']);
  });

  test('une puce de cercle ne garde que ce cercle, dans l’ordre servi', () => {
    const picker = sharePickerOf({ candidates: everyone, recents: [], requested: 'close', query: '' });
    expect(picker.rail.selection).toBe('close');
    expect(ids(picker.rows)).toEqual(['u-cyd', 'u-eve']);
  });

  test('Récents : ceux à qui j’ai partagé, le plus récent d’abord, jamais dans l’ordre des cercles', () => {
    const picker = sharePickerOf({ candidates: everyone, recents: ['u-ada', 'u-gone', 'u-bob'], requested: 'recents', query: '' });
    expect(ids(picker.rows)).toEqual(['u-ada', 'u-bob']);
  });

  test('une personne sans cercle n’a aucune puce : elle ne paraît que sous Tout', () => {
    expect(sharePickerSectionOf(ZOE)).toBeNull();
    expect(sharePickerSectionOf(person('u-x', 'X', 'COMMUNITY'))).toBeNull();
    expect(sharePickerSectionOf(DAN)).toBe('acquaintances');
  });

  test('personne à proposer : ni rail ni ligne', () => {
    const picker = sharePickerOf({ candidates: [], recents: ['u-ada'], requested: SECTION_RAIL_ALL, query: '' });
    expect(picker.rail.items).toEqual([]);
    expect(picker.rows).toEqual([]);
  });
});

describe('la recherche de la feuille de partage', () => {
  test('par le nom, sans égard à la casse ni aux accents', () => {
    const picker = sharePickerOf({ candidates: everyone, recents: [], requested: SECTION_RAIL_ALL, query: '  EVE mar ' });
    expect(picker.searching).toBe(true);
    expect(ids(picker.rows)).toEqual(['u-eve']);
  });

  test('par l’identifiant, avec ou sans @', () => {
    expect(ids(sharePickerOf({ candidates: everyone, recents: [], requested: SECTION_RAIL_ALL, query: '@ada_' }).rows)).toEqual(['u-ada']);
    expect(ids(sharePickerOf({ candidates: everyone, recents: [], requested: SECTION_RAIL_ALL, query: 'bobb' }).rows)).toEqual(['u-bob']);
  });

  test('pendant une recherche le rail sort et la recherche porte sur tous, quelle que soit la puce gardée', () => {
    const picker = sharePickerOf({ candidates: everyone, recents: [], requested: 'blood', query: 'ada' });
    expect(picker.rail.items).toEqual([]);
    expect(ids(picker.rows)).toEqual(['u-ada']);
  });

  test('la puce gardée revient quand la recherche s’efface', () => {
    const picker = sharePickerOf({ candidates: everyone, recents: [], requested: 'blood', query: '   ' });
    expect(picker.searching).toBe(false);
    expect(picker.rail.selection).toBe('blood');
    expect(ids(picker.rows)).toEqual(['u-bob']);
  });

  test('une recherche sans réponse rend une liste vide, pas tout le monde', () => {
    expect(sharePickerOf({ candidates: everyone, recents: [], requested: SECTION_RAIL_ALL, query: 'qqq' }).rows).toEqual([]);
  });
});

describe('la mémoire des récents', () => {
  test('le dernier partage passe en tête, sans doublon', () => {
    expect(shareRecentsNoted(['u-a', 'u-b', 'u-c'], ['u-c'])).toEqual(['u-c', 'u-a', 'u-b']);
  });

  test('un envoi à plusieurs les pose ensemble en tête, dans l’ordre de l’envoi', () => {
    expect(shareRecentsNoted(['u-a', 'u-b'], ['u-x', 'u-b', 'u-x'])).toEqual(['u-x', 'u-b', 'u-a']);
  });

  test('bornée à huit : le plus ancien sort', () => {
    const full = Array.from({ length: SHARE_RECENTS_LIMIT }, (_, index) => `u-${index}`);
    const next = shareRecentsNoted(full, ['u-new']);
    expect(SHARE_RECENTS_LIMIT).toBe(8);
    expect(next).toHaveLength(8);
    expect(next[0]).toBe('u-new');
    expect(next).not.toContain('u-7');
  });

  test('ne mute pas la liste reçue', () => {
    const before = ['u-a', 'u-b'] as const;
    shareRecentsNoted(before, ['u-b']);
    expect(before).toEqual(['u-a', 'u-b']);
  });

  test('une mémoire illisible ou étrangère se lit vide, et se borne à la lecture', () => {
    expect(decodeShareRecents(null)).toEqual([]);
    expect(decodeShareRecents('{')).toEqual([]);
    expect(decodeShareRecents('{"a":1}')).toEqual([]);
    expect(decodeShareRecents(JSON.stringify(['u-a', 3, '', 'u-a', 'u-b']))).toEqual(['u-a', 'u-b']);
    expect(decodeShareRecents(JSON.stringify(Array.from({ length: 12 }, (_, index) => `u-${index}`)))).toHaveLength(SHARE_RECENTS_LIMIT);
  });
});
