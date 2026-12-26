import { describe, expect, it } from 'vitest';

import type { TranslatableContentKind } from '../../utils/translation-display.js';
import { automaticContentLanguages, translationDisplayGate, type TranslationDisplayGateInput } from '../../utils/translation-display-gate.js';
import { runVectors } from './harness.js';

type GateVector = TranslationDisplayGateInput & { readonly kind: TranslatableContentKind; readonly originalLanguage: string | null };

runVectors('translation-display-gate', ({ kind, originalLanguage, ...input }: GateVector) => automaticContentLanguages(input, { originalLanguage, kind }));

describe('la porte fermée', () => {
  it('rend la même liste vide à chaque lecture : aucun écran ne se redessine pour rien', () => {
    const closed = () => translationDisplayGate({ accountDisplay: 'original', interfaceLanguage: 'fr', readerLanguages: ['fr'] }).languages;
    expect(closed()).toBe(closed());
  });
});
