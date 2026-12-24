import type { RailSide } from './call-controls-disposition';
import type { SelfTileCorner, TileFootprint, TileSize } from './call-self-tile';

/**
 * **UN RAIL NE MASQUE JAMAIS MA VIGNETTE** (#17327, #17429) — la planche P2
 * pose ma vignette en haut à droite, AU-DESSUS du rail « l'appel ». Le rail du
 * côté de ma vignette se DÉCALE, l'autre ne bouge pas :
 *
 * 1. SOUS ma vignette en coin haut, AU-DESSUS d'elle en coin bas, tant que la
 *    bande qui reste en vaut la peine ({@link RAIL_MIN_BAND}) — le rail y
 *    reste centré et, s'il est plus long qu'elle, y défile au doigt ;
 * 2. sinon (écran debout trop court) À CÔTÉ d'elle, vers l'intérieur, sur toute
 *    la hauteur mais au-dessus de la pilule, qui ne tient plus entre deux rails ;
 * 3. mais jamais SUR l'autre rail (écran étroit, #24247) : tant que la bande
 *    garde une cellule entière, le rail y reste et défile.
 *
 * **En paysage, le rail reste à son bord** (L2.8, décision porteur du 2026-11-13,
 * #17965 point 1) : c'est ma vignette du duo qui lui cède le coin
 * (`selfTileRailShift`, `call-self-tile.ts`), et l'écran le dit dans l'empreinte
 * qu'il remet (`yields`), ouverte comme pendant la sortie des rails.
 *
 * Les mesures sont celles de la zone des rails (`call-rails.tsx`) : 3,5 rem
 * sous la zone sûre ({@link RAILS_TOP}), 7 rem au-dessus d'elle pour la
 * pilule légendée ({@link RAILS_PILL_CLEARANCE}), jusqu'au pied de l'écran dès 35 rem de
 * large ({@link RAILS_BESIDE_PILL_WIDTH}) — et au-dessus de la pilule quand elle
 * monte sous un rail ({@link railsFoot}).
 *
 * Elle n'importe rien à l'exécution : elle vit dans le chunk des rails
 * (`budgets.json` › `call_rails`), à qui l'écran d'appel REMET ma vignette
 * (`selfTileFootprint`, `call-self-tile.ts`) et l'écran.
 */

export const RAILS_TOP = 56;

export const RAILS_PILL_CLEARANCE = 112;

export const RAILS_BESIDE_PILL_WIDTH = 560;

export const RAIL_TILE_GAP = 8;

/** La cellule d'un bouton de rail (#24247, `cellWidth` d'iOS) : son disque de 44, 4 puis sa légende de 16 ; large d'autant. */
export const RAIL_CELL = 64;

/** La largeur d'un rail : sa cellule et 8 de verre de chaque côté. */
export const RAIL_WIDTH = RAIL_CELL + 16;

/** La longueur d'un rail : ses cellules, 8 entre elles, 8 de verre autour (`CallActionRail`). */
export const railLength = (count: number): number => (count <= 0 ? 0 : count * RAIL_CELL + (count - 1) * 8 + 16);

/** La plus petite bande où un rail reste un rail : deux boutons entiers. */
export const RAIL_MIN_BAND = railLength(2);

/** Ce que le rail d'un bord laisse à ma vignette : en haut, en bas, et vers l'intérieur depuis son bord. */
export type RailClearance = { readonly top: number; readonly bottom: number; readonly inline: number };

export type RailsClearance = Readonly<Record<RailSide, RailClearance>>;

export const NO_RAIL_CLEARANCE: RailClearance = { top: 0, bottom: 0, inline: 0 };

const sideOf = (corner: SelfTileCorner, rtl: boolean): RailSide => (corner.endsWith('right') !== rtl ? 'trailing' : 'leading');

/** Ce qu'un rail prend depuis son bord : 12 de marge et sa largeur (`call-rails.tsx`). */
const RAIL_REACH = 12 + RAIL_WIDTH;

const defaultFoot = (viewport: TileSize): number => (viewport.width >= RAILS_BESIDE_PILL_WIDTH ? 0 : RAILS_PILL_CLEARANCE);

type FootInput = {
  readonly pill: { readonly left: number; readonly right: number; readonly top: number } | null;
  readonly stage: { readonly left: number; readonly right: number; readonly bottom: number };
  readonly viewport: TileSize;
};

/**
 * Le pied des rails, mesuré depuis le bas de la scène : celui de la pilule au repos, ou AU-DESSUS d'elle quand
 * elle monte (les sous-titres qu'elle porte, `(…)` ouvert, #24206) et passe sous un rail.
 */
export function railsFoot({ pill, stage, viewport }: FootInput): number {
  const base = defaultFoot(viewport);
  if (pill === null || (pill.left >= stage.left + RAIL_REACH && pill.right <= stage.right - RAIL_REACH)) return base;
  return Math.max(base, Math.round(stage.bottom - pill.top) + RAIL_TILE_GAP);
}

function clearanceFor(tile: TileFootprint, viewport: TileSize, inset: number, length: number, foot: number): RailClearance {
  const areaBottom = viewport.height - foot;
  const onTop = tile.corner.startsWith('top');
  const clear = Math.max(0, onTop ? tile.y + tile.height + RAIL_TILE_GAP - RAILS_TOP : areaBottom - tile.y + RAIL_TILE_GAP);
  const band = areaBottom - RAILS_TOP - clear;
  const fromEdge = tile.corner.endsWith('right') ? viewport.width - inset - tile.x : tile.x + tile.width;
  const inline = fromEdge + RAIL_TILE_GAP;
  const crosses = 2 * RAIL_REACH + inline > viewport.width - inset;
  if (band >= Math.min(length, crosses ? railLength(1) : RAIL_MIN_BAND)) return onTop ? { top: clear, bottom: 0, inline: 0 } : { top: 0, bottom: clear, inline: 0 };
  return { top: 0, bottom: foot === 0 ? RAILS_PILL_CLEARANCE : 0, inline };
}

type ClearanceInput = {
  readonly tile: TileFootprint | null;
  readonly viewport: TileSize;
  /** Ce que la colonne du journal retire à la scène (W1) : ma vignette s'y mesure (`selfTileFootprint`), et le rail de fin s'arrête déjà à elle. */
  readonly inset?: number;
  readonly rtl: boolean;
  /** La longueur de chaque rail ({@link railLength}). */
  readonly lengths: Readonly<Record<RailSide, number>>;
  /** Le pied des rails ({@link railsFoot}) ; absent, celui de la pilule au repos. */
  readonly foot?: number;
};

export function railsClearance({ tile, viewport, inset = 0, rtl, lengths, foot = defaultFoot(viewport) }: ClearanceInput): RailsClearance {
  const none: RailsClearance = { leading: NO_RAIL_CLEARANCE, trailing: NO_RAIL_CLEARANCE };
  if (tile === null || tile.yields === true) return none;
  const side = sideOf(tile.corner, rtl);
  return { ...none, [side]: clearanceFor(tile, viewport, inset, lengths[side], foot) };
}
