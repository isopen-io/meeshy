import {
  MEDIA_GRID_MAX_CELLS,
  mediaGridLayout,
  type MediaGridCell,
} from '@meeshy/shared/utils/media-grid';

import { MEDIA_GRID_MAX_WIDTH } from '@/lib/reading-mode/metrics';
import { kindOf } from '@/lib/view/message';
import { formatMediaTime } from '@/lib/view/seek-track';
import type { Attachment } from '@/lib/api/types';

/**
 * LA GRILLE 2/3/4+ D'UN MESSAGE (#6221) — depuis #25144 (décision porteur du
 * 2026-12-20 : « les grilles de médias suivent les ratios de leurs pièces »), la
 * géométrie n'est PLUS un miroir arithmétique de Swift : c'est la loi PARTAGÉE
 * `mediaGridLayout` (`packages/shared/utils/media-grid.ts`, vecteurs communs
 * `media-grid.vectors.json`), que ce fichier CONSOMME sans la réécrire.
 *
 * Ce que le web ajoute, ici et seulement ici : le rapport d'une pièce lu sur ses
 * dimensions (`pieceRatioOf`), le « +N » de la quatrième case (`overflowCount`) et
 * la pose en pourcentage (`mediaGridSlotBox`) qui fait suivre la boîte quand elle
 * rétrécit sous `maxWidth: 100 %`. Les hauteurs FIXES d'avant (180 pour deux
 * pièces, 240 pour trois et quatre) sont retirées avec leur garde de littéraux
 * Swift (`scripts/lib/curve-media-grid.mjs` PARTIE 11).
 *
 * `MEDIA_GRID_MAX_WIDTH` reste dans `reading-mode/metrics.ts` — IMPORTÉ,
 * jamais recopié (§ 5 étape 2 de la spécification « grille de médias »).
 */

/**
 * Hauteur d'une image SEULE dont on ne connaît pas les dimensions (la boîte du
 * solo, `ImageTile`). Une image seule garde SA loi — ses dimensions, sinon cette
 * hauteur — : elle n'est pas une grille, et la décision #25144 ne la touche pas.
 */
export const MEDIA_GRID_SOLO_IMAGE_HEIGHT = 240;
/** `FocalMediaGridLayout.soloVideoMaxHeightRatio` — plafond de hauteur d'une vidéo SEULE, en multiple de la largeur. */
export const MEDIA_GRID_SOLO_VIDEO_MAX_HEIGHT_RATIO = 1.6;
/**
 * Au-delà de quatre pièces visuelles, les suivantes se résument au badge `+N` :
 * c'est le nombre de cases que la loi PARTAGÉE met en page (`MEDIA_GRID_MAX_CELLS`),
 * jamais un second « 4 » écrit ici.
 */
export const MEDIA_GRID_VISIBLE_MAX = MEDIA_GRID_MAX_CELLS;
/** `+Media.swift:533` — le voile de l'overflow. */
export const OVERFLOW_VEIL_OPACITY = 0.5;
/** `+Media.swift:535` — la taille du libellé `+N`. */
export const OVERFLOW_LABEL_SIZE = 22;
/** `+Media.swift:492` — le diamètre du bouton de lecture inline, SEUL puis en grille. */
export const PLAY_DIAMETER_SOLO = 64;
export const PLAY_DIAMETER_MULTI = 44;
/** `+Media.swift:742` — la capsule du badge de durée d'une vignette vidéo. */
export const DURATION_BADGE_OPACITY = 0.6;

/**
 * Le libellé `m:ss` de ce badge, d'une durée en MILLISECONDES — la bulle et la
 * carte d'un contenu (#19334) le partagent.
 *
 * DÉLÈGUE au formateur SOCLE `formatMediaTime` (`seek-track.ts`), le même que
 * lisent le lecteur (`media-transport.ts`), l'aperçu de citation
 * (`quoted-preview.ts`) et la feuille d'accusés (`message-receipts-sheet.tsx`)
 * via `attachmentDurationLabel`. Il PLANCHE (parité iOS `MediaFormat.duration`,
 * défaut `rounding: .down`, lu par le badge de vignette `MeeshyVideoThumbnail
 * .swift:53`) et GARDE le non-fini / négatif en « 0:00 ». L'ancienne jumelle
 * arrondissait (`Math.round`, sans garde) : pour toute durée à fraction ≥ .5 s
 * le badge annonçait UNE seconde de plus que le même fichier partout ailleurs,
 * et une durée indéfinie peignait « NaN:NaN ».
 */
