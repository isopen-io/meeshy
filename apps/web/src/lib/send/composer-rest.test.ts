import { describe, expect, test } from 'bun:test';

import { COMPOSER_REST_FIELD_SHARE, composerAtRest, type ComposerRestContext } from './composer-rest';

/**
 * LA BARRE DE SAISIE SE FAIT PETITE AU REPOS (#25394) — jumelle de `ComposerRestLaw` (iOS #25386).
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

describe('au repos, le champ prend au plus la moitié de la largeur', () => {
  test('la part du champ est d’au plus un demi', () => {
    expect(COMPOSER_REST_FIELD_SHARE).toBeLessThanOrEqual(0.5);
    expect(COMPOSER_REST_FIELD_SHARE).toBeGreaterThan(0);
  });
});
