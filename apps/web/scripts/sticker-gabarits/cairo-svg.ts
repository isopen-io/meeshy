/**
 * LE SVG D'UN GABARIT, PRÊT À TOURNER (#23144, lot C3) — iOS rend chacun des
 * deux cents gabarits CoreGraphics en PDF VECTORIEL (`StickerTemplateExport`,
 * MeeshyUITests) ; `pdftocairo -svg` en fait un SVG ; ce module le met dans la
 * forme que lit le tournage des films (`../sticker-lottie/film.ts`).
 *
 * Trois écarts entre ce qu'écrit cairo et ce que lit l'exportateur :
 *
 *   - la TOILE : cairo garde la page du PDF (en points, pas forcément carrée) ;
 *     le film se pose sur le carré de 512 du sticker gardé, celui des zones de
 *     texte (`STICKER_PACK_LIMITS.canvas`). Le dessin est mis à l'échelle et
 *     centré dans ce carré, sans jamais être rogné ;
 *   - le DÉGRADÉ DÉCOUPÉ : CoreGraphics peint un dégradé dans une découpe
 *     (`clip()` puis `drawLinearGradient`, ou un mot qui découpe un dégradé) ;
 *     cairo l'écrit comme un rectangle (`<path>` ou `<rect>`) peint du dégradé, dans un ou plusieurs groupes `clip-path`. L'exportateur
 *     ne sait pas découper : ce rectangle reprend la forme de sa découpe, ce
 *     qui est exact tant que le rectangle couvre la découpe, ce que cairo
 *     garantit (il écrit le rectangle d'emprise de la découpe) ;
 *   - la DÉCOUPE DE PAGE : un rectangle qui couvre toute la toile ne découpe
 *     rien, il disparaît.
 *
 * Une découpe qu'on ne sait pas rendre (deux formes non rectangulaires en
 * intersection, une découpe autour d'autre chose qu'un dégradé) reste dans le
 * document et se déclare dans `lossy` : le juge de parité tranche, et un film
 * faux n'est pas écrit.
 */
import { parsePathData } from '../sticker-lottie/geometry';
import { parseSvg, serializeSvg, type SvgNode } from './svg-tree';

export const GABARIT_CANVAS = 512;

export type NormalizedGabarit = { readonly svg: string; readonly lossy: readonly string[] };

type Clip = { readonly d: string; readonly rule: string; readonly transform: string | undefined };

