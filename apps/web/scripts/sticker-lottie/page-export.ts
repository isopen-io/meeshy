/**
 * L'EXPORT LOTTIE D'UN STICKER SVG, DANS LA PAGE (#10639) — n'importe quel
 * sticker dessiné en SVG et animé en CSS : Mee et Meo, les Instants, et demain
 * les packs. Ce module est bundlé (`shoot.ts`) et injecté dans le Chromium qui
 * filme les stickers. Il
 * lit le SVG déjà rendu : la géométrie depuis les attributs, les couleurs et
 * l'opacité depuis le style CALCULÉ, et le mouvement en jouant les animations
 * CSS image par image. Le navigateur reste la référence ; rien du CSS n'est
 * réinterprété.
 *
 * La DÉCOUPE, facultative (le liseré blanc et son ombre des Mee, un filtre
 * SVG sur le web), devient une seconde couche : le même dessin, chaque forme repeinte en
 * blanc et cernée d'un trait rond de `outline` unités ÉCRAN — l'épaisseur
 * suit l'échelle cumulée de la forme, comme une dilatation qui agit après le
 * mouvement. L'ombre est l'effet « Drop Shadow » de cette couche, que
 * lottie-ios rend en Core Animation. Une forme presque transparente (l'ombre
 * au sol) reste hors de la découpe, comme sur le web.
 *
 * LE CATALOGUE (#22855) ajoute ce que ses SVG autonomes emploient et que le
 * moteur Mee n'employait pas : la peinture MESURÉE à chaque image (largeur et
 * couleur du trait, couleur du fond), le trait qui se trace (`stroke-dashoffset`
 * animé, rendu par un « Trim Paths »), `paint-order`, l'image de repos mise en
 * tête du film (`poster: 'rest'`), et l'entrée jouée une fois avant la boucle
 * (`loopFrom`). Ce qui ne s'exporte pas (découpe par `clip-path`, masque,
 * filtre de texture) est RENDU dans `lossy` : le témoin de parité tranche.
 */
import { parsePathData } from './geometry';
import { animatedValue, decomposeAffine, unwrapDegrees, type Affine, type AnimatedValue } from './keyframes';

export type DieCut = {
  readonly paper: readonly [number, number, number];
  readonly ink: readonly [number, number, number];
  readonly outline: number;
  readonly minCutOpacity: number;
  readonly shadow: { readonly opacity: number; readonly distance: number; readonly softness: number };
  /** Le seuil du filtre (`feFuncA`) qui fait apparaître la découpe d'une pièce translucide ; celui des Mee par défaut. */
  readonly threshold?: { readonly slope: number; readonly intercept: number };
};

export type ExportOptions = {
  readonly fps: number;
  readonly frames: number;
  readonly scene: string;
  readonly box: { readonly x: number; readonly y: number; readonly size: number };
  readonly dieCut: DieCut | null;
  /** L'instant du document, en millisecondes, où le film commence (les départs décalés d'une boucle sont passés). */
  readonly startMs?: number;
  /** L'image où la boucle commence : `[0, loopFrom)` est une entrée jouée une fois. */
  readonly loopFrom?: number;
  /** `rest` : la boucle est tournée pour que sa PREMIÈRE image soit la pose de repos du dessin (celle de « Réduire les animations »). */
  readonly poster?: 'first' | 'rest';
  readonly name?: string;
};

export type ExportResult = {
  readonly animation: unknown;
  readonly unsupported: readonly string[];
  readonly lossy: readonly string[];
  /** L'instant du document que montre chaque image du film : le témoin de parité y pose le SVG. */
  readonly times: readonly number[];
};

type Item = { readonly ty: string } & { readonly [key: string]: unknown };
type Mode = 'art' | 'cut';
type Sample = { matrix: Affine[]; opacity: number[]; scale: number[] };
type Rgba = { readonly color: readonly [number, number, number]; readonly alpha: number };
type Paint = { width: number[]; offset: number[]; stroke: (Rgba | null)[]; fill: (Rgba | null)[] };

const SHAPES = new Set(['path', 'circle', 'ellipse', 'rect']);
const r2 = (value: number): number => Math.round(value * 100) / 100 + 0;
const fixed = (k: number | readonly number[]): AnimatedValue => ({ a: 0, k });

