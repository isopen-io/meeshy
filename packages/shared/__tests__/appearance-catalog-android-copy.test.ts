import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { GAMUT_KEYS } from '../design/appearance/gamut';
import { ANDROID_CATALOG_PATH, ANDROID_LOTTIE_DIR, referencedLottieFiles, renderAppearanceCatalog } from '../scripts/sync-appearance-catalog-android';
import { buildAppearanceCatalog, IOS_CATALOG_PATH } from '../scripts/sync-appearance-catalog-ios';

type SourcePackLike = {
  readonly slug: string;
  readonly bundled?: unknown;
  readonly designs?: readonly unknown[];
  readonly rings?: readonly unknown[];
  readonly frames?: readonly unknown[];
};

const sourcePacks = (relative: string): readonly SourcePackLike[] =>
  (JSON.parse(readFileSync(resolve(__dirname, '../design/appearance', relative), 'utf8')) as { readonly packs: readonly SourcePackLike[] }).packs;

const itemsOf = (pack: SourcePackLike, field: 'designs' | 'rings' | 'frames'): readonly unknown[] => pack[field] ?? [];

/** Les `src` Lottie d’un modèle : couche `lottie` et deux films `decor`, comme `referencedLottieFiles`. */
const lottieSrcsOf = (item: unknown): readonly string[] => {
  if (typeof item !== 'object' || item === null) return [];
  const record = item as Record<string, unknown>;
  const srcOf = (ref: unknown): string | undefined => {
    if (typeof ref !== 'object' || ref === null) return undefined;
    const src = (ref as Record<string, unknown>).src;
    return typeof src === 'string' ? src : undefined;
  };
  const decor = record.decor as Record<string, unknown> | undefined;
  return [srcOf(record.lottie), decor === undefined ? undefined : srcOf(decor.back), decor === undefined ? undefined : srcOf(decor.front)].flatMap((src) =>
    src === undefined ? [] : [src],
  );
};

const CATEGORIES = [
  { key: 'wallpapers', source: 'wallpapers/designs.json', field: 'designs' as const },
  { key: 'banners', source: 'banners/designs.json', field: 'designs' as const },
  { key: 'rings', source: 'avatar-rings/rings.json', field: 'rings' as const },
  { key: 'bannerFrames', source: 'banner-frames/frames.json', field: 'frames' as const },
] as const;

const lottieOfPacks = (packs: readonly SourcePackLike[], field: 'designs' | 'rings' | 'frames'): readonly string[] =>
  [...new Set(packs.flatMap((pack) => itemsOf(pack, field).flatMap(lottieSrcsOf)))].sort();

const read = (path: string): string => readFileSync(resolve(__dirname, '../../..', path), 'utf8');
const androidCopy = (): string => read(ANDROID_CATALOG_PATH);

describe('la copie Android du catalogue d’apparence (#11611)', () => {
  it('est identique octet pour octet à la source partagée : le Kotlin ne dérive pas en silence', () => {
    expect(androidCopy()).toBe(renderAppearanceCatalog());
  });

  it('est aussi identique à la copie iOS : les deux plateformes lisent le même catalogue', () => {
    expect(androidCopy()).toBe(read(IOS_CATALOG_PATH));
  });

  it('porte la version 1, les 16 couleurs, 11 packs de fonds, 5 de bannières, 27 de contours, 25 de cadres (collections Meeshy de #15158, packs de Noël — contours, fonds — et bannières assorties de #15553, offres de Noël et du Nouvel An de #16270 et #16271 compris) et les 7 langues', () => {
    const catalog = JSON.parse(androidCopy()) as ReturnType<typeof buildAppearanceCatalog>;
    expect(catalog.version).toBe(1);
    expect(catalog.gamut.map((entry) => entry.key)).toEqual([...GAMUT_KEYS]);
    expect(catalog.wallpapers).toHaveLength(11);
    expect(catalog.banners).toHaveLength(5);
    expect(catalog.rings).toHaveLength(27);
    expect(catalog.bannerFrames).toHaveLength(25);
    expect(Object.keys(catalog.strings).sort()).toEqual(['ar', 'de', 'en', 'es', 'fr', 'it', 'pt']);
  });
});

describe('l’embarqué Android réduit aux packs `bundled` (#16266)', () => {
  it('compte, dans chaque catégorie, les seuls packs `bundled === true` et leurs seuls modèles', () => {
    const catalog = JSON.parse(androidCopy()) as unknown as Record<string, unknown>;
    CATEGORIES.forEach(({ key, source, field }) => {
      const bundled = sourcePacks(source).filter((pack) => pack.bundled === true);
      expect(bundled.length).toBeGreaterThan(0);
      expect(Array.isArray(catalog[key]) ? (catalog[key] as readonly unknown[]).length : -1).toBe(bundled.length);
      const renderedItems = (Array.isArray(catalog[key]) ? (catalog[key] as readonly SourcePackLike[]) : []).reduce(
        (sum, pack) => sum + itemsOf(pack, field).length,
        0,
      );
      expect(renderedItems).toBe(bundled.reduce((sum, pack) => sum + itemsOf(pack, field).length, 0));
    });
  });

  it('ne copie que les Lottie référencés par le rendu filtré — ni plus, ni les Lottie des packs non embarqués', () => {
    const expected = [...new Set(CATEGORIES.flatMap(({ source, field }) => lottieOfPacks(sourcePacks(source).filter((pack) => pack.bundled === true), field)))].sort();
    expect(expected.length).toBeGreaterThan(0);
    expect(referencedLottieFiles(androidCopy())).toEqual(expected);
    const unfiltered = [...new Set(CATEGORIES.flatMap(({ source, field }) => lottieOfPacks(sourcePacks(source), field)))].sort();
    expect(expected.length).toBeLessThan(unfiltered.length);
    const dir = resolve(__dirname, '../../..', ANDROID_LOTTIE_DIR);
    expect(existsSync(dir)).toBe(true);
    expect(readdirSync(dir).sort()).toEqual(expected);
  });
});
