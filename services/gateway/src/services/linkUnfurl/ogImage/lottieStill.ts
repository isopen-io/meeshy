/**
 * LA PREMIÈRE IMAGE D'UN FILM DE CADRE, EN SVG FIXE (#22637).
 *
 * Les films des cadres illustrés (`decor.back` / `decor.front`) et la couche animée d'un
 * contour (`lottie`) sont des films Lottie faits de calques de FORMES : groupes, chemins,
 * ellipses, rectangles, aplats, traits, dégradés, rognages. L'image d'aperçu est fixe ; elle
 * dessine l'image `ip` du film, chaque propriété animée prenant la valeur de sa clé à cet
 * instant. L'ordre est celui du lecteur : le premier calque (et, dans un groupe, la première
 * forme) se pose AU-DESSUS des suivants ; un style s'applique aux formes qui le PRÉCÈDENT.
 *
 * Tout ce qui sort de ce vocabulaire — un calque d'image, de texte ou précomposé, un parent,
 * un cache, un masque, une forme inconnue, une valeur illisible — rend `null` : l'appelant
 * garde l'anneau fixe, l'image de repli de tous les clients. Un dessin approximatif ne
 * remplace jamais un dessin juste.
 */

type Json = Readonly<Record<string, unknown>>;

const isRecord = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** Un échec de lecture : remonte jusqu'à `lottieStillSvg`, qui rend `null`. */
class Unreadable extends Error {}

const fail = (): never => {
  throw new Unreadable();
};

const MAX_ITEMS = 40_000;

/** Les groupes s'emboîtent ; au-delà, le film est illisible plutôt qu'une pile qui déborde. */
const MAX_DEPTH = 32;

type Context = { readonly frame: number; items: number; ids: number };

const numbers = (value: unknown): readonly number[] => (Array.isArray(value) && value.every(isNumber) ? value : fail());

/** La valeur d'une propriété à l'image `frame` : la clé posée à cet instant ou avant, sinon la première. */
function valueAt(prop: unknown, frame: number): unknown {
  if (!isRecord(prop)) return fail();
  if (prop.a !== 1) return prop.k;
  const keys = Array.isArray(prop.k) ? prop.k.filter(isRecord) : [];
  if (keys.length === 0) return fail();
  const reached = keys.filter((key) => isNumber(key.t) && key.t <= frame);
  const key = reached.length > 0 ? reached[reached.length - 1] : keys[0];
  const start = key.s ?? fail();
  return Array.isArray(start) && start.length === 1 && isRecord(start[0]) ? start[0] : start;
}

const scalar = (prop: unknown, ctx: Context, fallback?: number): number => {
  if (prop === undefined && fallback !== undefined) return fallback;
  const value = valueAt(prop, ctx.frame);
  if (isNumber(value)) return value;
  const list = numbers(value);
  return list.length > 0 ? list[0] : fail();
};

const vector = (prop: unknown, ctx: Context, fallback?: readonly number[]): readonly number[] => {
  if (prop === undefined && fallback !== undefined) return fallback;
  if (isRecord(prop) && prop.s === true) return [scalar(prop.x, ctx), scalar(prop.y, ctx)];
  const list = numbers(valueAt(prop, ctx.frame));
  return list.length >= 2 ? list : fail();
};

const round = (value: number): string => String(Math.round(value * 1000) / 1000);

const colorOf = (rgba: readonly number[]): string => {
  const [r = 0, g = 0, b = 0] = rgba;
  const channel = (value: number): string => Math.round(Math.min(1, Math.max(0, value)) * 255).toString(16).padStart(2, '0');
  return `#${channel(r)}${channel(g)}${channel(b)}`;
};

/** La transformation d'un calque ou d'un groupe : position, rotation, inclinaison, échelle, ancre. */
function transformOf(tr: unknown, ctx: Context): { readonly matrix: string; readonly opacity: number } {
  if (tr === undefined) return { matrix: '', opacity: 1 };
  if (!isRecord(tr)) return fail();
  const [px, py] = vector(tr.p, ctx, [0, 0]);
  const [ax, ay] = vector(tr.a, ctx, [0, 0]);
  const [sx, sy] = vector(tr.s, ctx, [100, 100]);
  const rotation = scalar(tr.r ?? tr.rz, ctx, 0);
  const skew = scalar(tr.sk, ctx, 0);
  const skewAxis = scalar(tr.sa, ctx, 0);
  const opacity = scalar(tr.o, ctx, 100) / 100;
  const skewPart = skew === 0 ? '' : ` rotate(${round(-skewAxis)}) skewX(${round(-skew)}) rotate(${round(skewAxis)})`;
  return {
    matrix: `translate(${round(px)} ${round(py)}) rotate(${round(rotation)})${skewPart} scale(${round(sx / 100)} ${round(sy / 100)}) translate(${round(-ax)} ${round(-ay)})`,
    opacity
  };
}

