import { describe, expect, test } from 'bun:test';

import { chooseData, matchTitle } from './select';

const line = (key: string, text: string, size: number) => ({ key, text, size });

describe('les lignes qui portent la donnée sont celles que dit le titre', () => {
  test('une ligne dite par le titre est une donnée, quelle que soit la casse', () => {
    expect(matchTitle('RÉVEIL', 'Heure · RÉVEIL 07:15 debout')).toEqual({ kind: 'whole' });
    expect(matchTitle('heure de Paris', 'Heure · IL EST 18:42 heure de Paris')).toEqual({ kind: 'whole' });
    expect(matchTitle('AU  LIT  !', 'Heure · DÉJÀ 23:59 au lit !')).toEqual({ kind: 'whole' });
  });

  test('les chiffres d’un cadran ne sont pas une donnée', () => {
    expect(matchTitle('12', 'Heure · IL EST 18:42 heure de Paris')).toBeNull();
    expect(matchTitle('3', 'Heure · IL EST 18:42 heure de Paris')).toBeNull();
  });

  test('les volets d’une horloge sont les parties de son heure', () => {
    expect(matchTitle('12', 'Heure · flip · 12:00')).toEqual({ kind: 'part', separator: ':', index: 0, whole: '12:00' });
    expect(matchTitle('00', 'Heure · flip · 12:00')).toEqual({ kind: 'part', separator: ':', index: 1, whole: '12:00' });
  });

  test('seuls les nombres ont des parties : une lettre n’est pas une partie d’un mot', () => {
    expect(matchTitle('c', 'Horoscope · SAGITTAIRE · 8 DÉC. CHANCE 5 SUR 5')).toBeNull();
    expect(matchTitle('14', 'Train · départ 14h30')).toEqual({ kind: 'part', separator: 'h', index: 0, whole: '14h30' });
  });

  test('une heure est une heure, et un texte ne se double pas : le plus grand des deux textes garde la main', () => {
    const chosen = chooseData([line('a', 'RÉVEIL', 15), line('b', '07:15', 60), line('c', 'debout', 17)], 'Heure · RÉVEIL 07:15 debout', 'heure');
    expect(chosen).toEqual([
      { key: 'b', slot: 'ligne.1', datum: 'heure', part: null },
      { key: 'c', slot: 'ligne.2', datum: 'texte', part: null },
    ]);
  });

  test('les deux volets d’une heure sont UN emplacement', () => {
    const chosen = chooseData([line('h', '12', 80), line('m', '00', 80)], 'Heure · flip · 12:00', 'heure');
    expect(chosen.map((c) => c.slot)).toEqual(['ligne.1', 'ligne.1']);
    expect(chosen.map((c) => c.part?.index)).toEqual([0, 1]);
    expect(chosen.every((c) => c.datum === 'heure')).toBe(true);
  });

  test('au plus trois données : les plus petites restent dans le dessin', () => {
    const chosen = chooseData(
      [line('a', 'Lyon', 10), line('b', '18:42', 40), line('c', '7°', 30), line('d', '35 %', 20)],
      'Combinaison · Lyon · 18:42 · 7° · 35 %',
      'combinaison',
    );
    expect(chosen.map((c) => c.key)).toEqual(['b', 'c', 'd']);
  });

  test('un dessin sans ligne dite par son titre n’a pas de donnée', () => {
    expect(chooseData([line('a', '12', 16), line('b', '3', 16)], 'Heure · IL EST 18:42', 'heure')).toEqual([]);
  });
});

const datums = (chosen: ReturnType<typeof chooseData>): Record<string, string> => Object.fromEntries(chosen.map((c) => [c.key, c.datum]));

