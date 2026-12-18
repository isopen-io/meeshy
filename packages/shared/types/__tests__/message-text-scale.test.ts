import { describe, expect, it } from 'vitest';
import { MESSAGE_EFFECT_FLAGS } from '../message-effect-flags';
import {
  MESSAGE_TEXT_SCALE_STEPS,
  textScaleFactor,
  textScaleStepOf,
  withTextScaleStep,
} from '../message-text-scale';

describe('taille du texte envoyé (#23152) — miroir de MessageTextScale (Swift)', () => {
  it('un message sans palier lit le palier par défaut', () => {
    expect(textScaleStepOf(0)).toBe(0);
    expect(textScaleStepOf(MESSAGE_EFFECT_FLAGS.GLOW | MESSAGE_EFFECT_FLAGS.EPHEMERAL)).toBe(0);
  });

  it('chaque palier survit au bitfield sans toucher aux autres effets', () => {
    for (const step of MESSAGE_TEXT_SCALE_STEPS) {
      const flags = withTextScaleStep(MESSAGE_EFFECT_FLAGS.GLOW | MESSAGE_EFFECT_FLAGS.BLURRED, step);
      expect(textScaleStepOf(flags)).toBe(step);
      expect(flags & MESSAGE_EFFECT_FLAGS.GLOW).toBeTruthy();
      expect(flags & MESSAGE_EFFECT_FLAGS.BLURRED).toBeTruthy();
    }
  });

  it('le palier par défaut efface les trois bits, le code réservé se lit par défaut', () => {
    expect(withTextScaleStep(withTextScaleStep(MESSAGE_EFFECT_FLAGS.SPARKLE, 3), 0)).toBe(MESSAGE_EFFECT_FLAGS.SPARKLE);
    expect(textScaleStepOf(0b111 << 20)).toBe(0);
  });

  it('le facteur croît avec le palier et vaut 1 par défaut, comme iOS', () => {
    expect(textScaleFactor(0)).toBe(1);
    const factors = MESSAGE_TEXT_SCALE_STEPS.map(textScaleFactor);
    expect(factors).toEqual([...factors].sort((a, b) => a - b));
  });
});
