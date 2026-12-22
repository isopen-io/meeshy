import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { depthLayersByDistance, parseAppearanceDesign, type AppearanceDepth } from '../types/appearance-design';
import { SIGNATURE_WALLPAPER_KEYS } from '../scripts/compose-signature-wallpapers';
import { WALLPAPER_DEPTH_SOURCE, withWallpaperDepth } from '../scripts/wallpaper-depth';

const DIR = join(__dirname, '../design/appearance');
type Design = { readonly key: string; readonly style: string; readonly depth?: AppearanceDepth };
const packs = (JSON.parse(readFileSync(join(DIR, 'wallpapers/designs.json'), 'utf8')) as { packs: readonly { readonly slug: string; readonly designs: readonly Design[] }[] }).packs;
const designs = packs.flatMap((pack) => pack.designs);
const depthFile = (key: string) => JSON.parse(readFileSync(join(WALLPAPER_DEPTH_SOURCE, `${key}.json`), 'utf8')) as AppearanceDepth;

describe('chaque fond de conversation a de la profondeur et du caractère (#25915)', () => {
  it('les 52 fonds du catalogue portent la profondeur de leur fichier, et passent le contrat d’un fond', () => {
    expect(designs.length).toBeGreaterThanOrEqual(52);
    designs.forEach((design) => {
      expect(design.depth, design.key).toEqual(depthFile(design.key));
      expect(parseAppearanceDesign(design, 'wallpaper'), design.key).not.toBeNull();
    });
  });

  it('aucun fichier de profondeur n’est orphelin : chacun nomme un fond du catalogue', () => {
    const keys = new Set(designs.map((design) => design.key));
    const files = readdirSync(WALLPAPER_DEPTH_SOURCE).filter((name) => name.endsWith('.json')).map((name) => name.slice(0, -5));
    expect(files.filter((key) => !keys.has(key))).toEqual([]);
  });

  it('deux couches derrière la tuile — la lointaine plus lente que la médiane, toutes deux plus lentes que la tuile', () => {
    designs.forEach((design) => {
      const layers = depthLayersByDistance(design as Parameters<typeof depthLayersByDistance>[0]);
      expect(layers.length, design.key).toBe(2);
      expect(layers[0]!.drift, design.key).toBeLessThan(layers[1]!.drift);
      expect(layers[1]!.drift, design.key).toBeLessThan(0.25);
    });
  });

  it('chaque tracé de profondeur reste un murmure lisible, entre 0,06 et 0,12', () => {
    designs.forEach((design) => {
      design.depth!.layers.flatMap((layer) => layer.paths).forEach((path) => {
        expect(path.opacity, design.key).toBeGreaterThanOrEqual(0.06);
        expect(path.opacity, design.key).toBeLessThanOrEqual(0.12);
      });
    });
  });

  it('un fond peint d’un aplat reçoit un fond dégradé ; un fond qui EST un dégradé garde le sien', () => {
    designs.forEach((design) => {
      expect({ key: design.key, backdrop: design.depth!.backdrop !== undefined }).toEqual({ key: design.key, backdrop: design.style !== 'gradient' });
    });
  });

  it('les fichiers des fonds signature, que le fil web charge seuls, portent la même profondeur', () => {
    SIGNATURE_WALLPAPER_KEYS.forEach((key) => {
      const file = JSON.parse(readFileSync(join(DIR, `wallpapers/signature/${key}.json`), 'utf8')) as Design;
      expect(file.depth, key).toEqual(depthFile(key));
    });
  });

  it('poser la profondeur est rejouable : elle va en dernier, remplace l’ancienne, et laisse intact un fond sans fichier', () => {
    const source = mkdtempSync(join(tmpdir(), 'depth-'));
    const depth = { layers: [] } satisfies AppearanceDepth;
    writeFileSync(join(source, 'avec.json'), JSON.stringify(depth));
    const once = withWallpaperDepth({ key: 'avec', depth: { layers: [{ width: 1 }] }, style: 'pattern' }, source);
    expect(Object.keys(once)).toEqual(['key', 'style', 'depth']);
    expect(once.depth).toEqual(depth);
    expect(withWallpaperDepth(once, source)).toEqual(once);
    const without = { key: 'sans', style: 'pattern' };
    expect(withWallpaperDepth(without, source)).toBe(without);
  });
});
