/**
 * Pose la profondeur sur TOUS les fonds de la source (#25915), y compris les packs écrits à la main, et dans les
 * fichiers des fonds signature que le fil web charge seuls (#24363).
 *
 *   python3 docs/product/fonds-signature/generateur/profondeur.py packages/shared/design/appearance/wallpapers/designs.json packages/shared/design/appearance/wallpapers/depth
 *   cd packages/shared && bun scripts/compose-wallpaper-depth.ts
 *
 * Rejouable, et dans n'importe quel ordre avec les autres compositeurs de fonds : ils posent la même profondeur par
 * `withWallpaperDepth`. Ensuite : les copies iOS et Android (`sync-appearance-catalog-{ios,android}.ts`) et la
 * passerelle (`services/gateway/scripts/generate-appearance-packs.ts`).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAppearanceDesign } from '../types/appearance-design.js';
import { SIGNATURE_WALLPAPER_KEYS, SIGNATURE_WALLPAPER_SOURCE } from './compose-signature-wallpapers.js';
import { upsertPacks } from './meeshy-collections/source-packs.js';
import { withWallpaperDepth } from './wallpaper-depth.js';

type SourcePack = { readonly slug: string; readonly designs: readonly { readonly key: string }[] };

const checked = <Design extends { readonly key: string }>(design: Design): Design => {
  if (parseAppearanceDesign(design, 'wallpaper') === null) throw new Error(`${design.key} : sa profondeur ne passe pas le contrat d'un fond`);
  return design;
};

export const withDepthEverywhere = (packs: readonly SourcePack[]): readonly SourcePack[] =>
  packs.map((pack) => ({ ...pack, designs: pack.designs.map((design) => checked(withWallpaperDepth(design))) }));

const isMain = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const path = resolve(dirname(fileURLToPath(import.meta.url)), '../design/appearance/wallpapers/designs.json');
  const text = readFileSync(path, 'utf8');
  const packs = withDepthEverywhere((JSON.parse(text) as { packs: readonly SourcePack[] }).packs);
  writeFileSync(path, upsertPacks(text, packs));
  for (const key of SIGNATURE_WALLPAPER_KEYS) {
    const file = join(SIGNATURE_WALLPAPER_SOURCE, `${key}.json`);
    const design = JSON.parse(readFileSync(file, 'utf8')) as { readonly key: string };
    writeFileSync(file, `${JSON.stringify(checked(withWallpaperDepth(design)), null, 2)}\n`);
  }
  process.stdout.write(`profondeur posée sur ${packs.reduce((total, pack) => total + pack.designs.length, 0)} fonds\n`);
}
