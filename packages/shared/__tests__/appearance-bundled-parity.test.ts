import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parsePackIndex } from '../types/content-pack-index';

/**
 * #16266 — `bundled` est la seule décision d’embarqué : il vit dans les
 * fichiers sources clients ET dans les `packs.json`, à l’identique, et le
 * schéma du registre le conserve au lieu de l’écarter. Absent ou `false`
 * vaut non embarqué (fail-closed) ; les saisonniers ne sont jamais embarqués.
 */
type SourcePackLike = {
  readonly slug: string;
  readonly bundled?: unknown;
  readonly installedByDefault?: unknown;
  readonly event?: { readonly id?: unknown };
  readonly designs?: readonly unknown[];
  readonly rings?: readonly unknown[];
  readonly frames?: readonly unknown[];
};

type RegistryEntryLike = { readonly slug: string; readonly bundled?: unknown };

const readJson = <T>(path: string): T => JSON.parse(readFileSync(resolve(__dirname, path), 'utf8')) as T;

const sourcePacks = (relative: string): readonly SourcePackLike[] => readJson<{ readonly packs: readonly SourcePackLike[] }>(`../design/appearance/${relative}`).packs;
const registryEntries = (relative: string): readonly RegistryEntryLike[] => readJson<readonly RegistryEntryLike[]>(`../design/appearance/${relative}`);

const itemsOf = (pack: SourcePackLike, field: 'designs' | 'rings' | 'frames'): readonly unknown[] => pack[field] ?? [];

const isAnimatedItem = (item: unknown): boolean => {
  if (typeof item !== 'object' || item === null) return false;
  const record = item as Record<string, unknown>;
  return 'lottie' in record || 'decor' in record || 'motion' in record || (typeof record.key === 'string' && record.key.endsWith('-anime'));
};

const isSeasonalPack = (pack: SourcePackLike): boolean =>
  pack.event?.id === 'christmas' || pack.event?.id === 'new-year' || pack.slug.includes('noel') || pack.slug.includes('nouvel-an');

const CATEGORIES = [
  { name: 'fonds de conversation', source: 'wallpapers/designs.json', registry: 'wallpapers/packs.json', field: 'designs' as const },
  { name: 'images de bannière', source: 'banners/designs.json', registry: 'banners/packs.json', field: 'designs' as const },
  { name: 'contours d’avatar', source: 'avatar-rings/rings.json', registry: 'avatar-rings/packs.json', field: 'rings' as const },
  { name: 'cadres de bannière', source: 'banner-frames/frames.json', registry: 'banner-frames/packs.json', field: 'frames' as const },
] as const;

/** Lit `bundled` sans présupposer que le schéma l’a déjà déclaré. */
const bundledOfEntry = (entry: unknown): unknown =>
  typeof entry === 'object' && entry !== null ? (entry as Record<string, unknown>).bundled : undefined;

const bearingCount = (packs: readonly SourcePackLike[], field: 'designs' | 'rings' | 'frames', animated: boolean): number =>
  packs.filter((pack) => itemsOf(pack, field).some((item) => isAnimatedItem(item) === animated)).length;

describe('la parité `bundled` sources / registre (#16266)', () => {
  it('chaque registre sert, dans l’ordre, tous les slugs de son fichier source (un registre peut porter en plus des packs officiels, comme `nous-deux`)', () => {
    CATEGORIES.forEach(({ source, registry }) => {
      const sourceSlugs = sourcePacks(source).map((pack) => pack.slug);
      expect(registryEntries(registry).map((entry) => entry.slug).filter((slug) => sourceSlugs.includes(slug))).toEqual(sourceSlugs);
    });
  });

  it('`bundled` est identique, pack par pack, entre le fichier source et le `packs.json`', () => {
    CATEGORIES.forEach(({ source, registry }) => {
      const bySlug = new Map(registryEntries(registry).map((entry) => [entry.slug, entry.bundled]));
      sourcePacks(source).forEach((pack) => expect(bySlug.get(pack.slug)).toBe(pack.bundled));
    });
  });

  it('chaque catégorie embarque 2 à 4 packs, et 2 à 4 porteurs d’animés et de fixes quand les installés par défaut non saisonniers en comptent assez — un pack mixte compte pour les deux', () => {
    CATEGORIES.forEach(({ source, field }) => {
      const packs = sourcePacks(source);
      const bundled = packs.filter((pack) => pack.bundled === true);
      const candidates = packs.filter((pack) => pack.installedByDefault === true && !isSeasonalPack(pack));
      expect(bundled.length).toBeGreaterThanOrEqual(2);
      expect(bundled.length).toBeLessThanOrEqual(4);
      expect(bearingCount(bundled, field, true)).toBeGreaterThanOrEqual(Math.min(2, bearingCount(candidates, field, true)));
      expect(bearingCount(bundled, field, true)).toBeLessThanOrEqual(4);
      expect(bearingCount(bundled, field, false)).toBeGreaterThanOrEqual(Math.min(2, bearingCount(candidates, field, false)));
      expect(bearingCount(bundled, field, false)).toBeLessThanOrEqual(4);
      expect(bundled.some((pack) => pack.installedByDefault === true && !isSeasonalPack(pack))).toBe(true);
    });
  });

  it('aucun pack saisonnier Noël ou Nouvel An n’est embarqué, et les packs non embarqués restent au registre', () => {
    CATEGORIES.forEach(({ source, registry }) => {
      const packs = sourcePacks(source);
      const seasonal = packs.filter(isSeasonalPack);
      expect(seasonal.length).toBeGreaterThan(0);
      seasonal.forEach((pack) => expect(pack.bundled).not.toBe(true));
      expect(registryEntries(registry).map((entry) => entry.slug)).toContain(seasonal[0]?.slug);
      expect(packs.some((pack) => pack.bundled !== true)).toBe(true);
    });
  });

  it('`parsePackIndex` conserve `bundled` lu dans les `packs.json` réels, sans refuser d’entrée', () => {
    CATEGORIES.forEach(({ registry }) => {
      const raw = registryEntries(registry);
      const { entries, rejected } = parsePackIndex(raw);
      expect(rejected).toBe(0);
      expect(entries.map((entry) => entry.slug)).toEqual(raw.map((entry) => entry.slug));
      entries.forEach((entry) => expect(bundledOfEntry(entry)).toBe(raw.find((candidate) => candidate.slug === entry.slug)?.bundled));
    });
  });

  it('le schéma distingue `bundled: true`, `bundled: false` et l’absence, et refuse une valeur non booléenne', () => {
    const raw = registryEntries('wallpapers/packs.json');
    const [first] = raw;
    expect(first).toBeDefined();
    const withTrue = parsePackIndex([{ ...first, bundled: true }]);
    expect(withTrue.rejected).toBe(0);
    expect(bundledOfEntry(withTrue.entries[0])).toBe(true);
    const withFalse = parsePackIndex([{ ...first, bundled: false }]);
    expect(withFalse.rejected).toBe(0);
    expect(bundledOfEntry(withFalse.entries[0])).toBe(false);
    const without = parsePackIndex([first]);
    expect(bundledOfEntry(without.entries[0])).toBeUndefined();
    const invalid = parsePackIndex([{ ...first, bundled: 'oui' }]);
    expect(invalid.entries).toEqual([]);
    expect(invalid.rejected).toBe(1);
  });
});
