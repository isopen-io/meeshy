import { describe, expect, test } from 'bun:test';

import {
  ALPHA_INDEX_LETTERS,
  ALPHA_INDEX_MIN_ROWS,
  alphaGroupsOf,
  alphaLetterAt,
  alphaLetterOf,
  alphaStep,
  alphaTarget,
  showsAlphaIndex,
} from './alpha-index';

/** L'index alphabétique d'une liste d'amis (#22495, C1–C5). */

type Person = { readonly id: string; readonly name: string | null };
const person = (id: string, name: string | null): Person => ({ id, name });
const groups = (people: readonly Person[], locale = 'fr') => alphaGroupsOf(people, { nameOf: (p) => p.name, idOf: (p) => p.id, locale });

describe('la lettre d’un nom', () => {
  test('accents repliés : É, È, Ç, Ö se rangent sous leur lettre de base', () => {
    expect(alphaLetterOf('Élodie', 'fr')).toBe('E');
    expect(alphaLetterOf('ève', 'fr')).toBe('E');
    expect(alphaLetterOf('Çağla', 'fr')).toBe('C');
    expect(alphaLetterOf('Öykü', 'de')).toBe('O');
    expect(alphaLetterOf('Œdipe', 'fr')).toBe('O');
  });

  test('ce qui ne commence pas par une lettre latine va sous « # »', () => {
    expect(alphaLetterOf('42 rue', 'fr')).toBe('#');
    expect(alphaLetterOf('🎵 Zoé', 'fr')).toBe('#');
    expect(alphaLetterOf('محمد', 'ar')).toBe('#');
    expect(alphaLetterOf('', 'fr')).toBe('#');
    expect(alphaLetterOf(null, 'fr')).toBe('#');
  });

  test('les blancs de tête ne comptent pas', () => {
    expect(alphaLetterOf('  nadia', 'fr')).toBe('N');
  });
});

describe('les groupes', () => {
  test('A…Z puis « # » en dernier, chaque groupe trié dans la langue du lecteur, accents ignorés', () => {
    const shown = groups([person('1', 'Zoé'), person('2', '42'), person('3', 'émile'), person('4', 'Eve'), person('5', 'Adam'), person('6', 'Édith')]);
    expect(shown.map((g) => g.letter)).toEqual(['A', 'E', 'Z', '#']);
    expect(shown[1]?.items.map((p) => p.name)).toEqual(['Édith', 'émile', 'Eve']);
  });

  test('deux homonymes se départagent par l’identifiant', () => {
    const shown = groups([person('b', 'Lina'), person('a', 'Lina')]);
    expect(shown[0]?.items.map((p) => p.id)).toEqual(['a', 'b']);
  });

  test('une liste vide n’a aucun groupe', () => {
    expect(groups([])).toEqual([]);
  });
});

describe('le toucher sur le rail', () => {
  const filled = ['B', 'K', 'N', '#'] as const;

  test('une lettre pleine mène à elle-même', () => {
    expect(alphaTarget('K', filled)).toBe('K');
  });

  test('une lettre sans entrée mène à la suivante qui en a', () => {
    expect(alphaTarget('C', filled)).toBe('K');
    expect(alphaTarget('O', filled)).toBe('#');
  });

  test('passé la dernière entrée, la dernière lettre pleine', () => {
    expect(alphaTarget('#', ['A', 'B'])).toBe('B');
  });

  test('sans entrée du tout, rien', () => {
    expect(alphaTarget('A', [])).toBeNull();
  });

  test('glisser le doigt : la lettre sous le doigt, bornée au rail', () => {
    const height = ALPHA_INDEX_LETTERS.length * 14;
    expect(alphaLetterAt(0, height)).toBe('A');
    expect(alphaLetterAt(14 * 10 + 3, height)).toBe('K');
    expect(alphaLetterAt(height + 40, height)).toBe('#');
    expect(alphaLetterAt(-20, height)).toBe('A');
  });
});

describe('l’élément ajustable', () => {
  const filled = ['B', 'K', 'N'] as const;

  test('incrément et décrément passent d’une lettre pleine à la voisine', () => {
    expect(alphaStep('B', filled, 1)).toBe('K');
    expect(alphaStep('K', filled, -1)).toBe('B');
  });

  test('aux bords, la lettre reste', () => {
    expect(alphaStep('N', filled, 1)).toBe('N');
    expect(alphaStep('B', filled, -1)).toBe('B');
  });

  test('sans lettre courante : la première vers le bas, la dernière vers le haut', () => {
    expect(alphaStep(null, filled, 1)).toBe('B');
    expect(alphaStep(null, filled, -1)).toBe('N');
  });
});

describe('quand le rail se montre', () => {
  test('une liste qui défile, deux lettres au moins, sans recherche', () => {
    expect(showsAlphaIndex({ rows: ALPHA_INDEX_MIN_ROWS, letters: 2, searching: false })).toBe(true);
  });

  test('masqué pendant une recherche', () => {
    expect(showsAlphaIndex({ rows: 40, letters: 8, searching: true })).toBe(false);
  });

  test('masqué quand la liste est trop courte pour défiler, ou n’a qu’une lettre', () => {
    expect(showsAlphaIndex({ rows: ALPHA_INDEX_MIN_ROWS - 1, letters: 6, searching: false })).toBe(false);
    expect(showsAlphaIndex({ rows: 30, letters: 1, searching: false })).toBe(false);
  });
});
