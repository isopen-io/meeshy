/**
 * LA GRAINE DU VISUEL D'UNE PUBLICATION SANS MÉDIA (#21166).
 *
 * Une publication Meeshy sans média (post texte, humeur) se montre, dans une
 * conversation (#21165) comme dans son image d'aperçu hors Meeshy (#21169),
 * par un visuel façon « Imager ». Ce visuel est « aléatoire mais STABLE » : la
 * même publication se peint pareil sur le web, iOS, Android et dans l'image
 * d'aperçu de la passerelle, à chaque ouverture, et ni une modification ni une
 * traduction de son texte ne le change.
 *
 * La loi est celle de la planche validée par le porteur
 * (`docs/product/planche-carte-publication-en-conversation.html` § 5), que
 * chaque miroir réécrit à l'identique :
 *
 * 1. `h = FNV-1a 32 bits` sur les unités de code de l'identifiant (base
 *    `0x811C9DC5`, premier `0x01000193`, multiplication modulo 2³², résultat
 *    NON SIGNÉ). Un ObjectId est ASCII : unités de code et octets coïncident.
 * 2. palette = `h mod 14` → `PUBLICATION_VISUAL_PALETTES` ;
 * 3. typographie = `(h ≫ 4) mod 8` → `PUBLICATION_VISUAL_TYPEFACES` ;
 * 4. inclinaison = `(h ≫ 8) mod 3` → `PUBLICATION_VISUAL_TILTS` (droite, −3°, +3°) ;
 * 5. alignement = `(h ≫ 11) mod 2` → `PUBLICATION_VISUAL_ALIGNMENTS` ;
 * 6. motif = `(h ≫ 13) mod 5` → `PUBLICATION_VISUAL_MOTIFS`.
 *
 * Les décalages sont NON SIGNÉS (`>>>`). La graine ne tire aucun FORMAT : la
 * hauteur de la bulle ne dépend pas de l'identifiant (décision du 2026-11-30).
 * Les vecteurs `fixtures/publication-visual-seed.vectors.json` sont le contrat
 * que les miroirs Swift, Kotlin et la passerelle rejouent ; les couleurs des
 * palettes sont dans `publication-visual-palettes.ts`.
 */

/** Les palettes de l'Imager, dans l'ordre de `CARD_PALETTES` (web) et `MessageCardPaletteID` (iOS). */
export const PUBLICATION_VISUAL_PALETTES = [
  'aurore', 'minuit', 'lagon', 'braise', 'foret', 'velours', 'ardoise',
  'editorial', 'manuscrit', 'neige', 'peche', 'menthe', 'citron', 'lavande',
] as const;

/** Les typographies de l'Imager, dans l'ordre de `CARD_TYPEFACES` (web) et `MessageCardTypefaceID` (iOS). */
export const PUBLICATION_VISUAL_TYPEFACES = ['rond', 'didone', 'plume', 'affiche', 'futur', 'machine', 'marqueur', 'systeme'] as const;

/** Les inclinaisons de l'Imager (`CARD_TILTS`) : droite, puis −3°, puis +3°. */
export const PUBLICATION_VISUAL_TILTS = ['none', 'left', 'right'] as const;

/** Le bloc de texte posé à gauche ou centré (`CARD_DECOR_ALIGNMENTS`). */
export const PUBLICATION_VISUAL_ALIGNMENTS = ['start', 'center'] as const;

/**
 * Le décor : `silence` (aucun), `filet` (un filet d'accent au-dessus du texte),
 * `guillemets` (de grands guillemets à l'accent), `panneau` (le texte sur un
 * panneau translucide), `cadre` (un cadre à l'accent autour du visuel).
 */
export const PUBLICATION_VISUAL_MOTIFS = ['silence', 'filet', 'guillemets', 'panneau', 'cadre'] as const;

export type PublicationVisualPalette = (typeof PUBLICATION_VISUAL_PALETTES)[number];
export type PublicationVisualTypeface = (typeof PUBLICATION_VISUAL_TYPEFACES)[number];
export type PublicationVisualTilt = (typeof PUBLICATION_VISUAL_TILTS)[number];
export type PublicationVisualAlignment = (typeof PUBLICATION_VISUAL_ALIGNMENTS)[number];
export type PublicationVisualMotif = (typeof PUBLICATION_VISUAL_MOTIFS)[number];

/** L'angle de chaque inclinaison, en degrés (sens horaire positif, comme CSS `rotate`). */
export const PUBLICATION_VISUAL_TILT_DEGREES: Readonly<Record<PublicationVisualTilt, number>> = { none: 0, left: -3, right: 3 };

export type PublicationVisualSeed = {
  readonly palette: PublicationVisualPalette;
  readonly paletteIndex: number;
  readonly typeface: PublicationVisualTypeface;
  readonly tilt: PublicationVisualTilt;
  readonly alignment: PublicationVisualAlignment;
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

const pick = <T>(catalog: readonly T[], slice: number): T => catalog[slice % catalog.length]!;

export function publicationVisualSeed(publication: { readonly id: string }): PublicationVisualSeed {
  const h = fnv1a32(publication.id);
  const paletteIndex = h % PUBLICATION_VISUAL_PALETTES.length;
  return {
    palette: PUBLICATION_VISUAL_PALETTES[paletteIndex]!,
    paletteIndex,
    typeface: pick(PUBLICATION_VISUAL_TYPEFACES, h >>> 4),
    tilt: pick(PUBLICATION_VISUAL_TILTS, h >>> 8),
    alignment: pick(PUBLICATION_VISUAL_ALIGNMENTS, h >>> 11),
    motif: pick(PUBLICATION_VISUAL_MOTIFS, h >>> 13),
  };
}
