import { describe, expect, test } from 'bun:test';

import { parsePathData } from './geometry';

const near = (actual: readonly number[], expected: readonly number[]) =>
  actual.forEach((value, index) => expect(value).toBeCloseTo(expected[index] as number, 2));

describe('parsePathData — un tracé SVG devient des sous-tracés de Bézier Lottie', () => {
  test('un carré fermé garde ses quatre sommets, sans doublon de fermeture', () => {
    const [square] = parsePathData('M0 0 L10 0 L10 10 L0 10 Z');
    expect(square?.closed).toBe(true);
    expect(square?.vertices).toEqual([[0, 0], [10, 0], [10, 10], [0, 10]]);
    expect(square?.inTangents.every(([x, y]) => x === 0 && y === 0)).toBe(true);
  });

  test('un retour explicite au départ avant Z est absorbé dans la fermeture', () => {
    const [shape] = parsePathData('M0 0 L10 0 L0 10 L0 0 Z');
    expect(shape?.vertices).toHaveLength(3);
  });

  test('les commandes relatives s’ajoutent au point courant, H et V gardent l’autre axe', () => {
    const [shape] = parsePathData('m5 5 h10 v10 l-10 0 z');
    expect(shape?.vertices).toEqual([[5, 5], [15, 5], [15, 15], [5, 15]]);
  });

  test('une courbe cubique porte ses poignées RELATIVES aux sommets', () => {
    const [shape] = parsePathData('M0 0 C0 10 10 10 10 0');
    expect(shape?.outTangents[0]).toEqual([0, 10]);
    expect(shape?.inTangents[1]).toEqual([0, 10]);
    expect(shape?.vertices[1]).toEqual([10, 0]);
  });

  test('une quadratique est élevée en cubique aux deux tiers', () => {
    const [shape] = parsePathData('M0 0 Q6 6 12 0');
    near(shape?.outTangents[0] ?? [], [4, 4]);
    near(shape?.inTangents[1] ?? [], [-4, 4]);
  });

  test('un demi-cercle en arc arrive au bon point, en deux quarts de Bézier', () => {
    const [shape] = parsePathData('M0 0 A5 5 0 0 1 10 0');
    expect(shape?.vertices).toHaveLength(3);
    near(shape?.vertices[1] ?? [], [5, -5]);
    near(shape?.vertices[2] ?? [], [10, 0]);
  });

  test('des drapeaux d’arc collés au nombre suivant sont lus un par un', () => {
    const [glued] = parsePathData('M0 0 a5 5 0 0110 0');
    const [spaced] = parsePathData('M0 0 a5 5 0 0 1 10 0');
    expect(glued?.vertices).toEqual(spaced?.vertices ?? []);
  });

  test('un nouveau M ouvre un second sous-tracé, et une suite de nombres après M vaut des L', () => {
    const shapes = parsePathData('M0 0 10 0 10 10 M20 20 L30 20');
    expect(shapes).toHaveLength(2);
    expect(shapes[0]?.vertices).toEqual([[0, 0], [10, 0], [10, 10]]);
    expect(shapes[0]?.closed).toBe(false);
  });

  test('une cubique lissée (S) reprend la poignée précédente en miroir', () => {
    const [shape] = parsePathData('M0 0 C0 10 10 10 10 0 S20 -10 20 0');
    expect(shape?.vertices).toEqual([[0, 0], [10, 0], [20, 0]]);
    near(shape?.outTangents[1] ?? [], [0, -10]);
    near(shape?.inTangents[2] ?? [], [0, -10]);
  });

  test('une cubique lissée sans cubique avant elle part du point courant', () => {
    const [shape] = parsePathData('M0 0 L10 0 S20 -10 20 0');
    near(shape?.outTangents[1] ?? [], [0, 0]);
    near(shape?.inTangents[2] ?? [], [0, -10]);
  });

  test('une quadratique lissée (T) prolonge le point de contrôle précédent, en relatif comme en absolu', () => {
    const [absolute] = parsePathData('M0 0 Q6 6 12 0 T24 0');
    const [relative] = parsePathData('M0 0 q6 6 12 0 t12 0');
    expect(absolute?.vertices).toEqual([[0, 0], [12, 0], [24, 0]]);
    near(absolute?.outTangents[1] ?? [], [4, -4]);
    near(absolute?.inTangents[2] ?? [], [-4, -4]);
    expect(relative?.vertices).toEqual(absolute?.vertices ?? []);
    near(relative?.outTangents[1] ?? [], [4, -4]);
  });

  test('une commande inconnue est refusée, jamais ignorée en silence', () => {
    expect(() => parsePathData('M0 0 X1 1 2 2')).toThrow(/X/);
  });
});