const attr = (el: Element, name: string, fallback = 0): number => {
  const value = el.getAttribute(name);
  return value === null ? fallback : parseFloat(value);
};

const rgb = (css: string): Rgba | null => {
  const match = css.match(/rgba?\(([^)]+)\)/);
  if (match === null) return null;
  const parts = (match[1] as string).split(/[\s,/]+/).filter(Boolean).map(Number);
  return { color: [r2((parts[0] ?? 0) / 255), r2((parts[1] ?? 0) / 255), r2((parts[2] ?? 0) / 255)], alpha: parts[3] ?? 1 };
};

const fraction = (value: string | null, fallback: number): number => {
  if (value === null) return fallback;
  return value.endsWith('%') ? parseFloat(value) / 100 : parseFloat(value);
};

const dashLengths = (css: string): readonly number[] | null => (css === '' || css === 'none' ? null : css.split(/[\s,]+/).map(parseFloat));

/** Chaque tiret porte un nom UNIQUE (`dash`, `gap`, `dash 2`…) : lottie-web en fait une propriété, et deux `dash` l'arrêtent sans rien dessiner. */
const dashName = (index: number): string => `${index % 2 === 0 ? 'dash' : 'gap'}${index < 2 ? '' : ` ${Math.floor(index / 2) + 1}`}`;

const dashes = (lengths: readonly number[], unit: number, offset: AnimatedValue): readonly Item[] => [
  ...lengths.map((v, i) => ({ ty: 'dash', n: i % 2 === 0 ? 'd' : 'g', nm: dashName(i), v: fixed(r2(v * unit)) })),
  { ty: 'dash', n: 'o', nm: 'offset', v: offset },
];

const rotated = <T,>(values: readonly T[], by: number): T[] => [...values.slice(by), ...values.slice(0, by)];

/** Quatre quarts de Bézier depuis le point de DROITE, dans le sens horaire : le départ d'un cercle SVG, dont dépend un tireté. */
const ellipsePath = (cx: number, cy: number, rx: number, ry: number): Item => {
  const k = 0.5522847498;
  const v = [[cx + rx, cy], [cx, cy + ry], [cx - rx, cy], [cx, cy - ry]];
  const o = [[0, k * ry], [-k * rx, 0], [0, -k * ry], [k * rx, 0]];
  const i = [[0, -k * ry], [k * rx, 0], [0, k * ry], [-k * rx, 0]];
  return { ty: 'sh', ks: { a: 0, k: { c: true, v: v.map((p) => p.map(r2)), i: i.map((p) => p.map(r2)), o: o.map((p) => p.map(r2)) } } };
};

const capOf = (css: string): number => (css === 'round' ? 2 : css === 'square' ? 3 : 1);
const joinOf = (css: string): number => (css === 'round' ? 2 : css === 'bevel' ? 3 : 1);

