import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { GAMUT_KEYS } from '../design/appearance/gamut';
import { effectiveEventWindow, type PackEventDeclaration } from '../utils/decoration-event-window';
import { buildAppearanceCatalog, IOS_CATALOG_PATH, IOS_CATALOG_SWIFT_PATH, renderAppearanceCatalog, renderAppearanceCatalogSwift } from '../scripts/sync-appearance-catalog-ios';

const read = (path: string): string => readFileSync(resolve(__dirname, '../../..', path), 'utf8');
const sdkCopy = (): string => read(IOS_CATALOG_PATH);

/** #16266 — la forme minimale d'un pack source, lue sans présupposer que `bundled` existe encore dans les types. */
type SourcePackLike = {
  readonly slug: string;
  readonly bundled?: unknown;
  readonly installedByDefault?: unknown;
  readonly event?: { readonly id?: unknown };
  readonly designs?: readonly unknown[];
  readonly rings?: readonly unknown[];
  readonly frames?: readonly unknown[];
};

const sourcePacks = (relative: string): readonly SourcePackLike[] =>
  (JSON.parse(readFileSync(resolve(__dirname, '../design/appearance', relative), 'utf8')) as { readonly packs: readonly SourcePackLike[] }).packs;

const itemsOf = (pack: unknown, field: 'designs' | 'rings' | 'frames'): readonly unknown[] => {
  if (typeof pack !== 'object' || pack === null) return [];
  const value = (pack as Record<string, unknown>)[field];
  return Array.isArray(value) ? value : [];
};

const isAnimatedItem = (item: unknown): boolean => {
  if (typeof item !== 'object' || item === null) return false;
  const record = item as Record<string, unknown>;
  return 'lottie' in record || 'decor' in record || 'motion' in record || (typeof record.key === 'string' && record.key.endsWith('-anime'));
};

const isSeasonalPack = (pack: SourcePackLike): boolean =>
  pack.event?.id === 'christmas' || pack.event?.id === 'new-year' || pack.slug.includes('noel') || pack.slug.includes('nouvel-an');

const bundledOf = (pack: unknown): unknown => (typeof pack === 'object' && pack !== null ? (pack as Record<string, unknown>).bundled : undefined);

const CATEGORIES = [
  { key: 'wallpapers', source: 'wallpapers/designs.json', field: 'designs' as const },
  { key: 'banners', source: 'banners/designs.json', field: 'designs' as const },
  { key: 'rings', source: 'avatar-rings/rings.json', field: 'rings' as const },
  { key: 'bannerFrames', source: 'banner-frames/frames.json', field: 'frames' as const },
] as const;

const bearingCount = (packs: readonly unknown[], field: 'designs' | 'rings' | 'frames', animated: boolean): number =>
  packs.filter((pack) => itemsOf(pack, field).some((item) => isAnimatedItem(item) === animated)).length;

const slugsOf = (catalog: unknown, key: string): readonly string[] => {
  const value = typeof catalog === 'object' && catalog !== null ? (catalog as Record<string, unknown>)[key] : undefined;
  return Array.isArray(value) ? value.map((pack) => (pack as { readonly slug: string }).slug) : [];
};

