/**
 * LES MORCEAUX D'UNE ZONE (#23531) — une zone dont la valeur s'écrit en
 * plusieurs endroits du dessin : « Touche pas à / mon frère » sur deux
 * lignes, « 12 » et « 00 » sur les deux volets d'une horloge, « Déjà 02 /
 * h 13 ?! » dans une bulle.
 *
 * La valeur reste UNE : l'expéditeur écrit une seule chose sous la clé de la
 * zone (le texte, l'heure), et le lecteur la répartit entre les morceaux, chacun
 * dans sa boîte et à sa taille, avec la couleur, la graisse, la police et
 * l'inclinaison de la zone :
 *   - `mots` : le texte se coupe entre deux mots, au plus près de la largeur
 *     de chaque morceau ;
 *   - `parts` : la valeur se coupe à son séparateur (« 12:00 » → « 12 », « 00 ») ;
 *   - `heure` : chaque morceau écrit son gabarit, rempli des chiffres de
 *     l'heure saisie (`{h}` 7, `{hh}` 07, `{mm}` 05).
 *
 * La boîte de la zone CONTIENT celles de ses morceaux : un client qui ignore
 * `split` y écrit la valeur entière, sur ses lignes. La loi et la lecture sont
 * dans `sticker-zone-pieces.ts` ; ce fichier ne déclare que les types, pour que
 * `StickerTextZone` les nomme sans cycle.
 */

export const STICKER_ZONE_SPLIT_KINDS = ['mots', 'parts', 'heure'] as const;
export type StickerZoneSplitKind = (typeof STICKER_ZONE_SPLIT_KINDS)[number];

/** Les seuls jetons d'un gabarit : les chiffres de l'heure, qui s'écrivent pareil dans toutes les langues. */
export const STICKER_ZONE_TIME_TOKENS = ['h', 'hh', 'mm'] as const;
export type StickerZoneTimeToken = (typeof STICKER_ZONE_TIME_TOKENS)[number];

export const STICKER_ZONE_SPLIT_LIMITS = {
  minPieces: 2,
  maxPieces: 3,
  maxSeparatorLength: 3,
  maxTemplateLength: 24,
  /**
   * Un morceau écrit plus grand qu'une zone (`STICKER_PACK_LIMITS.maxFontSize`) : les volets d'une horloge
   * portent des chiffres de 150 px. Seul un lecteur qui connaît les morceaux lit cette taille ; la zone qui
   * les contient garde la sienne, que lit aussi un client qui les ignore.
   */
  maxFontSize: 192,
} as const;

export type StickerZonePieceBox = { readonly x: number; readonly y: number; readonly width: number; readonly height: number };

/** Un morceau : sa boîte sur la toile de 512, dans celle de la zone, et la plus grande taille qu'il écrit, sur une ligne. */
export type StickerZonePiece = { readonly box: StickerZonePieceBox; readonly maxFontSize: number };

/** Un morceau qui écrit une heure dans la forme du dessin. */
export type StickerZoneTimePiece = StickerZonePiece & { readonly template: string };

export type StickerZoneSplit =
  | { readonly by: 'mots'; readonly pieces: readonly StickerZonePiece[] }
  | { readonly by: 'parts'; readonly separator: string; readonly pieces: readonly StickerZonePiece[] }
  | { readonly by: 'heure'; readonly pieces: readonly StickerZoneTimePiece[] };
