import { describe, expect, test } from 'bun:test';

import { findWallpaperDesign, loadWallpaperNames, visibleWallpaperPacks, WALLPAPER_PACKS } from './wallpaper-catalog';

describe('les modèles de fond embarqués', () => {
  test('neuf packs et quarante-six modèles que le contrat lit tous — les deux collections Meeshy (#15158), les fonds du Nouvel An (#16271), puis les onze fonds signature d’Essentiels (#24350) ; les fonds de Noël (#15553) sont en téléchargement (#16270)', () => {
    expect(WALLPAPER_PACKS.map((pack) => pack.slug)).toEqual(['essentiels', 'heritages', 'nature-et-ciel', 'illustrations', 'animes', 'meeshy-fonds', 'meeshy-fonds-vivants', 'nouvel-an-fonds', 'nouvel-an-fonds-vifs']);
    expect(WALLPAPER_PACKS.flatMap((pack) => pack.designs)).toHaveLength(46);
  });

  test('les fonds de Noël ne sont plus embarqués : introuvables par leur pack, jamais montrés ; les fonds du Nouvel An restent embarqués (#16270)', () => {
    expect(['flocons-cristal', 'guirlande-etoilee', 'sucre-d-orge-raye'].map((key) => findWallpaperDesign('fonds-noel', key))).toEqual([undefined, undefined, undefined]);
    expect(['neige-de-noel', 'ampoules-de-noel', 'etincelles-atelier'].map((key) => findWallpaperDesign('fonds-noel-vivants', key))).toEqual([undefined, undefined, undefined]);
    expect(visibleWallpaperPacks(new Set(['fonds-noel', 'fonds-noel-vivants'])).map((pack) => pack.slug)).not.toContain('fonds-noel');
    expect(visibleWallpaperPacks(new Set(['fonds-noel', 'fonds-noel-vivants'])).map((pack) => pack.slug)).not.toContain('fonds-noel-vivants');
    expect(['fond-artifice', 'fond-confettis', 'fond-minuit', 'fond-champagne'].map((key) => findWallpaperDesign('nouvel-an-fonds', key)?.style)).toEqual(['pattern', 'pattern', 'pattern', 'pattern']);
    expect(['fond-artifice-vif', 'fond-confettis-vif', 'fond-minuit-vif', 'fond-champagne-vif'].map((key) => findWallpaperDesign('nouvel-an-fonds-vifs', key)?.lottie !== undefined)).toEqual([true, true, true, true]);
  });

  test('trouve un modèle par son pack et sa clé, pas par la clé seule', () => {
    expect(findWallpaperDesign('heritages', 'zellige')?.style).toBe('pattern');
    expect(findWallpaperDesign('essentiels', 'zellige')).toBeUndefined();
  });

  test('sans réponse de la passerelle, seuls les packs installés d’office se montrent', () => {
    expect(visibleWallpaperPacks(new Set()).map((pack) => pack.slug)).toEqual(['essentiels', 'animes']);
    expect(visibleWallpaperPacks(new Set(['illustrations'])).map((pack) => pack.slug)).toEqual(['essentiels', 'illustrations', 'animes']);
  });

  test('chaque langue nomme chaque modèle', async () => {
    for (const language of ['fr', 'en', 'es', 'pt', 'de', 'it', 'ar'] as const) {
      const names = await loadWallpaperNames(language);
      for (const design of WALLPAPER_PACKS.flatMap((pack) => pack.designs)) expect(names.designs[design.key]).toBeTruthy();
    }
  });
});
