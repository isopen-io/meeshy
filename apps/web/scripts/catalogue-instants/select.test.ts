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

  test('trois lignes : la plus grande porte la donnée du sticker, les autres sont des textes', () => {
    const chosen = chooseData([line('a', 'RÉVEIL', 15), line('b', '07:15', 60), line('c', 'debout', 17)], 'Heure · RÉVEIL 07:15 debout', 'heure');
    expect(chosen).toEqual([
      { key: 'a', slot: 'ligne.1', datum: 'texte', part: null },
      { key: 'b', slot: 'ligne.2', datum: 'heure', part: null },
      { key: 'c', slot: 'ligne.3', datum: 'texte', part: null },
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
      [line('a', 'un', 10), line('b', 'deux', 40), line('c', 'trois', 30), line('d', 'quatre', 20)],
      'Texte · un deux trois quatre',
      'texte',
    );
    expect(chosen.map((c) => c.key)).toEqual(['b', 'c', 'd']);
  });

  test('un dessin sans ligne dite par son titre n’a pas de donnée', () => {
    expect(chooseData([line('a', '12', 16), line('b', '3', 16)], 'Heure · IL EST 18:42', 'heure')).toEqual([]);
  });
});
