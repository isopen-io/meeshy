import { describe, expect, test } from 'bun:test';

import sourceWallpapers from '@meeshy/shared/design/appearance/wallpapers/designs.json';

import { findWallpaperDesign, loadWallpaperNames, visibleWallpaperPacks, WALLPAPER_PACKS } from './wallpaper-catalog';

type SourcePack = {
  readonly slug: string;
  readonly order: number;
  readonly bundled?: unknown;
  readonly installedByDefault?: unknown;
  readonly event?: { readonly id?: unknown };
  readonly designs?: readonly unknown[];
};
const sourcePacks = sourceWallpapers.packs as unknown as readonly SourcePack[];

const isAnimatedDesign = (design: unknown): boolean =>
  typeof design === 'object' && design !== null && 'lottie' in design;
const isSeasonalPack = (pack: SourcePack): boolean =>
  pack.event?.id === 'christmas' || pack.event?.id === 'new-year' || pack.slug.includes('noel') || pack.slug.includes('nouvel-an');
const bearingCount = (packs: readonly SourcePack[], animated: boolean): number =>
  packs.filter((pack) => (pack.designs ?? []).some((design) => isAnimatedDesign(design) === animated)).length;

describe('les modèles de fond embarqués', () => {
  test('onze packs et cinquante-deux modèles que le contrat lit tous — les fonds de Noël (#15553), les deux collections Meeshy (#15158), les fonds du Nouvel An (#16271), puis les onze fonds signature d’Essentiels (#24350)', () => {
    expect(WALLPAPER_PACKS.map((pack) => pack.slug)).toEqual(['essentiels', 'heritages', 'nature-et-ciel', 'illustrations', 'animes', 'fonds-noel', 'fonds-noel-vivants', 'meeshy-fonds', 'meeshy-fonds-vivants', 'nouvel-an-fonds', 'nouvel-an-fonds-vifs']);
    expect(WALLPAPER_PACKS.flatMap((pack) => pack.designs)).toHaveLength(52);
  });

  test('les fonds de Noël, un par thème, se trouvent par leur pack ; les animés portent leur film (#15553)', () => {
    expect(['flocons-cristal', 'guirlande-etoilee', 'sucre-d-orge-raye'].map((key) => findWallpaperDesign('fonds-noel', key)?.style)).toEqual(['pattern', 'pattern', 'pattern']);
    expect(['neige-de-noel', 'ampoules-de-noel', 'etincelles-atelier'].map((key) => findWallpaperDesign('fonds-noel-vivants', key)?.lottie !== undefined)).toEqual([true, true, true]);
    expect(visibleWallpaperPacks(new Set()).map((pack) => pack.slug)).not.toContain('fonds-noel');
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

describe('l’embarqué web réduit aux packs `bundled` (#16266)', () => {
  test('WALLPAPER_PACKS ne contient que les packs source avec `bundled === true`, 2 à 4, jamais un saisonnier', () => {
    const bundled = sourcePacks.filter((pack) => pack.bundled === true);
    expect(bundled.length).toBeGreaterThan(0);
    expect(WALLPAPER_PACKS.map((pack) => pack.slug)).toEqual(bundled.map((pack) => pack.slug));
    expect(WALLPAPER_PACKS.length).toBeGreaterThanOrEqual(2);
    expect(WALLPAPER_PACKS.length).toBeLessThanOrEqual(4);
    WALLPAPER_PACKS.forEach((pack) => expect(sourcePacks.find((candidate) => candidate.slug === pack.slug)?.bundled).toBe(true));
    expect(WALLPAPER_PACKS.some((pack) => isSeasonalPack(sourcePacks.find((candidate) => candidate.slug === pack.slug) ?? { slug: pack.slug }))).toBe(false);
  });

  test('au moins un porteur d’animés et un porteur de fixes, 2 quand les installés par défaut non saisonniers en comptent assez', () => {
    const bundled = sourcePacks.filter((pack) => pack.bundled === true);
    const candidates = sourcePacks.filter((pack) => pack.installedByDefault === true && !isSeasonalPack(pack));
    expect(bearingCount(bundled, true)).toBeGreaterThanOrEqual(Math.min(2, bearingCount(candidates, true)));
    expect(bearingCount(bundled, true)).toBeLessThanOrEqual(4);
    expect(bearingCount(bundled, false)).toBeGreaterThanOrEqual(Math.min(2, bearingCount(candidates, false)));
    expect(bearingCount(bundled, false)).toBeLessThanOrEqual(4);
  });
});
