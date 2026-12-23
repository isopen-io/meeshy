import { depthLayersByDistance, type AppearanceDesign, type DesignStroke } from '@meeshy/shared/types/appearance-design';
import { designTileSvg, designToSvg, type AppearanceScheme } from '@meeshy/shared/utils/appearance-svg';

/**
 * **CE QU'UN MODÈLE PEINT, COUCHE PAR COUCHE** (#10631, profondeur #25916) — des
 * styles en ligne tirés du rendu de référence (`designToSvg` / `designTileSvg`,
 * `@meeshy/shared`), jamais d'un second peintre.
 *
 * Un modèle sans profondeur reste UNE couche, comme avant. Un modèle qui porte
 * `depth` se peint comme la référence : le fond (dégradé de profondeur, sinon
 * l'aplat), puis chaque couche de la plus lointaine à la plus proche, puis la
 * forme ; chaque couche est une image TRANSPARENTE à elle, pour dériver seule
 * sous le fil. La transparence s'obtient en peignant le fond de la pièce en
 * `none` : c'est exact tant qu'aucun trait n'emprunte la couleur du fond. Un
 * modèle qui le fait est rendu ENTIER par la référence, fixe.
 */
export type BackdropStyle = {
  readonly backgroundColor: string;
  readonly backgroundImage?: string;
  readonly backgroundSize?: string;
  readonly backgroundRepeat?: string;
  readonly backgroundPosition?: string;
};

export type LayerStyle = {
  readonly backgroundImage: string;
  readonly backgroundSize: string;
  readonly backgroundRepeat: string;
  readonly backgroundPosition: string;
};

/** `drift` : la couche glisse de `factor` px par px défilé, modulo `period` (la hauteur de sa tuile, en px CSS). */
export type BackdropLayer = { readonly style: LayerStyle; readonly drift?: { readonly period: number; readonly factor: number } };

export type DesignPaint = {
  /** Le modèle sur UN élément (vignettes, et tout fond qui ne dérive pas) : ses couches empilées en arrière-plans multiples. */
  readonly flat: BackdropStyle;
  /** La tuile droite d'un modèle sans profondeur : l'élément entier dérive à ×0,25 (#24363). */
  readonly driftPeriod?: number;
  readonly depth?: { readonly ground: BackdropStyle; readonly layers: readonly BackdropLayer[] };
};

export const TILE_DRIFT = 0.25;

const SCENE_WIDTH = 360;
const SCENE_HEIGHT = 760;
const ROTATED_SIDE = 1200;
const CLEAR = 'none';

type Args = { readonly design: AppearanceDesign; readonly scheme: AppearanceScheme; readonly accent: string };
type Piece = { readonly width: number; readonly height: number; readonly scale: number; readonly rotation: number; readonly paths: readonly DesignStroke[] };

/** Les parenthèses aussi sont échappées : une `url()` en contient (`fill="url(#…)"`), et une liste d'arrière-plans se coupe sans ambiguïté. */
const dataUrl = (svg: string): string => `url("data:image/svg+xml;utf8,${encodeURIComponent(svg).replace(/[()]/g, (paren) => (paren === '(' ? '%28' : '%29'))}")`;

const cover = (svg: string, position: string): LayerStyle => ({ backgroundImage: dataUrl(svg), backgroundSize: 'cover', backgroundRepeat: 'no-repeat', backgroundPosition: position });

const anchorPosition = (design: AppearanceDesign): string =>
  design.scene?.anchor === 'bottom-end' ? 'right bottom' : design.scene === undefined ? 'center' : 'center bottom';

const sceneCover = (args: Args): string => designToSvg({ ...args, width: SCENE_WIDTH, height: SCENE_HEIGHT });

function shapeOnly(args: Args): BackdropStyle {
  const { design, scheme } = args;
  const base = design.palettes[scheme].base;
  if (design.tile !== undefined && design.tile.rotation === 0) {
    const { width, height, scale } = design.tile;
    return { backgroundColor: base, backgroundImage: dataUrl(designTileSvg(args)), backgroundSize: `${width * scale}px ${height * scale}px`, backgroundRepeat: 'repeat' };
  }
  const side = design.tile === undefined ? null : ROTATED_SIDE;
  const svg = side === null ? sceneCover(args) : designToSvg({ ...args, width: side, height: side });
  return { backgroundColor: base, ...cover(svg, anchorPosition(design)) };
}