type Geometry = { readonly d: string; readonly wrap: (inner: string) => string };

function pathOf(shape: unknown): string {
  if (!isRecord(shape)) return fail();
  const points = (key: string): readonly (readonly number[])[] => {
    const list = shape[key];
    return Array.isArray(list) && list.every((point) => Array.isArray(point) && point.length >= 2 && point.every(isNumber)) ? (list as readonly (readonly number[])[]) : fail();
  };
  const v = points('v');
  const inTangents = points('i');
  const outTangents = points('o');
  if (v.length === 0) return '';
  if (inTangents.length !== v.length || outTangents.length !== v.length) return fail();
  const segment = (from: number, to: number): string =>
    `C${round(v[from][0] + outTangents[from][0])} ${round(v[from][1] + outTangents[from][1])} ${round(v[to][0] + inTangents[to][0])} ${round(v[to][1] + inTangents[to][1])} ${round(v[to][0])} ${round(v[to][1])}`;
  const body = v.slice(1).map((_, index) => segment(index, index + 1));
  const closing = shape.c === true ? [segment(v.length - 1, 0), 'Z'] : [];
  return [`M${round(v[0][0])} ${round(v[0][1])}`, ...body, ...closing].join('');
}

function ellipsePath(item: Json, ctx: Context): string {
  const [cx, cy] = vector(item.p, ctx);
  const [w, h] = vector(item.s, ctx);
  const rx = w / 2;
  const ry = h / 2;
  return `M${round(cx - rx)} ${round(cy)}A${round(rx)} ${round(ry)} 0 1 0 ${round(cx + rx)} ${round(cy)}A${round(rx)} ${round(ry)} 0 1 0 ${round(cx - rx)} ${round(cy)}Z`;
}

function rectPath(item: Json, ctx: Context): string {
  const [cx, cy] = vector(item.p, ctx);
  const [w, h] = vector(item.s, ctx);
  const r = Math.min(scalar(item.r, ctx, 0), w / 2, h / 2);
  const x = cx - w / 2;
  const y = cy - h / 2;
  if (r <= 0) return `M${round(x)} ${round(y)}H${round(x + w)}V${round(y + h)}H${round(x)}Z`;
  const arc = (tx: number, ty: number): string => `A${round(r)} ${round(r)} 0 0 1 ${round(tx)} ${round(ty)}`;
  return `M${round(x + r)} ${round(y)}H${round(x + w - r)}${arc(x + w, y + r)}V${round(y + h - r)}${arc(x + w - r, y + h)}H${round(x + r)}${arc(x, y + h - r)}V${round(y + r)}${arc(x + r, y)}Z`;
}

type Trim = { readonly start: number; readonly end: number };

/** Le rognage d'un trait, en pourcentage de sa longueur ; `null` : rien n'est rogné. */
function trimOf(item: Json, ctx: Context): Trim | null {
  const s = scalar(item.s, ctx, 0);
  const e = scalar(item.e, ctx, 100);
  const offset = (scalar(item.o, ctx, 0) / 360) * 100;
  const start = Math.min(s, e) + offset;
  const end = Math.max(s, e) + offset;
  return end - start >= 100 ? null : { start, end };
}

function gradientDef(item: Json, ctx: Context): { readonly id: string; readonly def: string } {
  const g = item.g;
  if (!isRecord(g) || !isNumber(g.p)) return fail();
  const count = g.p;
  const raw = numbers(valueAt(g.k, ctx.frame));
  if (raw.length < count * 4) return fail();
  const alphas = raw.slice(count * 4);
  const alphaAt = (offset: number): number => {
    const pairs = Array.from({ length: Math.floor(alphas.length / 2) }, (_, i) => [alphas[2 * i], alphas[2 * i + 1]] as const);
    const exact = pairs.find(([at]) => Math.abs(at - offset) < 1e-6);
    return exact === undefined ? 1 : exact[1];
  };
  const stops = Array.from({ length: count }, (_, i) => {
    const [offset, r, gr, b] = raw.slice(i * 4, i * 4 + 4);
    return `<stop offset="${round(offset)}" stop-color="${colorOf([r, gr, b])}" stop-opacity="${round(alphaAt(offset))}"/>`;
  }).join('');
  const [x1, y1] = vector(item.s, ctx);
  const [x2, y2] = vector(item.e, ctx);
  ctx.ids += 1;
  const id = `lg${ctx.ids}`;
  const def = item.t === 2
    ? `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="${round(x1)}" cy="${round(y1)}" r="${round(Math.hypot(x2 - x1, y2 - y1))}">${stops}</radialGradient>`
    : `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${round(x1)}" y1="${round(y1)}" x2="${round(x2)}" y2="${round(y2)}">${stops}</linearGradient>`;
  return { id, def };
}

