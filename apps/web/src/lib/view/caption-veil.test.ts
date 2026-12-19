import { describe, expect, test } from 'bun:test';

import { withCaptionVeil } from './caption-veil';
import { LAYER_MOTION_CURVE, LAYER_MOTION_MS } from './layer-presence';

const base = { filter: 'none', transform: 'none', transformOrigin: '50% 0px', transition: 'filter 220ms ease' };

describe('la légende dépliée efface la scène (iOS `isCaptionExpanded`, opacité 0.28)', () => {
  test('dépliée, la scène tombe à 0.28 ; repliée, elle revient à 1', () => {
    expect(withCaptionVeil(base, { expanded: true, reducedMotion: false }).opacity).toBe(0.28);
    expect(withCaptionVeil(base, { expanded: false, reducedMotion: false }).opacity).toBe(1);
  });

  test('l’opacité s’ajoute à la transition de la scène sans la remplacer', () => {
    expect(withCaptionVeil(base, { expanded: true, reducedMotion: false }).transition).toBe(
      `filter 220ms ease, opacity ${LAYER_MOTION_MS}ms ${LAYER_MOTION_CURVE}`,
    );
    expect(withCaptionVeil({ ...base, transition: 'none' }, { expanded: true, reducedMotion: false }).transition).toBe(
      `opacity ${LAYER_MOTION_MS}ms ${LAYER_MOTION_CURVE}`,
    );
  });

  test('mouvement réduit : le changement est instantané', () => {
    expect(withCaptionVeil(base, { expanded: true, reducedMotion: true }).transition).toBe('filter 220ms ease');
  });
});
