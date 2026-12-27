/**
 * LA GRILLE DE MÉDIAS D'UNE BULLE — le site UNIQUE de sa géométrie (#25144,
 * décision porteur 2026-12-20) : « les grilles de médias suivent les ratios de
 * leurs pièces ».
 *
 * L'ancienne loi posait des HAUTEURS FIXES (180 pour deux pièces, 240 pour trois
 * et quatre, cases carrées sur Android) : un portrait 9:16 y était rogné en
 * paysage, un panorama en carré. Chaque pièce garde désormais le RAPPORT de son
 * média (largeur ÷ hauteur), borné à [0,6 ; 1,8] — au-delà, un média n'est plus
 * une vignette mais une bande — et 4/3 quand il est inconnu. Les cases remplissent
 * leur cadre (rognage minimal : le cadre épouse déjà le média).
 *
 *   - 2 pièces : une rangée JUSTIFIÉE — hauteur commune `(largeur utile) ÷ (r0 + r1)`,
 *     largeurs au prorata des rapports, jamais plus basse que 0,3 × largeur (deux
 *     paysages 4/3 se posent côte à côte SANS rognage) ;
 *   - 3 pièces : un héros à gauche (60 % de la largeur utile) dont la hauteur suit
 *     son rapport (au moins 0,55 × largeur), deux cases empilées à droite ;
 *   - 4 pièces et plus : deux rangées justifiées de deux, chacune entre 0,3 et
 *     0,5 × largeur (le même plancher qu'une paire ; le plafond évite une bulle de quatre portraits
 *     haute de deux écrans). Au-delà de quatre, seules les quatre premières comptent
 *     (le « +N » appartient à l'appelant).
 *
 * Une seule pièce, aucune, ou une largeur nulle, négative ou illisible : `null` — le
 * solo a ses propres lois (`BubbleSoloImageFrame`, `soloVideoSlot`), il ne se range
 * pas dans une grille.
 *
 * Précondition de l'appelant : `0 ≤ interstice < largeur`. La loi ne le garde pas
 * (un interstice ≥ la largeur rend des cases de largeur négative) : les appelants
 * posent 2 pt/px/dp, ou 4 dp pour la bulle Android, jamais une valeur lue d'ailleurs.
 *
 * Largeurs en points CSS (= points iOS = dp Android), `x`/`y` depuis le coin
 * haut-gauche de la grille. Fonction PURE : aucun arrondi (la plateforme arrondit
 * au pixel qu'elle peint, jamais avant).
 *
 * Miroirs — toute évolution touche les TROIS plateformes :
 *   - iOS : `MediaGridLayout` (`apps/ios/Meeshy/Features/Focal/Core/MediaGridLayout.swift`),
 *     lu par `FocalMediaGridLayout` (rangée plate) et `BubbleStandardLayout+Media`
 *     (bulle) ;
 *   - Android : `MediaGridLayout` (`:core:model`, `reading/focal/`), lu par
 *     `FocalMediaGrid` (rangée plate) et `BubbleImageGrid` (bulle) ;
 *   - web : `mediaGridPlan` (`apps/web/src/lib/view/media-grid-layout.ts`), qui
 *     CONSOMME cette fonction sans la réécrire.
 * Vecteurs communs : `fixtures/reading-modes/media-grid.vectors.json`.
 */

export const MEDIA_GRID_SPACING = 2;
/** Rapport d'un média dont les dimensions sont inconnues : celui d'une photo d'appareil. */
export const MEDIA_GRID_FALLBACK_RATIO = 4 / 3;
export const MEDIA_GRID_RATIO_MIN = 0.6;
export const MEDIA_GRID_RATIO_MAX = 1.8;
/** Au-delà, les pièces ne se dessinent plus dans la grille (le « +N » est à l'appelant). */
export const MEDIA_GRID_MAX_CELLS = 4;

/** Une rangée n'est jamais plus basse : en dessous, une vignette devient une bande. */
const ROW_MIN_HEIGHT = 0.3;
const HERO_SHARE = 0.6;
const HERO_MIN_HEIGHT = 0.55;
const QUAD_ROW_MAX_HEIGHT = 0.5;