export const videoDurationLabel = (durationMs: number): string => formatMediaTime(durationMs / 1000);

/**
 * LA FORME DE LA GRILLE — une DONNÉE que l'hôte déclare, jamais une branche
 * sur la peau recopiée dans le composant (revue #6169). Les deux sources
 * Swift partagent la loi de mise en page mais PAS la forme :
 * - `box` : UNE boîte noire arrondie, les écarts peints en noir — la bulle
 *   (`BubbleStandardLayout.swift:814-817`, `.background(Color.black)` puis
 *   `.clipShape` sur la grille entière) ;
 * - `tiles` : CHAQUE case arrondie, rien peint entre elles, l'écart laisse
 *   voir le fond du fil — la rangée plate (`FocalAttachmentBlock.swift:203-213`,
 *   `clipShape` sur la cellule, aucun fond de conteneur).
 */
export type MediaGridFrame = 'box' | 'tiles';

/** Une case de la grille, à la largeur de référence : sa place (`x`, `y`), sa taille, et son débordement (0 sauf la dernière visible). */
export type MediaGridSlot = MediaGridCell & { readonly overflowCount: number };

/** La grille d'un message : la boîte (`width` × `height`) et ses cases, en points CSS depuis son coin haut-gauche. */
export type MediaGridPlan = {
  readonly width: number;
  readonly height: number;
  readonly slots: readonly MediaGridSlot[];
};

/**
 * Le RAPPORT d'une pièce (largeur ÷ hauteur de son média), ou `null` quand il est
 * inconnu — dimensions absentes, nulles ou négatives. La loi partagée répond
 * « inconnu » par 4/3 : ce n'est pas à ce fichier de le décider.
 */
export const pieceRatioOf = ({ width, height }: Pick<Attachment, 'width' | 'height'>): number | null =>
  width !== undefined && height !== undefined && width > 0 && height > 0 ? width / height : null;

/**
 * Le rapport qu'une CASE de grille déclare (`data-piece-ratio`) quand son média n'a
 * pas de dimensions : celui que la loi lui donne (`MEDIA_GRID_FALLBACK_RATIO`, 4/3),
 * écrit pour CSS. La déclaration est la donnée que la loi a REÇUE — le dépliage de
 * l'aperçu de l'appui long et le gate navigateur la relisent telle quelle ; un solo
 * sans taille garde, lui, son carré (`pieceAspectRatio`). Un témoin le tient égal à
 * la constante partagée.
 */
export const MEDIA_GRID_UNKNOWN_PIECE_RATIO = '4 / 3';

/**
 * `mediaGridPlan` — LA GRILLE d'un message de deux pièces visuelles ou plus
 * (#25144) : la loi partagée, nourrie du rapport de chaque pièce. `null` pour une
 * pièce seule ou aucune — le solo a ses propres lois (`ImageTile`, `soloVideoSlot`).
 *
 * Seules les QUATRE premières pièces se mettent en page ; le « +N » des suivantes
 * tombe sur la quatrième case (`overflowCount`), le seul endroit où il se lit.
 * `width` n'est donné que par les témoins : la boîte du fil a toujours la largeur
 * de référence du fil.
 */
export function mediaGridPlan({
  pieces,
  width = MEDIA_GRID_MAX_WIDTH,
  spacing,
}: {
  readonly pieces: readonly Pick<Attachment, 'width' | 'height'>[];
  readonly width?: number;
  readonly spacing?: number;
}): MediaGridPlan | null {
  const layout = mediaGridLayout({
    width,
    ratios: pieces.slice(0, MEDIA_GRID_VISIBLE_MAX).map(pieceRatioOf),
    ...(spacing === undefined ? {} : { spacing }),
  });
  if (layout === null) return null;
  const overflow = Math.max(0, pieces.length - MEDIA_GRID_VISIBLE_MAX);
  const last = layout.cells.length - 1;
  return {
    width,
    height: layout.height,
    slots: layout.cells.map((cell, index) => ({ ...cell, overflowCount: index === last ? overflow : 0 })),
  };
}

