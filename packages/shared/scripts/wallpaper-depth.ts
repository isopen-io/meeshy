/**
 * La PROFONDEUR des fonds de conversation (#25915) : un fond dégradé et deux couches qui dérivent plus lentement que
 * la tuile, tracées par `docs/product/fonds-signature/generateur/profondeur.py` dans un fichier par fond
 * (`design/appearance/wallpapers/depth/<clé>.json`).
 *
 * Chaque compositeur de fonds passe ses modèles par `withWallpaperDepth` : la source qu'il rend porte donc déjà la
 * profondeur, et le rejouer ne change pas un octet. Les packs écrits à la main (Essentiels d'origine, Héritages,
 * Nature et ciel, Illustrations, Animés) la reçoivent de `compose-wallpaper-depth.ts`, qui passe sur toute la source.
 * Un client qui ignore `depth` peint la tuile seule, comme avant.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AppearanceDepth } from '../types/appearance-design.js';

export const WALLPAPER_DEPTH_SOURCE = join(dirname(fileURLToPath(import.meta.url)), '../design/appearance/wallpapers/depth');

/** Le modèle, sa profondeur posée EN DERNIER (et l'ancienne retirée) ; inchangé — même objet — s'il n'a pas de fichier. */
export function withWallpaperDepth<Design extends { readonly key: string; readonly depth?: unknown }>(
  design: Design,
  source: string = WALLPAPER_DEPTH_SOURCE,
): Design & { readonly depth?: AppearanceDepth } {
  const path = join(source, `${design.key}.json`);
  if (!existsSync(path)) return design;
  const { depth: _previous, ...rest } = design;
  return { ...rest, depth: JSON.parse(readFileSync(path, 'utf8')) as AppearanceDepth } as Design & { readonly depth: AppearanceDepth };
}