export type MediaGridCell = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

export type MediaGridLayout = {
  readonly height: number;
  readonly cells: readonly MediaGridCell[];
};

export type MediaGridInput = {
  readonly width: number;
  /** Largeur ÷ hauteur de chaque pièce, dans l'ordre ; `null` / absent / nul / négatif = inconnu. */
  readonly ratios: readonly (number | null | undefined)[];
  readonly spacing?: number;
};

const clamp = (value: number, low: number, high: number): number => Math.min(Math.max(value, low), high);

/** Le rapport retenu pour une pièce : celui du média, borné ; 4/3 s'il est inconnu. */
export const mediaGridRatio = (ratio: number | null | undefined): number =>
  clamp(
    typeof ratio === 'number' && Number.isFinite(ratio) && ratio > 0 ? ratio : MEDIA_GRID_FALLBACK_RATIO,
    MEDIA_GRID_RATIO_MIN,
    MEDIA_GRID_RATIO_MAX,
  );

type Row = { readonly height: number; readonly first: number; readonly second: number };

/** Deux pièces sur une rangée : hauteur commune, largeurs au prorata des rapports. */
const justifiedRow = (
  first: number,
  second: number,
  width: number,
  spacing: number,
  heights: { readonly min: number; readonly max: number },
): Row => {
  const usable = width - spacing;
  const firstWidth = (usable * first) / (first + second);
  return {
    height: clamp(usable / (first + second), heights.min * width, heights.max * width),
    first: firstWidth,
    second: usable - firstWidth,
  };
};

const pairLayout = ([first, second]: readonly number[], width: number, spacing: number): MediaGridLayout => {
  const row = justifiedRow(first ?? 1, second ?? 1, width, spacing, { min: ROW_MIN_HEIGHT, max: Infinity });
  return {
    height: row.height,
    cells: [
      { x: 0, y: 0, width: row.first, height: row.height },
      { x: row.first + spacing, y: 0, width: row.second, height: row.height },
    ],
  };
};

const heroLayout = ([hero]: readonly number[], width: number, spacing: number): MediaGridLayout => {
  const usable = width - spacing;
  const heroWidth = usable * HERO_SHARE;
  const height = Math.max(heroWidth / (hero ?? 1), HERO_MIN_HEIGHT * width);
  const cellHeight = (height - spacing) / 2;
  const columnX = heroWidth + spacing;
  return {
    height,
    cells: [
      { x: 0, y: 0, width: heroWidth, height },
      { x: columnX, y: 0, width: usable - heroWidth, height: cellHeight },
      { x: columnX, y: cellHeight + spacing, width: usable - heroWidth, height: cellHeight },
    ],
  };
};

const quadLayout = (ratios: readonly number[], width: number, spacing: number): MediaGridLayout => {
  const heights = { min: ROW_MIN_HEIGHT, max: QUAD_ROW_MAX_HEIGHT };
  const top = justifiedRow(ratios[0] ?? 1, ratios[1] ?? 1, width, spacing, heights);
  const bottom = justifiedRow(ratios[2] ?? 1, ratios[3] ?? 1, width, spacing, heights);
  const bottomY = top.height + spacing;
  return {
    height: bottomY + bottom.height,
    cells: [
      { x: 0, y: 0, width: top.first, height: top.height },
      { x: top.first + spacing, y: 0, width: top.second, height: top.height },
      { x: 0, y: bottomY, width: bottom.first, height: bottom.height },
      { x: bottom.first + spacing, y: bottomY, width: bottom.second, height: bottom.height },
    ],
  };
};

/** La grille d'une bulle de 2 pièces ou plus ; `null` sinon (le solo a ses lois). */
export const mediaGridLayout = ({ width, ratios, spacing = MEDIA_GRID_SPACING }: MediaGridInput): MediaGridLayout | null => {
  if (!(width > 0) || ratios.length < 2) return null;
  const kept = ratios.slice(0, MEDIA_GRID_MAX_CELLS).map(mediaGridRatio);
  if (kept.length === 2) return pairLayout(kept, width, spacing);
  if (kept.length === 3) return heroLayout(kept, width, spacing);
  return quadLayout(kept, width, spacing);
};
