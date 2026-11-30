/**
 * LA GRAINE DU VISUEL D'UNE PUBLICATION SANS MÉDIA (#21166).
 *
 * Une publication Meeshy sans média (post texte, humeur, story sans fond
 * importé) se montre, dans une conversation (#21165) comme dans son image
 * d'aperçu hors Meeshy (#21169), par un visuel façon « Imager » : un FOND tiré
 * des palettes réelles de l'Imager, une ORIENTATION et un MOTIF. Ce visuel est
 * « aléatoire mais STABLE » : la même publication doit se peindre pareil sur
 * le web, iOS, Android et dans l'image OG du serveur, à chaque ouverture.
 *
 * D'où une fonction PURE, sans `Math.random`, sur un hachage DOCUMENTÉ que
 * chaque miroir réécrit à l'identique :
 *
 * 1. `hash = FNV-1a 32 bits` sur les unités de code de l'identifiant
 *    (base `0x811C9DC5`, premier `0x01000193`, multiplication modulo 2³²,
 *    résultat NON SIGNÉ). Un identifiant de publication est un ObjectId
 *    (ASCII hexadécimal) : unités de code et octets UTF-8 coïncident.
 * 2. `paletteIndex = hash mod 14` → `PUBLICATION_VISUAL_PALETTES`.
 * 3. `orientation = ORIENTATIONS[floor(hash / 14) mod 3]` pour un POST ou une
 *    humeur (STATUS) ; une STORY ou un RÉEL est toujours vertical (`story`).
 * 4. `motif = MOTIFS[floor(hash / 42) mod 4]`.
 *
 * Le TYPE ne décide que de l'orientation : la même publication garde sa
 * couleur et son motif partout. Les vecteurs
 * `fixtures/publication-visual-seed.vectors.json` sont le contrat que les
 * miroirs Swift (MeeshySDK) et Kotlin rejouent.
 */
import type { PostType } from '../types/post.js';

/** Les palettes de l'Imager, dans l'ordre de `CARD_PALETTES` (web) et `MessageCardPalette` (iOS). */
export const PUBLICATION_VISUAL_PALETTES = [
  'aurore', 'minuit', 'lagon', 'braise', 'foret', 'velours', 'ardoise',
  'editorial', 'manuscrit', 'neige', 'peche', 'menthe', 'citron', 'lavande',
] as const;

/** Les formats de l'Imager (`CARD_ASPECTS` sans `auto`) qu'un POST ou une humeur peut prendre. */
export const PUBLICATION_VISUAL_ORIENTATIONS = ['portrait', 'square', 'landscape'] as const;

/**
 * Le traitement du fond : `aplat` (le dégradé de la palette seul), `halo` (sa
 * lueur posée en haut), `diagonale` (le dégradé incliné à 135°), `trame` (une
 * trame de points à faible opacité dans l'encre de la palette).
 */
export const PUBLICATION_VISUAL_MOTIFS = ['aplat', 'halo', 'diagonale', 'trame'] as const;

export type PublicationVisualPalette = (typeof PUBLICATION_VISUAL_PALETTES)[number];
export type PublicationVisualOrientation = (typeof PUBLICATION_VISUAL_ORIENTATIONS)[number] | 'story';
export type PublicationVisualMotif = (typeof PUBLICATION_VISUAL_MOTIFS)[number];

export type PublicationVisualSeed = {
  readonly palette: PublicationVisualPalette;
  readonly paletteIndex: number;
  readonly orientation: PublicationVisualOrientation;
  readonly motif: PublicationVisualMotif;
};

const FNV_OFFSET_BASIS = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

export function fnv1a32(value: string): number {
  const hash = Array.from({ length: value.length }, (_, index) => value.charCodeAt(index)).reduce(
    (acc, code) => Math.imul(acc ^ code, FNV_PRIME),
    FNV_OFFSET_BASIS,
  );
  return hash >>> 0;
}

const VERTICAL_TYPES: ReadonlySet<PostType> = new Set<PostType>(['STORY', 'REEL']);

export function publicationVisualSeed(publication: { readonly id: string; readonly type: PostType }): PublicationVisualSeed {
  const hash = fnv1a32(publication.id);
  const palettes = PUBLICATION_VISUAL_PALETTES.length;
  const orientations = PUBLICATION_VISUAL_ORIENTATIONS.length;
  const paletteIndex = hash % palettes;
  const orientation = VERTICAL_TYPES.has(publication.type)
    ? 'story'
    : PUBLICATION_VISUAL_ORIENTATIONS[Math.floor(hash / palettes) % orientations]!;
  return {
    palette: PUBLICATION_VISUAL_PALETTES[paletteIndex]!,
    paletteIndex,
    orientation,
    motif: PUBLICATION_VISUAL_MOTIFS[Math.floor(hash / (palettes * orientations)) % PUBLICATION_VISUAL_MOTIFS.length]!,
  };
}