/** Le nombre de cases RENDUES pour `count` pièces — le reste devient le badge `+N` sur la dernière. */
export const visibleCount = (count: number): number => Math.min(count, MEDIA_GRID_VISIBLE_MAX);

/** La place d'une case dans sa boîte, en POURCENTAGES de celle-ci (`inset-inline-start` : la grille suit le sens de lecture). */
export type MediaGridSlotBox = {
  readonly insetInlineStart: string;
  readonly insetBlockStart: string;
  readonly width: string;
  readonly height: string;
};

const percentOf = (value: number, whole: number): string => `${(value / whole) * 100}%`;

/**
 * `mediaGridSlotBox` — la pose d'une case EN POURCENTAGE de sa boîte. La boîte
 * garde ses proportions (`aspectRatio`) et rétrécit avec son porteur
 * (`maxWidth: 100 %`, #7018) : des cotes en pixels figeraient les cases pendant
 * que la boîte rétrécit, des pourcentages les font suivre — chaque case garde la
 * FORME que la loi lui a donnée, quelle que soit la largeur servie.
 */
export const mediaGridSlotBox = (plan: MediaGridPlan, slot: MediaGridSlot): MediaGridSlotBox => ({
  insetInlineStart: percentOf(slot.x, plan.width),
  insetBlockStart: percentOf(slot.y, plan.height),
  width: percentOf(slot.width, plan.width),
  height: percentOf(slot.height, plan.height),
});

export type VideoSlotSize = { readonly width: number; readonly height: number };

/**
 * `FocalMediaGridLayout.soloVideoSlot(aspectRatio:)` — la vidéo SEULE, sans
 * plafond de largeur (300) mais PLAFONNÉE en hauteur à
 * `MEDIA_GRID_SOLO_VIDEO_MAX_HEIGHT_RATIO` fois la largeur. Repli `16/9`
 * quand la source ne porte aucun ratio connu (`ratio` absent ou nul).
 */
export function soloVideoSlot(ratio: number | undefined): VideoSlotSize {
  const usableRatio = ratio !== undefined && Number.isFinite(ratio) && ratio > 0 ? ratio : 16 / 9;
  const maxHeight = MEDIA_GRID_MAX_WIDTH * MEDIA_GRID_SOLO_VIDEO_MAX_HEIGHT_RATIO;
  const height = Math.min(MEDIA_GRID_MAX_WIDTH / usableRatio, maxHeight);
  const width = Math.min(MEDIA_GRID_MAX_WIDTH, height * usableRatio);
  return { width, height };
}

export type AttachmentPartition = {
  readonly visual: readonly Attachment[];
  readonly audio: readonly Attachment[];
  readonly nonMedia: readonly Attachment[];
};

/**
 * `partitionAttachments` — miroir de `BubbleContentBuilder.swift:221-247` :
 * `visual` (image | vidéo), `audio`, `nonMedia` (fichier | lieu), ORDRE
 * conservé au sein de chaque groupe. Une pièce MASQUÉE (D-41) reste dans
 * `visual`/`audio` à SA position — elle occupe toujours sa case, le rendu du
 * substitut se décide au MONTAGE, pas ici (`maskedAttachment`, `media-
 * grid.tsx`). Le PNG d'un sticker n'entre jamais dans cette fonction : l'hôte
 * (`bubble.tsx`/`focal-row.tsx`) ne l'appelle pas quand `body.kind ===
 * 'sticker'` — cette loi n'a pas à le savoir.
 */
export function partitionAttachments(attachments: readonly Attachment[]): AttachmentPartition {
  const visual: Attachment[] = [];
  const audio: Attachment[] = [];
  const nonMedia: Attachment[] = [];
  for (const attachment of attachments) {
    const kind = kindOf(attachment);
    if (kind === 'image' || kind === 'video') {
      visual.push(attachment);
    } else if (kind === 'audio') {
      audio.push(attachment);
    } else {
      nonMedia.push(attachment);
    }
  }
  return { visual, audio, nonMedia };
}
