import { describe, expect, test } from 'bun:test';

import { composerAtRest, type ComposerRestContext } from './composer-rest';

/**
 * LE REPOS DE LA BARRE DE SAISIE (#25394, #25553) — jumelle de `ComposerRestLaw` (iOS #25386).
 */
const context = (overrides: Partial<ComposerRestContext> = {}): ComposerRestContext => ({
  engaged: false,
  hasContent: false,
  recording: false,
  panelOpen: false,
  accompanied: false,
  bandOpen: false,
  ...overrides,
});

describe('composerAtRest — sans focus, sans contenu, sans prise, sans panneau ni bandeau', () => {
  test('une barre vide et sans focus est au repos', () => {
    expect(composerAtRest(context())).toBe(true);
  });

  test('chaque engagement la sort du repos', () => {
    const keys = ['engaged', 'hasContent', 'recording', 'panelOpen', 'accompanied', 'bandOpen'] as const;
    for (const key of keys) expect({ key, rest: composerAtRest(context({ [key]: true })) }).toEqual({ key, rest: false });
  });
});