const hasDepth = (design: AppearanceDesign): boolean => design.depth !== undefined && (design.depth.backdrop !== undefined || design.depth.layers.length > 0);

const paintsGroundColor = (design: AppearanceDesign): boolean =>
  [...(design.tile?.paths ?? []), ...(design.scene?.paths ?? []), ...(design.depth?.layers ?? []).flatMap((layer) => layer.paths)].some((stroke) => stroke.role === 'base');

const cleared = (args: Args): Args => {
  const { design, scheme } = args;
  const palettes = scheme === 'light' ? { ...design.palettes, light: { ...design.palettes.light, base: CLEAR } } : { ...design.palettes, dark: { ...design.palettes.dark, base: CLEAR } };
  return { ...args, design: { ...design, palettes } };
};

function pieceLayer(args: Args, piece: Piece, drift: number): BackdropLayer {
  const tile = { width: piece.width, height: piece.height, scale: piece.scale, rotation: piece.rotation, paths: [...piece.paths] };
  const alone: AppearanceDesign = { ...args.design, style: 'pattern', tile, scene: undefined, gradient: undefined, depth: undefined };
  if (piece.rotation !== 0) return { style: cover(designToSvg({ ...args, design: alone, width: ROTATED_SIDE, height: ROTATED_SIDE }), 'center') };
  const style: LayerStyle = {
    backgroundImage: dataUrl(designTileSvg({ ...args, design: alone })),
    backgroundSize: `${piece.width * piece.scale}px ${piece.height * piece.scale}px`,
    backgroundRepeat: 'repeat',
    backgroundPosition: '0 0',
  };
  return drift > 0 ? { style, drift: { period: piece.height * piece.scale, factor: drift } } : { style };
}

function shapeLayer(args: Args): BackdropLayer | null {
  const { design } = args;
  if (design.tile !== undefined) return pieceLayer(args, design.tile, TILE_DRIFT);
  if (design.scene !== undefined) return { style: cover(sceneCover({ ...args, design: { ...design, depth: undefined } }), anchorPosition(design)) };
  return null;
}

function groundOf(args: Args): BackdropStyle {
  const { design, scheme } = args;
  const backgroundColor = design.palettes[scheme].base;
  const backdrop = design.depth?.backdrop;
  const source: AppearanceDesign | null =
    design.style === 'gradient'
      ? { ...design, depth: undefined }
      : backdrop === undefined
        ? null
        : { ...design, style: 'gradient', gradient: backdrop, tile: undefined, scene: undefined, depth: undefined };
  return source === null ? { backgroundColor } : { backgroundColor, ...cover(sceneCover({ ...args, design: source }), 'center') };
}

const stacked = (ground: BackdropStyle, layers: readonly BackdropLayer[]): BackdropStyle => {
  const groundLayer: readonly LayerStyle[] =
    ground.backgroundImage === undefined ? [] : [{ backgroundImage: ground.backgroundImage, backgroundSize: 'cover', backgroundRepeat: 'no-repeat', backgroundPosition: 'center' }];
  const painted = [...[...layers].reverse().map((layer) => layer.style), ...groundLayer];
  const list = (field: keyof LayerStyle): string => painted.map((style) => style[field]).join(', ');
  return { backgroundColor: ground.backgroundColor, backgroundImage: list('backgroundImage'), backgroundSize: list('backgroundSize'), backgroundRepeat: list('backgroundRepeat'), backgroundPosition: list('backgroundPosition') };
};

export function paintDesign(args: Args): DesignPaint {
  const { design } = args;
  if (!hasDepth(design)) {
    const flat = shapeOnly(args);
    return design.tile !== undefined && design.tile.rotation === 0 ? { flat, driftPeriod: design.tile.height * design.tile.scale } : { flat };
  }
  if (paintsGroundColor(design)) return { flat: { backgroundColor: design.palettes[args.scheme].base, ...cover(sceneCover(args), anchorPosition(design)) } };
  const ground = groundOf(args);
  const clear = cleared(args);
  const shape = shapeLayer(clear);
  const layers = [...depthLayersByDistance(design).map((layer) => pieceLayer(clear, layer, layer.drift)), ...(shape === null ? [] : [shape])];
  return { flat: stacked(ground, layers), depth: { ground, layers } };
}
