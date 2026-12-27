/**
 * « Traduire automatiquement » (#26312) : une app d'avant ce réglage remplace le
 * bloc entier sans le nommer. Elle n'efface pas le choix fait sur un autre appareil,
 * et n'en invente aucun.
 *
 * @jest-environment node
 */
import { describe, expect, it } from '@jest/globals';
import { ApplicationPreferenceSchema } from '@meeshy/shared/types/preferences';
import { keepUnnamedKeys, resetDocumentFor } from '../../../../routes/me/preferences/preference-registry';

const USER = '507f1f77bcf86cd799439011';
const prismaWith = (application: Record<string, unknown> | null) =>
  ({
    userPreferences: { findUnique: async () => (application ? { application } : null) },
    userPreference: { findMany: async () => [] },
  }) as never;

const CHOSEN = { translationDisplay: 'translated', translationLanguage: 'fr' };

describe('le choix de traduction survit aux apps qui ne le connaissent pas', () => {
  it('un remplacement qui ne le nomme pas le garde', async () => {
    const body = { theme: 'dark' };
    expect(await keepUnnamedKeys(prismaWith({ theme: 'auto', ...CHOSEN }), USER, 'application', body, body)).toEqual({ theme: 'dark', ...CHOSEN });
  });

  it('un remplacement qui le nomme l’emporte', async () => {
    const body = { translationDisplay: 'original' };
    expect(await keepUnnamedKeys(prismaWith({ translationDisplay: 'translated' }), USER, 'application', body, body)).toEqual(body);
  });

  it('la réinitialisation de l’apparence ne le touche pas', async () => {
    expect(await resetDocumentFor(prismaWith({ theme: 'dark', ...CHOSEN }), USER, 'application')).toEqual(CHOSEN);
  });

  it('sans choix, le bloc complété par ses défauts n’en affirme aucun', () => {
    expect(ApplicationPreferenceSchema.parse({})).not.toHaveProperty('translationDisplay');
  });

  it('une valeur inconnue est refusée', () => {
    expect(ApplicationPreferenceSchema.safeParse({ translationDisplay: 'auto' }).success).toBe(false);
  });
});
