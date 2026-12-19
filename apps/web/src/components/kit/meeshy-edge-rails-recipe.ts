/**
 * K12 · MeeshyEdgeRails — LA RECETTE EN VALEURS (#17724, chantier #17312).
 *
 * Toute mesure d'un rail d'actions vit ici, nulle part ailleurs, et ses lois sont
 * pures : lues sans écran. `styles/kit-edge-rails.css` ne porte aucun nombre, il
 * lit les propriétés `--kit-rail-*` que `meeshy-edge-rails.tsx` écrit depuis cette
 * recette ; `meeshy-edge-rails-recipe.test.ts` les compare aux vecteurs de parité
 * (`docs/product/kit/K12-MeeshyEdgeRails.vectors.json`), lus aussi par iOS et Android.
 *
 * Aucun type d'écran, aucune chaîne traduite : l'hôte choisit les actions, leur
 * ordre, leurs mots, la présentation et la visibilité.
 */
export type MeeshyEdgeRailSide = 'leading' | 'trailing';
export type MeeshyEdgeRailWidth = 'regular' | 'narrow' | 'tight';
export type MeeshyEdgeRailsPresentation = 'compact' | { readonly labeled: MeeshyEdgeRailWidth };
export type MeeshyEdgeRailsVisibility = 'shown' | 'dimmed' | 'hidden';
export type MeeshyEdgeRailRole = 'normal' | 'destructive';

export type MeeshyEdgeRailClearance = { readonly top: number; readonly bottom: number; readonly inline: number };

export const MEESHY_EDGE_RAIL_NO_CLEARANCE: MeeshyEdgeRailClearance = { top: 0, bottom: 0, inline: 0 };

export const MEESHY_EDGE_RAIL_WIDTHS: readonly MeeshyEdgeRailWidth[] = ['regular', 'narrow', 'tight'];

const DISC = 44;
const COMPACT_PADDING = 5;
const COMPACT_SPACING = 6;
const DIVIDER = 1;
const ROW_SPACING = 4;
const ROW_HEIGHT = 44;
const FOOT_MARGIN = 6;
const FOOT_INSET = 8;
const FOOT_SPACING = 6;
const HEADER_BLOCK = 26;
const SCROLL_TOLERANCE = 0.5;

export const MEESHY_EDGE_RAILS_RECIPE = {
  discSide: DISC,
  compactSpacing: COMPACT_SPACING,
  compactPadding: COMPACT_PADDING,
  compactWidth: DISC + 2 * COMPACT_PADDING,
  dividerHeight: DIVIDER,
  dividerInset: 8,
  compactDividerOpacity: 0.28,
  labeledDividerOpacity: 0.14,
  carriedDotSide: 8,
  carriedDotInset: 6,
  edgeFade: 24,
  labeledRadius: 26,
  rowHeight: ROW_HEIGHT,
  rowRadius: 22,
  rowSpacing: ROW_SPACING,
  glyphSide: 44,
  glyphSize: 20,
  trailingInset: 12,
  headerSize: 12,
  headerTrackingEm: 0.08,
  headerOpacity: 0.75,
  headerTop: 4,
  headerLeading: 10,
  headerBottom: 6,
  headerBlock: HEADER_BLOCK,
  footMargin: FOOT_MARGIN,
  footInset: FOOT_INSET,
  footSpacing: FOOT_SPACING,
  laneForRegular: 250,
  laneForNarrow: 166,
  defaultEdgeInset: 10,
  dimmedOpacity: 0.42,
  disabledOpacity: 0.4,
  itemDimmedOpacity: 0.6,
  slideMs: 300,
  dimMs: 180,
  reducedFadeMs: 150,
  rowTintMs: 200,
  longPressMs: 500,
  longPressMaxMovement: 10,
  rowPressedVeil: 0.22,
  rowHoveredVeil: 0.12,
  litRestFill: 0.94,
  litPressedFill: 0.78,
  tapTarget: 44,
  widths: { regular: 210, narrow: 150, tight: 112 },
  padding: { regular: 10, narrow: 8, tight: 10 },
  glyphGap: { regular: 10, narrow: 4, tight: 10 },
  wordSize: { regular: 15, narrow: 14, tight: 12 },
  wordLines: { regular: 1, narrow: 1, tight: 2 },
} as const;

