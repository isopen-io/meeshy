import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { GAMUT_KEYS } from '../design/appearance/gamut';
import { effectiveEventWindow, type PackEventDeclaration } from '../utils/decoration-event-window';
import { buildAppearanceCatalog, IOS_CATALOG_PATH, IOS_CATALOG_SWIFT_PATH, renderAppearanceCatalog, renderAppearanceCatalogSwift } from '../scripts/sync-appearance-catalog-ios';
import { CHRISTMAS_OFFER_SLUGS } from '../scripts/seasonal/slugs';

const read = (path: string): string => readFileSync(resolve(__dirname, '../../..', path), 'utf8');
const sdkCopy = (): string => read(IOS_CATALOG_PATH);

describe('la copie iOS du catalogue d’apparence (#10631, § 8.2)', () => {
  it('est identique octet pour octet à la source partagée : le Swift ne dérive pas en silence', () => {
    expect(sdkCopy()).toBe(renderAppearanceCatalog());
  });

  it('est aussi embarquée à l’identique dans le source Swift, qui ne lit aucune ressource SwiftPM', () => {
    expect(read(IOS_CATALOG_SWIFT_PATH)).toBe(renderAppearanceCatalogSwift());
    expect(read(IOS_CATALOG_SWIFT_PATH)).toContain(renderAppearanceCatalog().trimEnd());
  });

  it('porte la gamme de 16 couleurs, les 46 fonds des 9 packs, 17 bannières, 79 contours, 68 cadres de bannière (onze fonds signature d’Essentiels de #24350, collections Meeshy de #15158, packs de Noël — contours, fonds — et bannières assorties de #15553, offres de Noël et du Nouvel An de #16270 et #16271 compris, MAIS Noël en téléchargement : aucun pack de Noël n’est embarqué) et les 7 langues', () => {
    const catalog = buildAppearanceCatalog();
    expect(catalog.gamut.map((entry) => entry.key)).toEqual([...GAMUT_KEYS]);
    expect(catalog.wallpapers.flatMap((pack) => pack.designs)).toHaveLength(46);
    expect(catalog.banners.flatMap((pack) => pack.designs)).toHaveLength(17);
    expect(catalog.rings.flatMap((pack) => pack.rings)).toHaveLength(79);
    expect(catalog.bannerFrames.flatMap((pack) => pack.frames)).toHaveLength(68);
    expect([...catalog.wallpapers, ...catalog.banners, ...catalog.rings, ...catalog.bannerFrames].map((pack) => pack.slug).filter((slug) => CHRISTMAS_OFFER_SLUGS.includes(slug))).toEqual([]);
    expect([...catalog.wallpapers, ...catalog.banners, ...catalog.rings, ...catalog.bannerFrames].map((pack) => pack.slug).filter((slug) => slug.startsWith('nouvel-an-'))).toHaveLength(8);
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
    // Appariement PAR SLUG, pas par indice : les packs de Noël, filtrés de l’embarqué, décallent les indices.
    pairs.forEach(([packs, served]) => {
      const bySlug = new Map(served.map((entry) => [(entry as Source).slug, entry as Source]));
      packs.forEach((pack) => {
        const out = bySlug.get(pack.slug);
        if (pack.event?.id === 'christmas') {
          expect({ slug: pack.slug, embedded: out !== undefined }).toEqual({ slug: pack.slug, embedded: false });
          return;
        }
        expect({ slug: out?.slug, event: out?.event, availability: out?.availability }).toEqual({ slug: pack.slug, event: pack.event, availability: effectiveEventWindow(pack) });
      });
    });
  });
});