describe('la copie iOS du catalogue d’apparence (#10631, § 8.2)', () => {
  it('est identique octet pour octet à la source partagée : le Swift ne dérive pas en silence', () => {
    expect(sdkCopy()).toBe(renderAppearanceCatalog());
  });

  it('est aussi embarquée à l’identique dans le source Swift, qui ne lit aucune ressource SwiftPM', () => {
    expect(read(IOS_CATALOG_SWIFT_PATH)).toBe(renderAppearanceCatalogSwift());
    expect(read(IOS_CATALOG_SWIFT_PATH)).toContain(renderAppearanceCatalog().trimEnd());
  });

  it('porte la gamme de 16 couleurs, les 52 fonds des 11 packs, 23 bannières, 91 contours, 80 cadres de bannière (onze fonds signature d’Essentiels de #24350, collections Meeshy de #15158, packs de Noël — contours, fonds — et bannières assorties de #15553, offres de Noël et du Nouvel An de #16270 et #16271 compris) et les 7 langues', () => {
    const catalog = buildAppearanceCatalog();
    expect(catalog.gamut.map((entry) => entry.key)).toEqual([...GAMUT_KEYS]);
    expect(catalog.wallpapers.flatMap((pack) => pack.designs)).toHaveLength(52);
    expect(catalog.banners.flatMap((pack) => pack.designs)).toHaveLength(23);
    expect(catalog.rings.flatMap((pack) => pack.rings)).toHaveLength(91);
    expect(catalog.bannerFrames.flatMap((pack) => pack.frames)).toHaveLength(80);
    expect(Object.keys(catalog.strings).sort()).toEqual(['ar', 'de', 'en', 'es', 'fr', 'it', 'pt']);
  });

  it('chaque pack porte sa fenêtre EFFECTIVE (#16447) — date écrite gardée, borne absente dérivée, occurrence en cours ou prochaine d’un pack annuel à la date de référence (#16450) — et la déclaration `event` voyage avec elle', () => {
    type Source = { readonly slug: string; readonly event?: PackEventDeclaration; readonly availability?: { readonly startsAt?: string; readonly endsAt?: string } };
    const source = (relative: string): readonly Source[] => (JSON.parse(readFileSync(resolve(__dirname, '../design/appearance', relative), 'utf8')) as { packs: readonly Source[] }).packs;
    const catalog = buildAppearanceCatalog();
    const pairs: readonly [readonly Source[], readonly object[]][] = [
      [source('wallpapers/designs.json'), catalog.wallpapers],
      [source('banners/designs.json'), catalog.banners],
      [source('avatar-rings/rings.json'), catalog.rings],
      [source('banner-frames/frames.json'), catalog.bannerFrames],
    ];
    pairs.forEach(([packs, served]) =>
      packs.forEach((pack, index) => {
        const out = served[index] as Source;
        expect({ slug: out.slug, event: out.event, availability: out.availability }).toEqual({ slug: pack.slug, event: pack.event, availability: effectiveEventWindow(pack) });
      }),
    );
  });
});

describe('l’embarqué iOS réduit aux packs `bundled` (#16266)', () => {
  it('rend, dans chaque catégorie, exactement les packs source avec `bundled === true` — absent ou `false` reste hors embarqué', () => {
    const catalog = buildAppearanceCatalog() as unknown as Record<string, unknown>;
    CATEGORIES.forEach(({ key, source }) => {
      const expected = sourcePacks(source)
        .filter((pack) => pack.bundled === true)
        .map((pack) => pack.slug);
      expect(expected.length).toBeGreaterThan(0);
      expect(slugsOf(catalog, key)).toEqual(expected);
      slugsOf(catalog, key).forEach((slug) => expect(sourcePacks(source).find((pack) => pack.slug === slug)?.bundled).toBe(true));
    });
  });

  it('embarque 2 à 4 packs par catégorie, et 2 à 4 porteurs d’animés et de fixes quand les installés par défaut non saisonniers en comptent assez — un pack mixte compte pour les deux', () => {
    const catalog = buildAppearanceCatalog() as unknown as Record<string, unknown>;
    CATEGORIES.forEach(({ key, source, field }) => {
      const rendered = Array.isArray(catalog[key]) ? (catalog[key] as readonly unknown[]) : [];
      const candidates = sourcePacks(source).filter((pack) => pack.installedByDefault === true && !isSeasonalPack(pack));
      expect(rendered.length).toBeGreaterThanOrEqual(2);
      expect(rendered.length).toBeLessThanOrEqual(4);
      expect(bearingCount(rendered, field, true)).toBeGreaterThanOrEqual(Math.min(2, bearingCount(candidates, field, true)));
      expect(bearingCount(rendered, field, true)).toBeLessThanOrEqual(4);
      expect(bearingCount(rendered, field, false)).toBeGreaterThanOrEqual(Math.min(2, bearingCount(candidates, field, false)));
      expect(bearingCount(rendered, field, false)).toBeLessThanOrEqual(4);
    });
  });

  it('n’embarque jamais un pack saisonnier Noël ou Nouvel An, et la copie committée suit le rendu filtré', () => {
    const catalog = buildAppearanceCatalog() as unknown as Record<string, unknown>;
    const committed = JSON.parse(sdkCopy()) as unknown;
    CATEGORIES.forEach(({ key, source }) => {
      const seasonal = sourcePacks(source).filter(isSeasonalPack);
      expect(seasonal.length).toBeGreaterThan(0);
      seasonal.forEach((pack) => expect(pack.bundled).not.toBe(true));
      expect(slugsOf(catalog, key).some((slug) => seasonal.some((pack) => pack.slug === slug))).toBe(false);
      expect(slugsOf(committed, key)).toEqual(slugsOf(catalog, key));
    });
  });
});