export function exportSticker(o: ExportOptions): ExportResult {
  const root = document.querySelector(o.scene);
  if (!(root instanceof SVGGraphicsElement)) throw new Error(`aucune scène « ${o.scene} » dans la page`);
  const unsupported: string[] = [];
  const lossy = new Set<string>();

  const visible = (el: Element): boolean => {
    const style = getComputedStyle(el);
    return style.display !== 'none' && style.visibility !== 'hidden';
  };
  const nodes: SVGGraphicsElement[] = [];
  const walk = (parent: Element) => {
    for (const child of Array.from(parent.children)) {
      const tag = child.tagName.toLowerCase();
      if (!(child instanceof SVGGraphicsElement) || !visible(child)) continue;
      const style = getComputedStyle(child);
      if (style.clipPath !== 'none') lossy.add('clip-path');
      if (child.hasAttribute('mask')) lossy.add('mask');
      if (style.filter !== 'none') lossy.add('filter');
      if (style.mixBlendMode !== 'normal') lossy.add('mix-blend-mode');
      if (tag === 'g') {
        nodes.push(child);
        walk(child);
      } else if (SHAPES.has(tag)) nodes.push(child);
      else if (tag !== 'defs' && tag !== 'style' && tag !== 'title' && tag !== 'metadata' && tag !== 'clippath' && tag !== 'mask') unsupported.push(tag);
    }
  };
  walk(root);
  const known = new Set<Element>(nodes);
  const shapes = nodes.filter((n) => n.tagName.toLowerCase() !== 'g');

  const local = (el: SVGGraphicsElement): DOMMatrix => {
    const style = getComputedStyle(el);
    if (style.transform === 'none') return new DOMMatrix();
    const [ox = 0, oy = 0] = style.transformOrigin.split(' ').map(parseFloat);
    const box = style.transformBox === 'fill-box' ? el.getBBox() : { x: 0, y: 0 };
    const cx = box.x + ox;
    const cy = box.y + oy;
    return new DOMMatrix().translate(cx, cy).multiply(new DOMMatrix(style.transform)).translate(-cx, -cy);
  };

  const rest = o.poster === 'rest' && (o.loopFrom ?? 0) === 0 ? restPose(nodes, local) : null;
  const animations = document.getAnimations();
  const seek = (ms: number) =>
    animations.forEach((animation) => {
      animation.pause();
      animation.currentTime = ms;
    });
  const rootMatrix = root.getCTM() ?? new DOMMatrix();
  const rootDet = Math.abs(rootMatrix.a * rootMatrix.d - rootMatrix.b * rootMatrix.c) || 1;
  const samples = new Map<Element, Sample>(nodes.map((n) => [n, { matrix: [], opacity: [], scale: [] }]));
  const painted = new Map<Element, Paint>(shapes.map((n) => [n, { width: [], offset: [], stroke: [], fill: [] }]));
  const clock = Array.from({ length: o.frames }, (_, frame) => (o.startMs ?? 0) + (frame * 1000) / o.fps);
  for (const ms of clock) {
    seek(ms);
    for (const n of nodes) {
      const s = samples.get(n) as Sample;
      const style = getComputedStyle(n);
      const m = local(n);
      const ctm = n.getCTM() ?? new DOMMatrix();
      s.matrix.push([m.a, m.b, m.c, m.d, m.e, m.f]);
      s.opacity.push(parseFloat(style.opacity));
      s.scale.push(Math.sqrt(Math.abs(ctm.a * ctm.d - ctm.b * ctm.c) / rootDet));
      const paint = painted.get(n);
      if (paint === undefined) continue;
      paint.width.push(parseFloat(style.strokeWidth) || 0);
      paint.offset.push(parseFloat(style.strokeDashoffset) || 0);
      paint.stroke.push(rgb(style.stroke));
      paint.fill.push(rgb(style.fill));
    }
  }
  const turn = rest === null ? 0 : restFrame(nodes.map((n) => samples.get(n) as Sample), rest);
  if (turn > 0) {
    samples.forEach((s) => {
      s.matrix = rotated(s.matrix, turn);
      s.opacity = rotated(s.opacity, turn);
      s.scale = rotated(s.scale, turn);
    });
    painted.forEach((p) => {
      p.width = rotated(p.width, turn);
      p.offset = rotated(p.offset, turn);
      p.stroke = rotated(p.stroke, turn);
      p.fill = rotated(p.fill, turn);
    });
  }
  const times = rotated(clock, turn);
  seek(times[0] ?? 0);

  const loop = { loopFrames: o.frames, ...(o.loopFrom === undefined ? {} : { loopFrom: o.loopFrom }) };
  const transform = (el: Element, mode: Mode): Item => {
    const s = samples.get(el) as Sample;
    const parts = s.matrix.map(decomposeAffine);
    const rotation = unwrapDegrees(parts.map((p) => p.rotation));
    const threshold = o.dieCut?.threshold ?? { slope: 5, intercept: -0.9 };
    const cutOpacity = (value: number) => Math.min(1, Math.max(0, threshold.slope * value + threshold.intercept));
    return {
      ty: 'tr',
      a: fixed([0, 0]),
      p: animatedValue(parts.map((p) => p.position), { epsilon: 0.12, ...loop }),
      s: animatedValue(parts.map((p) => p.scale), { epsilon: 0.4, ...loop }),
      r: animatedValue(rotation.map((r) => [r]), { epsilon: 0.25, ...loop }),
      o: animatedValue(s.opacity.map((v) => [(mode === 'cut' ? cutOpacity(v) : v) * 100]), { epsilon: 1, ...loop }),
      sk: animatedValue(parts.map((p) => [p.skew]), { epsilon: 0.25, ...loop }),
      sa: fixed(0),
    };
  };

  const geometry = (el: Element, dashed: boolean): readonly Item[] => {
    const tag = el.tagName.toLowerCase();
    if (tag === 'circle') {
      const r = attr(el, 'r');
      if (dashed) return [ellipsePath(attr(el, 'cx'), attr(el, 'cy'), r, r)];
      return [{ ty: 'el', p: fixed([r2(attr(el, 'cx')), r2(attr(el, 'cy'))]), s: fixed([r2(2 * r), r2(2 * r)]) }];
    }
    if (tag === 'ellipse') {
      if (dashed) return [ellipsePath(attr(el, 'cx'), attr(el, 'cy'), attr(el, 'rx'), attr(el, 'ry'))];
      return [{ ty: 'el', p: fixed([r2(attr(el, 'cx')), r2(attr(el, 'cy'))]), s: fixed([r2(2 * attr(el, 'rx')), r2(2 * attr(el, 'ry'))]) }];
    }
    if (tag === 'rect') {
      const w = attr(el, 'width');
      const h = attr(el, 'height');
      return [{ ty: 'rc', p: fixed([r2(attr(el, 'x') + w / 2), r2(attr(el, 'y') + h / 2)]), s: fixed([r2(w), r2(h)]), r: fixed(r2(attr(el, 'rx', attr(el, 'ry')))) }];
    }
    return parsePathData(el.getAttribute('d') ?? '').map((shape) => ({
      ty: 'sh',
      ks: { a: 0, k: { c: shape.closed, v: shape.vertices.map((p) => p.map(r2)), i: shape.inTangents.map((p) => p.map(r2)), o: shape.outTangents.map((p) => p.map(r2)) } },
    }));
  };

  const gradient = (el: SVGGraphicsElement, url: string, ty: 'gf' | 'gs', opacity: number): Item => {
    const id = (url.match(/#([^")]+)/) ?? [])[1] ?? '';
    const g = document.getElementById(id);
    if (g === null) throw new Error(`dégradé introuvable : ${id}`);
    const box = el.getBBox();
    const stops = Array.from(g.querySelectorAll('stop'));
    const colors = stops.flatMap((stop) => [fraction(stop.getAttribute('offset'), 0), ...(rgb(getComputedStyle(stop).stopColor)?.color ?? [0, 0, 0])]);
    const alphas = stops.flatMap((stop) => [fraction(stop.getAttribute('offset'), 0), r2((rgb(getComputedStyle(stop).stopColor)?.alpha ?? 1) * parseFloat(getComputedStyle(stop).stopOpacity || '1'))]);
    const translucent = alphas.some((value, index) => index % 2 === 1 && value < 1);
    const linear = g.tagName.toLowerCase() === 'lineargradient';
    /*
     * `userSpaceOnUse` (ce qu'écrit cairo pour les gabarits, #23144) : les points sont déjà dans le
     * repère de la forme, passés par `gradientTransform` ; le rayon suit l'échelle de cette transformation.
     */
    const absolute = g.getAttribute('gradientUnits') === 'userSpaceOnUse';
    const matrix = absolute && g instanceof SVGGradientElement ? (g.gradientTransform.baseVal.consolidate()?.matrix ?? new DOMMatrix()) : new DOMMatrix();
    const at = (fx: number, fy: number) => {
      if (!absolute) return [r2(box.x + fx * box.width), r2(box.y + fy * box.height)];
      const p = new DOMPoint(fx, fy).matrixTransform(matrix);
      return [r2(p.x), r2(p.y)];
    };
    const number = (name: string, relative: number) => (absolute ? parseFloat(g.getAttribute(name) ?? '') || 0 : fraction(g.getAttribute(name), relative));
    const cx = number('cx', 0.5);
    const cy = number('cy', 0.5);
    const radius = absolute
      ? (parseFloat(g.getAttribute('r') ?? '') || 0) * Math.sqrt(Math.abs(matrix.a * matrix.d - matrix.b * matrix.c))
      : fraction(g.getAttribute('r'), 0.5) * Math.sqrt((box.width * box.width + box.height * box.height) / 2);
    const start = linear ? at(number('x1', 0), number('y1', 0)) : at(cx, cy);
    const end = linear ? at(absolute ? number('x2', 0) : fraction(g.getAttribute('x2'), 1), number('y2', 0)) : [r2((start[0] as number) + radius), start[1] as number];
    return { ty, o: fixed(r2(opacity * 100)), r: 1, t: linear ? 1 : 2, s: fixed(start), e: fixed(end), g: { p: stops.length, k: fixed(translucent ? [...colors, ...alphas] : colors) } };
  };

  const ownOpacity = (el: Element): number => {
    let value = parseFloat(el.getAttribute('fill-opacity') ?? '1');
    for (let n: Element | null = el; n !== null && n !== root; n = n.parentElement) value *= parseFloat(n.getAttribute('opacity') ?? '1');
    return value;
  };

  /**
   * Le tireté d'une forme, lu à la première image du film. Un trait qui se
   * TRACE — un seul tiret aussi long que le tracé, dont le décalage est animé —
   * devient un « Trim Paths » : c'est l'outil que Lottie a pour cela, et celui
   * que lottie-ios rend sans quitter Core Animation.
   */
  const dashOf = (el: SVGGraphicsElement, stroked: boolean): { readonly trim: Item | null; readonly pattern: readonly Item[] | null } => {
    const lengths = stroked ? dashLengths(getComputedStyle(el).strokeDasharray) : null;
    if (lengths === null || !(el instanceof SVGGeometryElement)) return { trim: null, pattern: null };
    const paint = painted.get(el) as Paint;
    const total = el.getTotalLength();
    const authored = parseFloat(el.getAttribute('pathLength') ?? '') || total;
    const unit = authored > 0 ? total / authored : 1;
    const moving = paint.offset.some((value) => Math.abs(value - (paint.offset[0] as number)) > 0.01);
    const drawn = lengths.length >= 2 && (lengths[0] as number) >= authored * 0.999 && (lengths[1] as number) >= authored * 0.999;
    if (drawn && authored > 0) {
      const clamp = (value: number) => Math.min(100, Math.max(0, value * 100));
      const single = el.tagName.toLowerCase() !== 'path' || parsePathData(el.getAttribute('d') ?? '').length <= 1;
      return {
        trim: {
          ty: 'tm',
          s: animatedValue(paint.offset.map((value) => [clamp(-value / authored)]), { epsilon: 0.2, ...loop }),
          e: animatedValue(paint.offset.map((value) => [clamp(1 - value / authored)]), { epsilon: 0.2, ...loop }),
          o: fixed(0),
          m: single ? 1 : 2,
        },
        pattern: null,
      };
    }
    const offset = moving ? animatedValue(paint.offset.map((value) => [value * unit]), { epsilon: 0.1, ...loop }) : fixed(r2((paint.offset[0] as number) * unit));
    return { trim: null, pattern: dashes(lengths, unit, offset) };
  };

  const colour = (values: readonly (Rgba | null)[], fallback: Rgba): AnimatedValue =>
    animatedValue(values.map((value) => [...(value ?? fallback).color, 1]), { epsilon: 0.006, digits: 3, ...loop });

  const strokePaint = (el: SVGGraphicsElement, mode: Mode, pattern: readonly Item[] | null): Item | null => {
    const style = getComputedStyle(el);
    const paint = painted.get(el) as Paint;
    const width = animatedValue(paint.width.map((value) => [value]), { epsilon: 0.05, ...loop });
    const stroked = style.stroke !== 'none' && paint.width.some((value) => value > 0);
    const dash = pattern === null ? {} : { d: pattern };
    if (mode === 'cut' && o.dieCut !== null) {
      const cutOf = o.dieCut;
      const scale = (samples.get(el) as Sample).scale;
      const grown = scale.map((k, index) => [(stroked ? (paint.width[index] as number) : 0) + (2 * cutOf.outline) / Math.max(k, 0.05)]);
      return { ty: 'st', c: fixed([...cutOf.paper, 1]), o: fixed(100), w: animatedValue(grown, { epsilon: 0.15, ...loop }), lc: 2, lj: 2, ml: 4, ...dash };
    }
    if (!stroked) return null;
    const opacity = parseFloat(style.strokeOpacity);
    const common = { w: width, lc: capOf(style.strokeLinecap), lj: joinOf(style.strokeLinejoin), ml: 4, ...dash };
    if (style.stroke.startsWith('url')) return { ...gradient(el, style.stroke, 'gs', opacity), ...common };
    const solid = paint.stroke[0] ?? null;
    return solid === null ? null : { ty: 'st', c: colour(paint.stroke, solid), o: fixed(r2(opacity * solid.alpha * 100)), ...common };
  };

  const fillPaint = (el: SVGGraphicsElement, mode: Mode): Item | null => {
    const style = getComputedStyle(el);
    if (style.fill === 'none') return null;
    if (mode === 'cut' && o.dieCut !== null) return { ty: 'fl', c: fixed([...o.dieCut.paper, 1]), o: fixed(100), r: 1 };
    const opacity = parseFloat(style.fillOpacity);
    if (style.fill.startsWith('url')) return gradient(el, style.fill, 'gf', opacity);
    const paint = painted.get(el) as Paint;
    const solid = paint.fill[0] ?? null;
    return solid === null ? null : { ty: 'fl', c: colour(paint.fill, solid), o: fixed(r2(opacity * solid.alpha * 100)), r: 1 };
  };

  /**
   * Les pièces d'UNE forme, de la plus haute à la plus basse. Lottie peint le
   * premier élément par-dessus : le trait avant le fond, sauf `paint-order:
   * stroke` où le fond recouvre le trait. Un trait qui se trace quitte le
   * groupe du fond — un « Trim Paths » rognerait aussi le fond, ce qu'un
   * tireté SVG ne fait jamais.
   */
  const shapeItems = (el: SVGGraphicsElement, mode: Mode): readonly Item[] => {
    const style = getComputedStyle(el);
    const stroked = mode === 'cut' || (style.stroke !== 'none' && (painted.get(el) as Paint).width.some((value) => value > 0));
    const { trim, pattern } = dashOf(el, stroked);
    const path = geometry(el, trim !== null || pattern !== null);
    const stroke = strokePaint(el, mode, pattern);
    const fill = fillPaint(el, mode);
    const still: Item = { ty: 'tr', a: fixed([0, 0]), p: fixed([0, 0]), s: fixed([100, 100]), r: fixed(0), o: fixed(100), sk: fixed(0), sa: fixed(0) };
    const strokeFirst = !style.paintOrder.startsWith('stroke');
    if (trim !== null && stroke !== null && fill !== null) {
      const traced: Item = { ty: 'gr', it: [...path, trim, stroke, still] };
      const filled: Item = { ty: 'gr', it: [...path, fill, still] };
      return strokeFirst ? [traced, filled] : [filled, traced];
    }
    const paints = [stroke, fill].filter((item): item is Item => item !== null);
    return [...path, ...(trim === null ? [] : [trim]), ...(strokeFirst ? paints : [...paints].reverse())];
  };

  /**
   * Le nom d'une pièce qu'un client réécrit : le tracé d'un champ d'Instant
   * (`data-t`, #22816) et une pièce graduée (`data-f`). Les autres n'en ont pas.
   */
  const nameOf = (el: Element): { readonly nm?: string } => {
    const text = el.getAttribute('data-t');
    if (text !== null) return { nm: `t:${text}` };
    const gauge = el.getAttribute('data-f');
    return gauge === null ? {} : { nm: `f:${gauge}` };
  };

  const build = (el: SVGGraphicsElement, mode: Mode): Item | null => {
    const isGroup = el.tagName.toLowerCase() === 'g';
    if (!isGroup && mode === 'cut' && ownOpacity(el) < (o.dieCut?.minCutOpacity ?? 0)) return null;
    const items = isGroup ? children(el, mode) : shapeItems(el, mode);
    return { ty: 'gr', ...nameOf(el), it: [...items, transform(el, mode)] };
  };
  const children = (el: Element, mode: Mode): readonly Item[] =>
    Array.from(el.children)
      .filter((child): child is SVGGraphicsElement => known.has(child))
      .reverse()
      .map((child) => build(child, mode))
      .filter((item): item is Item => item !== null);

  const shadow = (cut: DieCut) => ({
    ty: 25,
    nm: 'Drop Shadow',
    np: 8,
    ix: 1,
    en: 1,
    ef: [
      { ty: 2, nm: 'Shadow Color', ix: 1, v: fixed([...cut.ink, 1]) },
      { ty: 0, nm: 'Opacity', ix: 2, v: fixed(r2(cut.shadow.opacity * 255)) },
      { ty: 0, nm: 'Direction', ix: 3, v: fixed(180) },
      { ty: 0, nm: 'Distance', ix: 4, v: fixed(cut.shadow.distance) },
      { ty: 0, nm: 'Softness', ix: 5, v: fixed(cut.shadow.softness) },
      { ty: 7, nm: 'Shadow Only', ix: 6, v: fixed(0) },
    ],
  });
  const layer = (mode: Mode, ind: number) => ({
    ddd: 0,
    ind,
    ty: 4,
    nm: mode,
    sr: 1,
    ip: 0,
    op: o.frames,
    st: 0,
    bm: 0,
    ks: { o: fixed(100), r: fixed(0), p: fixed([-o.box.x, -o.box.y, 0]), a: fixed([0, 0, 0]), s: fixed([100, 100, 100]) },
    shapes: children(root, mode),
    ...(mode === 'cut' && o.dieCut !== null ? { ef: [shadow(o.dieCut)] } : {}),
  });
  const markers = (o.loopFrom ?? 0) > 0 ? { markers: [{ cm: 'boucle', tm: o.loopFrom, dr: o.frames - (o.loopFrom ?? 0) }] } : {};
  return {
    animation: { v: '5.12.0', fr: o.fps, ip: 0, op: o.frames, w: o.box.size, h: o.box.size, nm: o.name ?? 'mee', ddd: 0, assets: [], layers: o.dieCut === null ? [layer('art', 1)] : [layer('art', 1), layer('cut', 2)], ...markers },
    unsupported,
    lossy: [...lossy],
    times,
  };
}

type Pose = { readonly matrix: Affine; readonly opacity: number };

/** La pose de REPOS : le dessin sans ses animations, celui que montre « Réduire les animations ». */
function restPose(nodes: readonly SVGGraphicsElement[], local: (el: SVGGraphicsElement) => DOMMatrix): readonly Pose[] {
  const still = document.createElement('style');
  still.textContent = '*{animation:none!important}';
  document.head.appendChild(still);
  const pose = nodes.map((n) => {
    const m = local(n);
    return { matrix: [m.a, m.b, m.c, m.d, m.e, m.f] as Affine, opacity: parseFloat(getComputedStyle(n).opacity) };
  });
  still.remove();
  void document.documentElement.getBoundingClientRect();
  return pose;
}

/**
 * L'image de la boucle la plus proche du repos — et, quand plusieurs se valent
 * (un sticker qui se pose puis attend), la DERNIÈRE de la plus longue attente :
 * le film démarre alors sur son geste, pas sur une seconde d'immobilité.
 */
function restFrame(samples: readonly Sample[], rest: readonly Pose[]): number {
  const frames = samples[0]?.matrix.length ?? 0;
  const gap = Array.from({ length: frames }, (_, frame) =>
    samples.reduce((sum, s, index) => {
      const m = s.matrix[frame] as Affine;
      const r = (rest[index] as Pose).matrix;
      const linear = Math.abs(m[0] - r[0]) + Math.abs(m[1] - r[1]) + Math.abs(m[2] - r[2]) + Math.abs(m[3] - r[3]);
      return sum + Math.abs(m[4] - r[4]) + Math.abs(m[5] - r[5]) + 40 * linear + 100 * Math.abs((s.opacity[frame] as number) - (rest[index] as Pose).opacity);
    }, 0),
  );
  const least = Math.min(...gap);
  const calm = gap.map((value) => value <= least + 0.5);
  if (calm.every(Boolean)) return 0;
  const ends = calm.map((value, frame) => value && !(calm[(frame + 1) % frames] as boolean));
  const runBefore = (frame: number): number => {
    let length = 0;
    while (length < frames && (calm[(frame - length + frames) % frames] as boolean)) length += 1;
    return length;
  };
  return ends.reduce((best, isEnd, frame) => (isEnd && (best < 0 || runBefore(frame) > runBefore(best)) ? frame : best), -1);
}