const LINE_CAPS: Readonly<Record<number, string>> = { 1: 'butt', 2: 'round', 3: 'square' };
const LINE_JOINS: Readonly<Record<number, string>> = { 1: 'miter', 2: 'round', 3: 'bevel' };

function dashOf(item: Json, ctx: Context): string {
  if (!Array.isArray(item.d)) return '';
  const entries = item.d.filter(isRecord);
  const lengths = entries.filter((entry) => entry.n === 'd' || entry.n === 'g').map((entry) => scalar(entry.v, ctx));
  const offset = entries.filter((entry) => entry.n === 'o').map((entry) => scalar(entry.v, ctx))[0] ?? 0;
  return lengths.length === 0 ? '' : ` stroke-dasharray="${lengths.map(round).join(' ')}" stroke-dashoffset="${round(offset)}"`;
}

/** Les attributs d'un style, et la définition qu'il demande ; `null` : le style ne peint rien. */
function paintOf(item: Json, ctx: Context): { readonly attrs: string; readonly def: string; readonly stroke: boolean } | null {
  const opacity = scalar(item.o, ctx, 100) / 100;
  if (opacity <= 0) return null;
  const rule = item.r === 2 ? 'evenodd' : 'nonzero';
  if (item.ty === 'fl') return { attrs: `fill="${colorOf(numbers(valueAt(item.c, ctx.frame)))}" fill-opacity="${round(opacity)}" fill-rule="${rule}" stroke="none"`, def: '', stroke: false };
  if (item.ty === 'gf') {
    const gradient = gradientDef(item, ctx);
    return { attrs: `fill="url(#${gradient.id})" fill-opacity="${round(opacity)}" fill-rule="${rule}" stroke="none"`, def: gradient.def, stroke: false };
  }
  const width = scalar(item.w, ctx);
  if (width <= 0) return null;
  const line = ` stroke-width="${round(width)}" stroke-linecap="${LINE_CAPS[Number(item.lc)] ?? 'round'}" stroke-linejoin="${LINE_JOINS[Number(item.lj)] ?? 'round'}" stroke-miterlimit="${round(isNumber(item.ml) ? item.ml : 4)}"${dashOf(item, ctx)}`;
  if (item.ty === 'st') return { attrs: `fill="none" stroke="${colorOf(numbers(valueAt(item.c, ctx.frame)))}" stroke-opacity="${round(opacity)}"${line}`, def: '', stroke: true };
  const gradient = gradientDef(item, ctx);
  return { attrs: `fill="none" stroke="url(#${gradient.id})" stroke-opacity="${round(opacity)}"${line}`, def: gradient.def, stroke: true };
}

const trimAttrs = (trim: Trim): string =>
  ` pathLength="100" stroke-dasharray="${round(trim.end - trim.start)} ${round(100 - (trim.end - trim.start))}" stroke-dashoffset="${round(-trim.start)}"`;

type Drawn = { readonly svg: string; readonly defs: string; readonly geometry: readonly (Geometry & { readonly trim: Trim | null })[] };

const STYLES = new Set(['fl', 'st', 'gf', 'gs']);