const clipIdOf = (value: string | undefined): string | undefined => value?.match(/url\(#([^)]+)\)/)?.[1];

/** Les quatre coins d'un rectangle droit, ou nul : la forme d'une découpe de page ou d'emprise. */
function rectangleOf(d: string): { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number } | null {
  const shapes = parsePathData(d).filter((shape) => shape.vertices.length > 1);
  const [only] = shapes;
  if (shapes.length !== 1 || only === undefined) return null;
  const curved = [...only.inTangents, ...only.outTangents].some(([x, y]) => x !== 0 || y !== 0);
  const corners = only.vertices.filter((point, index, all) => index === 0 || point[0] !== all[index - 1]?.[0] || point[1] !== all[index - 1]?.[1]);
  const distinct = corners.filter((point, index) => index < corners.length - 1 || point[0] !== corners[0]?.[0] || point[1] !== corners[0]?.[1]);
  if (curved || distinct.length !== 4) return null;
  const xs = [...new Set(distinct.map(([x]) => x))];
  const ys = [...new Set(distinct.map(([, y]) => y))];
  if (xs.length !== 2 || ys.length !== 2) return null;
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

function clipsOf(defs: readonly SvgNode[]): ReadonlyMap<string, Clip | null> {
  const all = defs.flatMap((node) => node.children).filter((node) => node.name === 'clipPath');
  return new Map(
    all.map((clip) => {
      const [first] = clip.children;
      const paths = clip.children.every((child) => child.name === 'path' && child.children.length === 0);
      const transforms = new Set(clip.children.map((child) => child.attrs['transform']));
      const rules = new Set(clip.children.map((child) => child.attrs['clip-rule'] ?? 'nonzero'));
      // Plusieurs tracés de même repère et de même règle (les glyphes d'un mot qui découpe un dégradé) font UNE forme.
      const joined = first !== undefined && paths && transforms.size === 1 && rules.size === 1;
      return [
        clip.attrs['id'] ?? '',
        joined ? { d: clip.children.map((child) => child.attrs['d'] ?? '').join(' '), rule: first.attrs['clip-rule'] ?? 'nonzero', transform: first.attrs['transform'] } : null,
      ];
    }),
  );
}

type Page = { readonly width: number; readonly height: number };

const coversPage = (clip: Clip, page: Page): boolean => {
  if (clip.transform !== undefined) return false;
  const box = rectangleOf(clip.d);
  return box !== null && box.x0 <= 0 && box.y0 <= 0 && box.x1 >= page.width && box.y1 >= page.height;
};

const withoutClip = (node: SvgNode): SvgNode => ({ ...node, attrs: Object.fromEntries(Object.entries(node.attrs).filter(([key]) => key !== 'clip-path')) });

type Context = { readonly clips: ReadonlyMap<string, Clip | null>; readonly page: Page; readonly lossy: Set<string> };

/** Le dégradé peint au fond d'une chaîne de groupes découpés à un seul enfant, et les découpes traversées. */
function clippedGradient(node: SvgNode, context: Context): { readonly leaf: SvgNode; readonly clips: readonly Clip[] } | null {
  const chain: Clip[] = [];
  let at: SvgNode = node;
  while (at.name === 'g') {
    const keys = Object.keys(at.attrs);
    const clip = context.clips.get(clipIdOf(at.attrs['clip-path']) ?? '');
    const [child, ...rest] = at.children;
    if (keys.length !== 1 || keys[0] !== 'clip-path' || clip == null || child === undefined || rest.length > 0) return null;
    chain.push(clip);
    at = child;
  }
  const painted = (at.name === 'path' || at.name === 'rect') && /^url\(#/.test(at.attrs['fill'] ?? '') && at.attrs['transform'] === undefined && at.attrs['stroke'] === undefined;
  return painted && chain.length > 0 ? { leaf: at, clips: chain } : null;
}

function collapse(node: SvgNode, context: Context): SvgNode {
  const found = clippedGradient(node, context);
  if (found === null) return node;
  // Un dégradé `userSpaceOnUse` se lit dans le repère de la forme peinte : une découpe transformée le déplacerait.
  if (found.clips.some((clip) => clip.transform !== undefined)) return node;
  const shaped = found.clips.filter((clip) => rectangleOf(clip.d) === null);
  if (shaped.length > 1) context.lossy.add('clip-path (intersection)');
  const clip = shaped[shaped.length - 1] ?? (found.clips[found.clips.length - 1] as Clip);
  const GEOMETRY = new Set(['d', 'fill-rule', 'x', 'y', 'width', 'height', 'rx', 'ry']);
  const attrs = Object.fromEntries(Object.entries(found.leaf.attrs).filter(([key]) => !GEOMETRY.has(key)));
  return { name: 'path', attrs: { ...attrs, 'fill-rule': clip.rule, d: clip.d }, children: [] };
}

/** La chaîne de découpes se lit ENTIÈRE, depuis son groupe le plus extérieur, avant toute réécriture de ses enfants. */
function rewrite(node: SvgNode, context: Context): SvgNode {
  const id = clipIdOf(node.attrs['clip-path']);
  const collapsed = id === undefined ? node : collapse(node, context);
  if (collapsed !== node) return collapsed;
  const rebuilt = { ...node, children: node.children.map((child) => rewrite(child, context)) };
  if (id === undefined) return rebuilt;
  const clip = context.clips.get(id);
  if (clip != null && coversPage(clip, context.page)) return withoutClip(rebuilt);
  context.lossy.add('clip-path');
  return rebuilt;
}

function pageOf(root: SvgNode): Page {
  const [, , width = Number.NaN, height = Number.NaN] = (root.attrs['viewBox'] ?? '').split(/[\s,]+/).map(Number);
  if (!(width > 0 && height > 0)) throw new Error(`boîte de vue illisible : « ${root.attrs['viewBox'] ?? ''} »`);
  return { width, height };
}

const round = (value: number): number => Math.round(value * 10000) / 10000;

/** Le plafond d'arrêts d'un dégradé dans le format ouvert (`MAX_COLOUR_STOPS`, `sticker-film-format.ts`). */
export const GABARIT_MAX_STOPS = 32;
/** L'écart, sur un canal de 0 à 1, en deçà duquel un arrêt se déduit de ses voisins : moins d'un demi-niveau sur 255. */
const STOP_TOLERANCE = 0.5 / 255;

type Stop = { readonly node: SvgNode; readonly offset: number; readonly channels: readonly number[] };

const channelsOf = (node: SvgNode): readonly number[] => {
  const parts = (node.attrs['stop-color'] ?? '').match(/rgb\(([^)]+)\)/)?.[1]?.split(',') ?? [];
  const rgb = [0, 1, 2].map((i) => {
    const part = (parts[i] ?? '0').trim();
    return part.endsWith('%') ? parseFloat(part) / 100 : parseFloat(part) / 255;
  });
  return [...rgb, parseFloat(node.attrs['stop-opacity'] ?? '1')];
};

/** Le plus grand écart d'un arrêt intérieur à la droite tirée entre deux arrêts gardés. */
const deviation = (stops: readonly Stop[], from: number, to: number): { readonly index: number; readonly gap: number } => {
  const a = stops[from] as Stop;
  const b = stops[to] as Stop;
  return stops.slice(from + 1, to).reduce(
    (worst, stop, k) => {
      const t = b.offset === a.offset ? 0 : (stop.offset - a.offset) / (b.offset - a.offset);
      const gap = Math.max(...stop.channels.map((c, i) => Math.abs(c - ((a.channels[i] ?? 0) + t * ((b.channels[i] ?? 0) - (a.channels[i] ?? 0))))));
      return gap > worst.gap ? { index: from + 1 + k, gap } : worst;
    },
    { index: -1, gap: 0 },
  );
};

/**
 * Cairo échantillonne un dégradé de CoreGraphics en 129 arrêts ; le format ouvert en admet 32. Les
 * arrêts qui se déduisent de leurs voisins par interpolation se retirent (Douglas-Peucker sur les
 * quatre canaux), puis, si le plafond tient encore, la tolérance double jusqu'à ce qu'il tienne — la
 * perte se déclare alors, et le juge de parité tranche.
 */
export function simplifyStops(stops: readonly SvgNode[], lossy: Set<string>): readonly SvgNode[] {
  const parsed = stops.map((node) => ({ node, offset: parseFloat(node.attrs['offset'] ?? '0'), channels: channelsOf(node) }));
  if (parsed.length <= 2) return stops;
  const keep = (tolerance: number): readonly number[] => {
    const split = (from: number, to: number): readonly number[] => {
      const { index, gap } = deviation(parsed, from, to);
      return index < 0 || gap <= tolerance ? [] : [...split(from, index), index, ...split(index, to)];
    };
    return [0, ...split(0, parsed.length - 1), parsed.length - 1];
  };
  let tolerance = STOP_TOLERANCE;
  let kept = keep(tolerance);
  while (kept.length > GABARIT_MAX_STOPS) {
    tolerance *= 2;
    kept = keep(tolerance);
  }
  if (tolerance > STOP_TOLERANCE) lossy.add('dégradé simplifié');
  return kept.map((index) => (parsed[index] as Stop).node);
}

const isGradient = (node: SvgNode): boolean => node.name === 'linearGradient' || node.name === 'radialGradient';

const simplifyGradients = (node: SvgNode, lossy: Set<string>): SvgNode =>
  isGradient(node)
    ? { ...node, children: simplifyStops(node.children.filter((child) => child.name === 'stop'), lossy) }
    : { ...node, children: node.children.map((child) => simplifyGradients(child, lossy)) };

/** Le SVG de cairo, sur la toile carrée de 512, ses dégradés découpés rendus à leur forme. */
export function normalizeCairoSvg(source: string): NormalizedGabarit {
  const root = parseSvg(source);
  const page = pageOf(root);
  const lossy = new Set<string>();
  const defs = root.children.filter((node) => node.name === 'defs').map((node) => simplifyGradients(node, lossy));
  const context: Context = { clips: clipsOf(defs), page, lossy };
  const body = root.children.filter((node) => node.name !== 'defs').map((node) => rewrite(node, context));
  const scale = GABARIT_CANVAS / Math.max(page.width, page.height);
  const dx = (GABARIT_CANVAS - page.width * scale) / 2;
  const dy = (GABARIT_CANVAS - page.height * scale) / 2;
  const art: SvgNode = { name: 'g', attrs: { transform: `translate(${round(dx)} ${round(dy)}) scale(${round(scale)})` }, children: body };
  const svg: SvgNode = {
    name: 'svg',
    attrs: { xmlns: 'http://www.w3.org/2000/svg', 'xmlns:xlink': 'http://www.w3.org/1999/xlink', width: String(GABARIT_CANVAS), height: String(GABARIT_CANVAS), viewBox: `0 0 ${GABARIT_CANVAS} ${GABARIT_CANVAS}` },
    children: [...defs, art],
  };
  return { svg: serializeSvg(svg), lossy: [...context.lossy].sort() };
}

/**
 * La RÉFÉRENCE du juge : le SVG de cairo TEL QUEL — découpes, glyphes et dégradés compris —, seulement
 * recadré sur le même carré que le film. Le juge compare donc le film au rendu fidèle du PDF de
 * CoreGraphics, jamais à la forme que ce module a réécrite.
 */
export function referenceCairoSvg(source: string): string {
  const root = parseSvg(source);
  const page = pageOf(root);
  const side = Math.max(page.width, page.height);
  const viewBox = `${round((page.width - side) / 2)} ${round((page.height - side) / 2)} ${round(side)} ${round(side)}`;
  return serializeSvg({ ...root, attrs: { ...root.attrs, width: String(GABARIT_CANVAS), height: String(GABARIT_CANVAS), viewBox } });
}

/**
 * La SECONDE référence du juge (constat de l'audit du lot) : le rendu de l'ÉCRAN iOS, voie bitmap, sans
 * les valeurs d'emplacement, posé sur le même carré. La première (`referenceCairoSvg`) vient du même PDF que le film ; elle ne voit
 * pas ce que la capture PDF rend autrement que l'écran (`.clear`, `.sourceIn`, ombres, débord de page).
 */
export function iosReferenceSvg(pngBase64: string, page: { readonly width: number; readonly height: number }): string {
  const side = Math.max(page.width, page.height);
  const viewBox = `${round((page.width - side) / 2)} ${round((page.height - side) / 2)} ${round(side)} ${round(side)}`;
  return serializeSvg({
    name: 'svg',
    attrs: { xmlns: 'http://www.w3.org/2000/svg', width: String(GABARIT_CANVAS), height: String(GABARIT_CANVAS), viewBox },
    children: [{ name: 'image', attrs: { href: `data:image/png;base64,${pngBase64}`, x: '0', y: '0', width: String(page.width), height: String(page.height) }, children: [] }],
  });
}