const R = MEESHY_EDGE_RAILS_RECIPE;

export const meeshyEdgeRailsCompactLength = (count: number, dividers: number): number => {
  if (count <= 0) return 0;
  const elements = count + dividers;
  return count * R.discSide + dividers * R.dividerHeight + (elements - 1) * R.compactSpacing + 2 * R.compactPadding;
};

export const meeshyEdgeRailsFootLength = (count: number): number =>
  count <= 0 ? 0 : R.footMargin + R.dividerHeight + R.footInset + count * R.discSide + (count - 1) * R.footSpacing;

export const meeshyEdgeRailsLabeledLength = (input: {
  readonly count: number;
  readonly footCount: number;
  readonly hasHeader: boolean;
  readonly width?: MeeshyEdgeRailWidth | undefined;
}): number => {
  if (input.count <= 0) return 0;
  return (
    2 * R.padding[input.width ?? 'regular'] +
    (input.hasHeader ? R.headerBlock : 0) +
    input.count * R.rowHeight +
    (input.count - 1) * R.rowSpacing +
    meeshyEdgeRailsFootLength(input.footCount)
  );
};

export const meeshyEdgeRailsLabeledWidth = (lane: number): MeeshyEdgeRailWidth => {
  if (lane >= R.laneForRegular) return 'regular';
  return lane >= R.laneForNarrow ? 'narrow' : 'tight';
};

export type MeeshyEdgeRailSlideInput = {
  readonly side: MeeshyEdgeRailSide;
  readonly isRightToLeft: boolean;
  readonly edgeInset: number;
  readonly safeInset: number;
};

export const meeshyEdgeRailsSlideOffset = ({ side, isRightToLeft, edgeInset, safeInset }: MeeshyEdgeRailSlideInput): number => {
  const travel = R.compactWidth + edgeInset + safeInset;
  return (side === 'leading') !== isRightToLeft ? -travel : travel;
};

export const meeshyEdgeRailsTravel = (input: MeeshyEdgeRailSlideInput & { readonly isAway: boolean; readonly reduceMotion: boolean }): number =>
  !input.isAway || input.reduceMotion ? 0 : meeshyEdgeRailsSlideOffset(input);

export const meeshyEdgeRailsCapacity = (height: number, labeled: boolean): number => {
  const rows = labeled
    ? (height - 2 * R.padding.regular - R.headerBlock + R.rowSpacing) / (R.rowHeight + R.rowSpacing)
    : (height - 2 * R.compactPadding + R.compactSpacing) / (R.discSide + R.compactSpacing);
  return Number.isFinite(rows) ? Math.max(0, Math.floor(rows)) : 0;
};

export const meeshyEdgeRailsScrolls = (length: number, band: number): boolean => length > band + SCROLL_TOLERANCE;

const OPACITY: Readonly<Record<MeeshyEdgeRailsVisibility, number>> = { shown: 1, dimmed: R.dimmedOpacity, hidden: 0 };

export const meeshyEdgeRailsOpacity = (visibility: MeeshyEdgeRailsVisibility): number => OPACITY[visibility];

export const meeshyEdgeRailsIsReadByScreenReader = (visibility: MeeshyEdgeRailsVisibility): boolean => visibility === 'shown';

export const meeshyEdgeRailsServesTouch = (visibility: MeeshyEdgeRailsVisibility): boolean => visibility === 'shown';

export const meeshyEdgeRailsSlideDuration = (reduceMotion: boolean): number => (reduceMotion ? R.reducedFadeMs : R.slideMs);

export const meeshyEdgeRailsDimDuration = (reduceMotion: boolean): number => (reduceMotion ? R.reducedFadeMs : R.dimMs);