/** Un groupe : ce qu'il dessine lui-même, et les formes qu'il expose aux styles de son parent. */
function drawGroup(items: unknown, ctx: Context, inheritedTrim: Trim | null, depth: number): Drawn {
  if (!Array.isArray(items) || depth > MAX_DEPTH) return fail();
  ctx.items += items.length;
  if (ctx.items > MAX_ITEMS) return fail();
  const visible = items.filter((item) => !(isRecord(item) && item.hd === true));
  const trims = visible.filter((item): item is Json => isRecord(item) && item.ty === 'tm');
  const trim = trims.length === 0 ? inheritedTrim : trimOf(trims[trims.length - 1], ctx);

  type Step = { readonly geometry: readonly (Geometry & { readonly trim: Trim | null })[]; readonly svg: string; readonly defs: string; readonly paint: ReturnType<typeof paintOf> | 'none' };
  const steps: readonly Step[] = visible.map((item): Step => {
    if (!isRecord(item)) return fail();
    const identity = (inner: string): string => inner;
    switch (item.ty) {
      case 'sh': {
        const d = pathOf(valueAt(item.ks, ctx.frame));
        return { geometry: d === '' ? [] : [{ d, wrap: identity, trim }], svg: '', defs: '', paint: 'none' };
      }
      case 'el':
        return { geometry: [{ d: ellipsePath(item, ctx), wrap: identity, trim }], svg: '', defs: '', paint: 'none' };
      case 'rc':
        return { geometry: [{ d: rectPath(item, ctx), wrap: identity, trim }], svg: '', defs: '', paint: 'none' };
      case 'gr': {
        const inner = item.it;
        const tr = Array.isArray(inner) ? inner.find((child) => isRecord(child) && child.ty === 'tr') : undefined;
        const { matrix, opacity } = transformOf(tr, ctx);
        const drawn = drawGroup(Array.isArray(inner) ? inner.filter((child) => !(isRecord(child) && child.ty === 'tr')) : fail(), ctx, trim, depth + 1);
        const wrap = (content: string): string => (opacity >= 1 ? `<g transform="${matrix}">${content}</g>` : `<g transform="${matrix}" opacity="${round(opacity)}">${content}</g>`);
        return {
          geometry: drawn.geometry.map((shape) => ({ ...shape, wrap: (content: string) => wrap(shape.wrap(content)) })),
          svg: opacity <= 0 || drawn.svg === '' ? '' : wrap(drawn.svg),
          defs: drawn.defs,
          paint: 'none'
        };
      }
      case 'tm':
      case 'tr':
        return { geometry: [], svg: '', defs: '', paint: 'none' };
      default:
        return STYLES.has(String(item.ty)) ? { geometry: [], svg: '', defs: '', paint: paintOf(item, ctx) } : fail();
    }
  });

  const drawnBottomUp = steps
    .map((step, index) => {
      if (step.paint === 'none') return { svg: step.svg, defs: step.defs };
      if (step.paint === null) return { svg: '', defs: '' };
      const paint = step.paint;
      const shapes = steps.slice(0, index).flatMap((previous) => previous.geometry);
      const svg = shapes
        .map((shape) => {
          if (paint.stroke && shape.trim !== null && shape.trim.end <= shape.trim.start) return '';
          const trimmed = paint.stroke && shape.trim !== null ? trimAttrs(shape.trim) : '';
          return shape.wrap(`<path d="${shape.d}" ${paint.attrs}${trimmed}/>`);
        })
        .join('');
      return { svg, defs: paint.def };
    })
    .reverse();

  return {
    svg: drawnBottomUp.map((part) => part.svg).join(''),
    defs: steps.map((step) => step.defs).join('') + drawnBottomUp.map((part) => part.defs).join(''),
    geometry: steps.flatMap((step) => step.geometry)
  };
}

const REFUSED_LAYER_KEYS = ['parent', 'tt', 'td', 'ef'] as const;

const refusesStill = (layer: Json): boolean =>
  REFUSED_LAYER_KEYS.some((key) => layer[key] !== undefined) || (Array.isArray(layer.masksProperties) && layer.masksProperties.length > 0);

function drawLayer(layer: unknown, ctx: Context): Drawn {
  if (!isRecord(layer) || layer.ty !== 4) return fail();
  if (refusesStill(layer)) return fail();
  const inWindow = (!isNumber(layer.ip) || layer.ip <= ctx.frame) && (!isNumber(layer.op) || ctx.frame < layer.op);
  if (layer.hd === true || !inWindow) return { svg: '', defs: '', geometry: [] };
  const { matrix, opacity } = transformOf(layer.ks, ctx);
  const drawn = drawGroup(layer.shapes, ctx, null, 0);
  const svg = opacity <= 0 || drawn.svg === '' ? '' : `<g transform="${matrix}"${opacity < 1 ? ` opacity="${round(opacity)}"` : ''}>${drawn.svg}</g>`;
  return { svg, defs: drawn.defs, geometry: [] };
}

/** La première image d'un film Lottie de formes, en SVG de côté `size` ; `null` s'il ne se lit pas. */
export function lottieStillSvg(film: unknown, size: number): string | null {
  if (!isRecord(film) || !isNumber(film.w) || !isNumber(film.h) || film.w <= 0 || film.h <= 0 || !Array.isArray(film.layers) || film.layers.length === 0) return null;
  const ctx: Context = { frame: isNumber(film.ip) ? film.ip : 0, items: 0, ids: 0 };
  try {
    const layers = film.layers.map((layer) => drawLayer(layer, ctx));
    const body = [...layers].reverse().map((layer) => layer.svg).join('');
    const defs = layers.map((layer) => layer.defs).join('');
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${film.w} ${film.h}" preserveAspectRatio="xMidYMid meet">${defs === '' ? '' : `<defs>${defs}</defs>`}${body}</svg>`;
  } catch (error) {
    if (error instanceof Unreadable) return null;
    throw error;
  }
}