describe('chaque emplacement porte la donnée que dit son texte (#23605)', () => {
  test('une fiche « Lyon · 18:42 · 7° » attend un lieu, une heure et une température', () => {
    const chosen = chooseData([line('l', 'Lyon', 20), line('h', '18:42', 20), line('t', '7°', 20)], 'Combinaison · Lyon · 18:42 · 7°', 'combinaison');
    expect(datums(chosen)).toEqual({ l: 'lieu', h: 'heure', t: 'temperature' });
  });

  test('une feuille de calendrier « Lun. 7 DÉC. · 23:27 · bonne nuit » attend une date, une heure et un texte', () => {
    const chosen = chooseData(
      [line('d', 'LUN. 7 DÉC.', 14), line('h', '23:27', 40), line('t', 'bonne nuit', 16)],
      'Combinaison · Lun. 7 déc. · 23:27 · bonne nuit',
      'combinaison',
    );
    expect(datums(chosen)).toEqual({ d: 'date', h: 'heure', t: 'texte' });
  });

  test('« combinaison » n’est jamais la donnée d’un emplacement', () => {
    const chosen = chooseData([line('a', 'Japon, enfin', 20)], 'Combinaison · fuji · Japon, enfin', 'combinaison');
    expect(datums(chosen)).toEqual({ a: 'texte' });
  });

  test('« Plus de batterie, je te rappelle » n’a pas de niveau : ses lignes sont du texte', () => {
    const chosen = chooseData(
      [line('a', 'Plus de', 22), line('b', 'batterie, je', 18), line('c', 'te rappelle', 16)],
      'Batterie · Plus de batterie, je te rappelle',
      'batterie',
    );
    expect(chosen.map((c) => c.datum)).toEqual(['texte']);
  });

  test('un niveau qui EST la valeur du titre la porte : « en charge »', () => {
    expect(datums(chooseData([line('a', 'en charge', 20)], 'Batterie · en charge', 'batterie'))).toEqual({ a: 'batterie' });
  });

  test('« Gare de » annonce le lieu, « Lyon » le porte', () => {
    expect(datums(chooseData([line('a', 'Gare de', 20), line('b', 'Lyon', 20)], 'Lieu · Gare de Lyon', 'lieu'))).toEqual({ a: 'texte', b: 'lieu' });
  });

  test('« Hiver à Montréal · −12° » : un texte, un lieu', () => {
    const chosen = chooseData([line('a', 'Hiver à', 20), line('b', 'Montréal', 22)], 'Combinaison · Hiver à Montréal · −12°', 'combinaison');
    expect(datums(chosen)).toEqual({ a: 'texte', b: 'lieu' });
  });

  test('une fiche d’invitation : le titre en capitales est un texte, « 20 h » une heure, « Chez Sam » un lieu', () => {
    const chosen = chooseData(
      [line('a', 'ANNIV DE LÉA', 18), line('h', '20 h', 30), line('c', 'Chez Sam', 16)],
      'Combinaison · Anniv de Léa · 20 h · Chez Sam',
      'combinaison',
    );
    expect(datums(chosen)).toEqual({ a: 'texte', h: 'heure', c: 'lieu' });
  });

  test('« 2 h » est une durée sur un sablier, une heure ailleurs', () => {
    expect(datums(chooseData([line('a', '2h', 30)], 'Durée · 2 h', 'duree'))).toEqual({ a: 'duree' });
    expect(datums(chooseData([line('a', '45 min', 30), line('b', 'terminée', 12)], 'Course · 45 min terminée', 'duree'))).toEqual({ a: 'duree', b: 'texte' });
  });

  test('un dessin peut écrire sans espace ce que le titre espace : « 1% », « 1h12 », « 23°C »', () => {
    expect(datums(chooseData([line('a', '1%', 30)], 'Batterie · 1 %', 'batterie'))).toEqual({ a: 'batterie' });
    expect(datums(chooseData([line('a', '1h12', 30)], 'Durée · 1 h 12', 'duree'))).toEqual({ a: 'duree' });
    expect(datums(chooseData([line('a', '23°C', 30)], 'Température · neon · 23°', 'temperature'))).toEqual({ a: 'temperature' });
  });

  test('distance, mois, jour, saison, météo', () => {
    expect(datums(chooseData([line('a', '2 150 m', 30), line('b', 'col du Galibier', 12)], 'Altitude · 2 150 m col du Galibier', 'distance'))).toEqual({ a: 'distance', b: 'texte' });
    expect(datums(chooseData([line('a', 'JANVIER', 30)], 'Mois · Janvier', 'date'))).toEqual({ a: 'date' });
    expect(datums(chooseData([line('a', 'Printemps', 30)], 'Saison · Printemps', 'saison'))).toEqual({ a: 'saison' });
    expect(datums(chooseData([line('a', 'Pluie', 20), line('b', '12°', 20), line('c', 'Brest', 20)], 'Combinaison · Pluie · 12° · Brest', 'combinaison'))).toEqual({
      a: 'meteo',
      b: 'temperature',
      c: 'lieu',
    });
  });

  test('deux emplacements ne portent jamais la même donnée : « Maison » et « Bureau », le plus grand est le lieu', () => {
    const chosen = chooseData(
      [line('a', 'Maison', 16), line('b', 'Bureau', 18), line('c', '12 min', 30)],
      'Combinaison · Maison · Bureau · 12 min · 3,2 km',
      'combinaison',
    );
    expect(new Set(chosen.map((c) => c.datum)).size).toBe(chosen.length);
    expect(datums(chosen)).toEqual({ a: 'texte', b: 'lieu', c: 'duree' });
  });

  test('un texte en double reste dans le dessin : le plus grand garde la main', () => {
    const chosen = chooseData([line('a', 'un', 10), line('b', 'deux', 40)], 'Texte · un deux', 'texte');
    expect(chosen.map((c) => c.key)).toEqual(['b']);
  });

  test('les emplacements restent numérotés dans l’ordre du dessin', () => {
    const chosen = chooseData([line('l', 'Lyon', 20), line('h', '18:42', 20), line('t', '7°', 20)], 'Combinaison · Lyon · 18:42 · 7°', 'combinaison');
    expect(chosen.map((c) => c.slot)).toEqual(['ligne.1', 'ligne.2', 'ligne.3']);
  });

  test('un nombre seul se trouve dans un titre qui l’écrit avec son unité : « 128 » de « 128 km/h »', () => {
    expect(matchTitle('128', 'Vitesse · VITESSE 128 km/h')).toEqual({ kind: 'whole' });
  });

  test('un pourcentage n’est un niveau de batterie que sur un dessin de batterie : « 98 % » de lune est un texte', () => {
    expect(datums(chooseData([line('a', '98 %', 30)], 'Lune · PLEINE LUNE 98 % ce soir', 'date'))).toEqual({ a: 'texte' });
  });

  test('« 08/12 » est une date', () => {
    expect(datums(chooseData([line('a', '08/12', 30)], 'Date · DATE 08/12 2026', 'date'))).toEqual({ a: 'date' });
  });
});
