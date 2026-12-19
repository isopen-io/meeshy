import { describe, expect, test } from 'bun:test';

import { MEDIA_SQUARE_SIDE, MEDIA_TARGET_SIDE } from '@/lib/canvas/media-size';

import { STUDIO_TEXT_UNIT_SIDE, studioMediaUnitSide } from './studio-object-side';
import { STUDIO_TEXT_FONT_SIZE } from './studio-text';

describe('le plus petit côté d’un objet posé à l’échelle 1, en pixels de la scène 1080 × 1920 (#22967)', () => {
  test('un texte mesure la taille de police que son objet écrit — miroir `SceneObjectUnitSide` (`.text` → `fontSize`)', () => {
    expect(STUDIO_TEXT_UNIT_SIDE).toBe(STUDIO_TEXT_FONT_SIZE);
  });

  test('un média presque carré mesure le côté carré du rendu', () => {
    expect(studioMediaUnitSide(1)).toBe(MEDIA_SQUARE_SIDE);
    expect(studioMediaUnitSide(1.04)).toBe(MEDIA_SQUARE_SIDE);
  });

  test('un média portrait ou paysage mesure son PETIT côté, au rapport que le rendu dessine', () => {
    expect(studioMediaUnitSide(9 / 16)).toBeCloseTo(MEDIA_TARGET_SIDE * (9 / 16), 9);
    expect(studioMediaUnitSide(16 / 9)).toBeCloseTo(MEDIA_TARGET_SIDE / (16 / 9), 9);
  });

  test('un rapport démesuré est borné comme au rendu (1:10 au plus)', () => {
    expect(studioMediaUnitSide(20)).toBeCloseTo(MEDIA_TARGET_SIDE / 10, 9);
  });

  test('un rapport pas encore mesuré vaut 1, comme le composer iOS l’estampille à l’ajout et comme le rendu le dessine', () => {
    expect(studioMediaUnitSide(undefined)).toBe(MEDIA_SQUARE_SIDE);
  });
});
