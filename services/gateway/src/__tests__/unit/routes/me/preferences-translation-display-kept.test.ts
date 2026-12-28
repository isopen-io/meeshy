/**
 * « Traduire automatiquement » (#26312) : une app d'avant ce réglage remplace le
 * bloc entier sans le nommer. Elle n'efface pas le choix fait sur un autre appareil,
 * et n'en invente aucun.
 *
 * @jest-environment node
 */
import { describe, expect, it } from '@jest/globals';
import { ApplicationPreferenceSchema } from '@meeshy/shared/types/preferences';
import { columnAfterReplacement, columnAfterReset } from '../../../helpers/rewritten-preferences';

const CHOSEN = { translationDisplay: 'translated', translationLanguage: 'fr' };

describe('le choix de traduction survit aux apps qui ne le connaissent pas', () => {
  it('un remplacement qui ne le nomme pas le garde', async () => {
    const body = { theme: 'dark' };
    expect(await columnAfterReplacement({ category: 'application', stored: { theme: 'auto', ...CHOSEN }, named: body, document: body })).toEqual({ theme: 'dark', ...CHOSEN });
  });

  it('un remplacement qui le nomme l’emporte', async () => {
    const body = { translationDisplay: 'original' };
    expect(await columnAfterReplacement({ category: 'application', stored: { translationDisplay: 'translated' }, named: body, document: body })).toEqual(body);
  });

  it('la réinitialisation de l’apparence ne le touche pas', async () => {
    expect(await columnAfterReset({ category: 'application', stored: { theme: 'dark', ...CHOSEN } })).toEqual(CHOSEN);
  });

  it('sans choix, le bloc complété par ses défauts n’en affirme aucun', () => {
    expect(ApplicationPreferenceSchema.parse({})).not.toHaveProperty('translationDisplay');
  });

  it('une valeur inconnue est refusée', () => {
    expect(ApplicationPreferenceSchema.safeParse({ translationDisplay: 'auto' }).success).toBe(false);
  });
});
