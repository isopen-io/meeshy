import { describe, expect, it } from 'vitest';

import type { TranslatableContentKind } from '../../utils/translation-display.js';
import { isDisplayGateOpen, translationDisplayGate, type TranslationDisplayGateInput } from '../../utils/translation-display-gate.js';
import { runVectors } from './harness.js';

type GateVector = TranslationDisplayGateInput & { readonly kind: TranslatableContentKind; readonly originalLanguage: string | null };

runVectors('translation-display-gate', ({ kind, originalLanguage, ...input }: GateVector) => {
  const gate = translationDisplayGate(input);
  return gate.languages.filter((target) => isDisplayGateOpen(gate, { originalLanguage, kind, target }));
});

describe('la porte fermée', () => {
  it('rend la même liste vide à chaque lecture : aucun écran ne se redessine pour rien', () => {
    const closed = () => translationDisplayGate({ accountDisplay: 'original', interfaceLanguage: 'fr', readerLanguages: ['fr'] }).languages;
    expect(closed()).toBe(closed());
  });
});
