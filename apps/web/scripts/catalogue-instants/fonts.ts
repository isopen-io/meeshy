/**
 * LES POLICES DES DESSINS DU CATALOGUE (#23589) — celles avec lesquelles leurs
 * textes ont été écrits avant d'être vectorisés, retrouvées par le relevé
 * (`glyph-reader.ts`). Elles sont servies telles quelles, sans aucune
 * modification, sous `public/stickers/catalogue/fonts/` (licences :
 * `fonts/NOTICE.md`) : le client qui écrit une donnée dans un dessin l'écrit
 * dans SA police.
 *
 * Quand un dessin a été écrit dans une police qu'aucune fonderie libre ne sert,
 * sa ligne de donnée a été RÉÉCRITE dans la police libre la plus semblable
 * (#23596, `catalogue-instants/rewrite.ts`) : la liste ne porte que des polices
 * servies.
 *
 * Une police variable sert à une graisse précise : `weight` la règle par l'axe
 * `wght`. Une police statique a `weight: null`.
 */
import { fileURLToPath } from 'node:url';

import type { ReadableFont } from './glyph-reader';

export const CATALOGUE_FONTS_DIR = fileURLToPath(new URL('../../public/stickers/catalogue/fonts', import.meta.url));

type CatalogueFont = { readonly id: string; readonly file: string; readonly weight: number | null };

/** L'identifiant d'une police est stable : il voyage dans l'index que lisent les clients. */
export const CATALOGUE_FONTS: readonly CatalogueFont[] = [
  { id: 'quicksand-700', file: 'quicksand.ttf', weight: 700 },
  { id: 'quicksand-600', file: 'quicksand.ttf', weight: 600 },
  { id: 'baloo2-800', file: 'baloo2.ttf', weight: 800 },
  { id: 'bungee', file: 'bungee.ttf', weight: null },
  { id: 'anton', file: 'anton.ttf', weight: null },
  { id: 'permanent-marker', file: 'permanent-marker.ttf', weight: null },
  { id: 'bebas-neue', file: 'bebas-neue.ttf', weight: null },
  { id: 'bangers', file: 'bangers.ttf', weight: null },
  { id: 'fredoka-700', file: 'fredoka.ttf', weight: 700 },
  { id: 'gloria-hallelujah', file: 'gloria-hallelujah.ttf', weight: null },
  { id: 'caveat-700', file: 'caveat.ttf', weight: 700 },
  { id: 'luckiest-guy', file: 'luckiest-guy.ttf', weight: null },
  { id: 'parisienne', file: 'parisienne.ttf', weight: null },
  { id: 'patrick-hand', file: 'patrick-hand.ttf', weight: null },
  { id: 'share-tech-mono', file: 'share-tech-mono.ttf', weight: null },
  { id: 'orbitron-800', file: 'orbitron.ttf', weight: 800 },
  { id: 'courier-prime-700', file: 'courier-prime-700.ttf', weight: null },
  { id: 'caveat-brush', file: 'caveat-brush.ttf', weight: null },
  { id: 'covered-by-your-grace', file: 'covered-by-your-grace.ttf', weight: null },
  { id: 'knewave', file: 'knewave.ttf', weight: null },
  { id: 'rye', file: 'rye.ttf', weight: null },
  { id: 'special-elite', file: 'special-elite.ttf', weight: null },
  { id: 'rock-salt', file: 'rock-salt.ttf', weight: null },
  { id: 'gochi-hand', file: 'gochi-hand.ttf', weight: null },
  { id: 'allura', file: 'allura.ttf', weight: null },
  { id: 'tilt-neon', file: 'tilt-neon.ttf', weight: null },
  { id: 'finger-paint', file: 'finger-paint.ttf', weight: null },
  { id: 'londrina-sketch', file: 'londrina-sketch.ttf', weight: null },
  { id: 'cabin-sketch-700', file: 'cabin-sketch-700.ttf', weight: null },
  { id: 'pinyon-script', file: 'pinyon-script.ttf', weight: null },
  { id: 'neonderthaw', file: 'neonderthaw.ttf', weight: null },
  { id: 'rubik-wet-paint', file: 'rubik-wet-paint.ttf', weight: null },
  { id: 'space-mono-700', file: 'space-mono-700.ttf', weight: null },
];

export const readableCatalogueFonts = (): readonly ReadableFont[] =>
  CATALOGUE_FONTS.map((font) => ({ id: font.id, file: `${CATALOGUE_FONTS_DIR}/${font.file}`, weight: font.weight }));