const numbersOf = (d: string): readonly number[] =>
  parsePathData(d).flatMap((shape) => [...shape.vertices, ...shape.inTangents, ...shape.outTangents].flat());

describe('parsePathData — une donnée mal formée s’arrête là où le navigateur s’arrête (#22930)', () => {
  test('un nombre seul devant la commande suivante arrête le tracé au dernier segment complet', () => {
    const [shape, ...others] = parsePathData('M0 0 l10 0 0 10 5 a4 4 0 0 1 8 8 h20');
    expect(others).toHaveLength(0);
    expect(shape?.vertices).toEqual([[0, 0], [10, 0], [10, 10]]);
  });

  test('la donnée du catalogue qui écrivait des coordonnées vides ne rend plus que des nombres', () => {
    const d = 'M248,121.5a15.7,15.7,0,0,1-11.2,15l-.2-78,21.8-21.8,78-.06.2a15.7,15.7,0,0,1-15,11.2h-.3a15.7,15.7,0,0,1-15-10.6Z';
    const [shape] = parsePathData(d);
    expect(shape?.vertices).toHaveLength(5);
    expect(numbersOf(d).every(Number.isFinite)).toBe(true);
  });

  const TRUNCATED_DATA: readonly (readonly [string, string])[] = [
    ['une ligne à qui il manque une coordonnée', 'M0 0 L10 0 L20'],
    ['une cubique incomplète', 'M0 0 L10 0 C1 2 3 4 5'],
    ['une quadratique incomplète', 'M0 0 L10 0 Q1 2 3'],
    ['un arc incomplet', 'M0 0 L10 0 A4 4 0 0 1 8'],
    ['un arc dont un drapeau n’en est pas un', 'M0 0 L10 0 A4 4 0 2 1 8 8'],
    ['un arc qui finit sur ses drapeaux', 'M0 0 L10 0 A4 4 0 0'],
  ];

  TRUNCATED_DATA.forEach(([label, d]) => {
    test(`${label} ne laisse que ce qui la précède`, () => {
      const [shape] = parsePathData(d);
      expect(shape?.vertices).toEqual([[0, 0], [10, 0]]);
      expect(numbersOf(d).every(Number.isFinite)).toBe(true);
    });
  });

  test('un départ incomplet ne dessine rien', () => {
    expect(parsePathData('M5')).toEqual([]);
  });

  test('un arc de rayon nul est une ligne droite, comme le dit la norme', () => {
    const [shape] = parsePathData('M0 0 A0 5 0 0 1 10 10 L20 10');
    expect(shape?.vertices).toEqual([[0, 0], [10, 10], [20, 10]]);
    expect(numbersOf('M0 0 A0 5 0 0 1 10 10 L20 10').every(Number.isFinite)).toBe(true);
  });

  test('un arc qui revient à son point de départ ne dessine rien', () => {
    const [shape] = parsePathData('M10 10 A5 5 0 0 1 10 10 L20 10');
    expect(shape?.vertices).toEqual([[10, 10], [20, 10]]);
    expect(numbersOf('M10 10 A5 5 0 0 1 10 10 L20 10').every(Number.isFinite)).toBe(true);
  });
});
