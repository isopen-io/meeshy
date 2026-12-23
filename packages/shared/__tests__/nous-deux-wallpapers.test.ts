import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseAppearanceDesign, parseAppearancePackContract, type AppearanceDesign } from '../types/appearance-design';
import { PACK_LANGUAGES } from '../types/content-pack';
import { buildAppearanceCatalog } from '../scripts/sync-appearance-catalog-ios';
import { NOUS_DEUX_KEYS, NOUS_DEUX_PACK, readServedWallpaperPacks } from '../scripts/compose-nous-deux-wallpapers';

const DIR = join(__dirname, '../design/appearance');
const served = readServedWallpaperPacks();
const pack = served.find((candidate) => candidate.slug === NOUS_DEUX_PACK);
const designs: readonly AppearanceDesign[] = pack?.designs ?? [];

describe('« Nous deux » : un pack de fonds illustrés SERVI par la passerelle, jamais embarqué (#26002)', () => {
  it('porte un fond par décor demandé, plusieurs pour la lune et la savane', () => {
    expect(NOUS_DEUX_KEYS).toEqual([
      'nous-deux-lune', 'nous-deux-lune-danse', 'nous-deux-savane', 'nous-deux-baobab', 'nous-deux-foret', 'nous-deux-chute',
      'nous-deux-futur', 'nous-deux-thermes', 'nous-deux-montagne', 'nous-deux-saut', 'nous-deux-chambre', 'nous-deux-plage',
      'nous-deux-canape', 'nous-deux-pont', 'nous-deux-aventure', 'nous-deux-aurores', 'nous-deux-neige',
    ]);
    expect(designs.map((design) => design.key)).toEqual(NOUS_DEUX_KEYS);
  });

  it('se lit EN ENTIER par le contrat d’un pack de fonds : la passerelle refuse un contrat dont un seul modèle tombe', () => {
    const contract = parseAppearancePackContract({ domain: 'wallpaper', designs });
    expect(contract?.designs).toHaveLength(NOUS_DEUX_KEYS.length);
    designs.forEach((design) => expect(parseAppearanceDesign(design, 'wallpaper'), design.key).not.toBeNull());
  });

  it('chaque fond est une illustration en profondeur : un ciel en dégradé, deux couches qui dérivent, la scène au premier plan', () => {
    designs.forEach((design) => {
      expect(design.style, design.key).toBe('illustration');
      expect(design.scene?.anchor, design.key).toBe('bottom');
      expect(design.depth?.backdrop, design.key).toBeDefined();
      const drifts = (design.depth?.layers ?? []).map((layer) => layer.drift);
      expect(drifts, design.key).toHaveLength(2);
      expect(drifts[0], design.key).toBeLessThan(drifts[1]);
    });
  });

  it('l’or des bijoux ne suit pas l’accent du lecteur : chaque palette fixe le sien, en clair comme en sombre', () => {
    designs.forEach((design) => {
      expect(design.palettes.light.accent, design.key).toMatch(/^#[0-9A-F]{6}$/);
      expect(design.palettes.dark.accent, design.key).toMatch(/^#[0-9A-F]{6}$/);
    });
  });

  it('n’alourdit aucun client : ni ses fonds ni son pack n’entrent dans le catalogue embarqué', () => {
    const embedded = buildAppearanceCatalog();
    const embeddedKeys = embedded.wallpapers.flatMap((candidate) => (candidate as { designs: readonly { key: string }[] }).designs.map((design) => design.key));
    expect(embedded.wallpapers.map((candidate) => candidate.slug)).not.toContain(NOUS_DEUX_PACK);
    NOUS_DEUX_KEYS.forEach((key) => expect(embeddedKeys, key).not.toContain(key));
  });

  it('a un nom et une description dans les sept langues, et chaque fond un nom', () => {
    PACK_LANGUAGES.forEach((language) => {
      expect(pack?.names[language]?.name, language).toBeTruthy();
      expect(pack?.names[language]?.description, language).toBeTruthy();
      NOUS_DEUX_KEYS.forEach((key) => expect(pack?.designNames[language]?.[key], `${language}/${key}`).toBeTruthy());
    });
  });

  it('se télécharge à l’installation pour un poids mesuré : moins de 400 Ko pour les dix-sept fonds', () => {
    const bytes = readFileSync(join(DIR, `wallpapers/served/${NOUS_DEUX_PACK}.json`)).byteLength;
    expect(bytes).toBeLessThan(400_000);
  });

  it('est gratuit, retirable et non installé d’office : chacun l’ajoute s’il le veut', () => {
    expect(pack?.installedByDefault).toBe(false);
    expect(pack?.removable).toBe(true);
  });
});
