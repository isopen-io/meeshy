import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseAppearanceDesign, parseAppearancePackContract } from '../types/appearance-design';
import { CONVERSATION_DEFAULT_WALLPAPERS, defaultWallpaperFor, SIGNATURE_WALLPAPER_PACK } from '../types/conversation-appearance';
import { buildAppearanceCatalog } from '../scripts/sync-appearance-catalog-ios';
import { SIGNATURE_WALLPAPER_KEYS } from '../scripts/compose-signature-wallpapers';

const DIR = join(__dirname, '../design/appearance');
type Pack = { readonly slug: string; readonly installedByDefault: boolean; readonly removable: boolean; readonly designs: readonly { readonly key: string }[] };
const packs = (JSON.parse(readFileSync(join(DIR, 'wallpapers/designs.json'), 'utf8')) as { packs: readonly Pack[] }).packs;
const essentiels = packs.find((pack) => pack.slug === SIGNATURE_WALLPAPER_PACK);
const strings = (language: string) => JSON.parse(readFileSync(join(DIR, `strings/${language}.json`), 'utf8')) as { designs: Record<string, string> };

describe('les onze fonds signature vivent dans le pack Essentiels, que personne ne retire (#24350)', () => {
  it('Essentiels est installé d’office et ne se retire pas', () => {
    expect(essentiels?.installedByDefault).toBe(true);
    expect(essentiels?.removable).toBe(false);
  });

  it('porte les onze fonds signature, du plus dense au plus épuré, après les quatre modèles d’origine', () => {
    expect(SIGNATURE_WALLPAPER_KEYS).toEqual([
      'signature-prisme', 'signature-alphabets', 'signature-facettes', 'signature-bulles', 'signature-voix', 'signature-diffusion',
      'signature-trame', 'signature-constellation', 'signature-plume', 'signature-routes', 'signature-aurore',
    ]);
    expect(essentiels?.designs.map((design) => design.key)).toEqual(['monogramme', 'chevrons', 'aurore', 'maille', ...SIGNATURE_WALLPAPER_KEYS]);
  });

  it('chaque fond a son fichier, identique à l’entrée du catalogue : le fil web le charge seul, sans le catalogue (#24363)', () => {
    SIGNATURE_WALLPAPER_KEYS.forEach((key) => {
      const file = JSON.parse(readFileSync(join(DIR, `wallpapers/signature/${key}.json`), 'utf8')) as unknown;
      expect(file, key).toEqual(essentiels?.designs.find((design) => design.key === key));
    });
  });

  it('chaque tracé reste un murmure lisible, entre 0,06 et 0,12 : aucun client ne rend un fond invisible', () => {
    SIGNATURE_WALLPAPER_KEYS.forEach((key) => {
      const file = JSON.parse(readFileSync(join(DIR, `wallpapers/signature/${key}.json`), 'utf8')) as { tile?: { paths: readonly { opacity: number }[] } };
      (file.tile?.paths ?? []).forEach((path) => {
        expect(path.opacity, key).toBeGreaterThanOrEqual(0.06);
        expect(path.opacity, key).toBeLessThanOrEqual(0.12);
      });
    });
  });

  it('chaque fond passe le contrat d’un fond, et le pack entier passe celui d’un pack de fonds', () => {
    essentiels?.designs.forEach((design) => expect(parseAppearanceDesign(design, 'wallpaper'), design.key).not.toBeNull());
    expect(parseAppearancePackContract({ domain: 'wallpaper', designs: essentiels?.designs })?.designs).toHaveLength(15);
  });

  it('chaque fond porte un nom dans les sept langues, et aucun ne reprend celui d’un voisin du pack', () => {
    ['fr', 'en', 'es', 'pt', 'de', 'it', 'ar'].forEach((language) => {
      const names = essentiels?.designs.map((design) => strings(language).designs[design.key]) ?? [];
      names.forEach((name) => expect(name, language).toBeTruthy());
      expect(new Set(names).size, language).toBe(names.length);
    });
  });
});

describe('chaque type de conversation s’ouvre sur son fond par défaut (#24350)', () => {
  it('privée → Prisme, groupe → Bulles, publique → Constellation, globale → Routes, diffusion → Diffusion', () => {
    expect(defaultWallpaperFor('direct')).toEqual({ pack: 'essentiels', design: 'signature-prisme' });
    expect(defaultWallpaperFor('group')).toEqual({ pack: 'essentiels', design: 'signature-bulles' });
    expect(defaultWallpaperFor('public')).toEqual({ pack: 'essentiels', design: 'signature-constellation' });
    expect(defaultWallpaperFor('global')).toEqual({ pack: 'essentiels', design: 'signature-routes' });
    expect(defaultWallpaperFor('broadcast')).toEqual({ pack: 'essentiels', design: 'signature-diffusion' });
  });

  it('un type inconnu se lit comme une conversation privée', () => {
    expect(defaultWallpaperFor('un-type-a-venir')).toEqual(defaultWallpaperFor('direct'));
    expect(defaultWallpaperFor(undefined)).toEqual(defaultWallpaperFor('direct'));
  });

  it('chaque fond par défaut existe dans le pack embarqué : aucun client ne peint un fond qu’il n’a pas', () => {
    Object.values(CONVERSATION_DEFAULT_WALLPAPERS).forEach((design) => {
      expect(essentiels?.designs.some((candidate) => candidate.key === design), design).toBe(true);
    });
  });

  it('le catalogue embarqué par iOS et Android porte la même table, donc aucun client ne la recopie', () => {
    expect(buildAppearanceCatalog().conversationDefaults).toEqual({ pack: SIGNATURE_WALLPAPER_PACK, byType: CONVERSATION_DEFAULT_WALLPAPERS });
  });
});
