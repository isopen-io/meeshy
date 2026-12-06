import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { keyboardSeekTargetIn, seekFractionIn } from './seek-track';

beforeAll(() => ensureHappyDomRegistered());
afterAll(async () => releaseHappyDomIfRegistered());

const track = (direction: 'ltr' | 'rtl'): HTMLElement => {
  const element = document.createElement('span');
  element.style.direction = direction;
  element.getBoundingClientRect = () => ({ left: 100, width: 200, top: 0, right: 300, bottom: 10, height: 10, x: 100, y: 0, toJSON: () => ({}) });
  document.body.append(element);
  return element;
};

describe('la piste se parcourt dans le sens de lecture (#21529)', () => {
  test('de gauche à droite, 90 % de la largeur vise 90 % de la durée', () => {
    expect(seekFractionIn(track('ltr'), 280)).toBeCloseTo(0.9, 5);
  });

  test('de droite à gauche, 90 % de la largeur vise 10 % de la durée', () => {
    expect(seekFractionIn(track('rtl'), 280)).toBeCloseTo(0.1, 5);
  });

  test('de droite à gauche, la flèche gauche avance et la droite recule', () => {
    const rtl = track('rtl');
    expect(keyboardSeekTargetIn(rtl, { key: 'ArrowLeft', position: 10, duration: 60, step: 5 })).toBe(15);
    expect(keyboardSeekTargetIn(rtl, { key: 'ArrowRight', position: 10, duration: 60, step: 5 })).toBe(5);
    expect(keyboardSeekTargetIn(rtl, { key: 'Home', position: 10, duration: 60, step: 5 })).toBe(0);
  });

  test('de gauche à droite, la flèche droite avance', () => {
    expect(keyboardSeekTargetIn(track('ltr'), { key: 'ArrowRight', position: 10, duration: 60, step: 5 })).toBe(15);
  });
});
