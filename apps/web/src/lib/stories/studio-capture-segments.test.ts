import { describe, expect, test } from 'bun:test';

import { SUPPORTED_INTERFACE_LANGUAGES } from '@/lib/inline-interface-language-bootstrap.js';

import { canValidateTakes, dropLastTake, segmentBadge, segmentCount, segmentCountLabel, takeToPlace } from './studio-capture-segments';

const take = (name: string) => new File([name], `${name}.webm`, { type: 'video/webm' });

/** LA PRISE EN SEGMENTS (#10312, jumelle web de #10310 et de la vue `4b` d'iOS). */
describe('segmentCount — le segment qui s’écrit compte', () => {
  test('rien de pris, rien en cours : zéro', () => {
    expect(segmentCount({ pending: 0, recording: false })).toBe(0);
  });
  test('le premier enregistrement est le segment 1, pas le segment 0', () => {
    expect(segmentCount({ pending: 0, recording: true })).toBe(1);
  });
  test('deux segments posés et un troisième en cours : 3', () => {
    expect(segmentCount({ pending: 2, recording: true })).toBe(3);
  });
});

describe('segmentBadge — le chiffre seul, comme la puce d’iOS (#17469)', () => {
  test('trois segments se lisent « 3 »', () => {
    expect(segmentBadge(3, 'fr')).toBe('3');
  });
  test('les chiffres de l’arabe suivent la langue', () => {
    expect(segmentBadge(3, 'ar')).toBe(new Intl.NumberFormat('ar').format(3));
  });
});

describe('segmentCountLabel — le mot, au pluriel de la langue', () => {
  test('« 3 segments » au lecteur d’écran, « 1 segment » au singulier', () => {
    expect(segmentCountLabel(3, 'fr')).toBe('3 segments');
    expect(segmentCountLabel(1, 'fr')).toBe('1 segment');
  });
  test('l’allemand et l’italien accordent leur pluriel', () => {
    expect(segmentCountLabel(3, 'de')).toBe('3 Segmente');
    expect(segmentCountLabel(3, 'it')).toBe('3 segmenti');
  });
  test('l’arabe a ses six catégories : deux n’est pas trois', () => {
    expect(segmentCountLabel(2, 'ar')).not.toBe(segmentCountLabel(3, 'ar'));
  });
  test('les sept langues disent le compte, aucune ne rend une chaîne vide', () => {
    SUPPORTED_INTERFACE_LANGUAGES.forEach((language) => {
      expect(segmentCountLabel(3, language).length).toBeGreaterThan(0);
    });
  });
});

describe('valider et retirer', () => {
  test('« Poser » n’existe que s’il y a quelque chose à poser', () => {
    expect(canValidateTakes([])).toBe(false);
    expect(canValidateTakes([take('a')])).toBe(true);
  });
  test('retirer le dernier garde les autres, dans l’ordre', () => {
    const a = take('a');
    const b = take('b');
    expect(dropLastTake([a, b])).toEqual([a]);
    expect(dropLastTake([])).toEqual([]);
  });
  test('un segment unique EST le fichier : rien à assembler', () => {
    const a = take('a');
    expect(takeToPlace([a])).toEqual({ kind: 'single', file: a });
    expect(takeToPlace([])).toBeNull();
  });
  test('à partir de deux, les segments s’assemblent', () => {
    const a = take('a');
    const b = take('b');
    expect(takeToPlace([a, b])).toEqual({ kind: 'assemble', files: [a, b], fallback: b });
  });
});
