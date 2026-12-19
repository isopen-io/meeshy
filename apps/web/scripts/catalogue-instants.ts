/**
 * LE RELEVÉ DES INSTANTS DU CATALOGUE (#23589) — comment chaque dessin qui
 * porte une donnée ÉCRIT son texte.
 *
 * Les dessins du catalogue ont leur texte vectorisé (#22809) : aucun `<text>`,
 * des contours. Pour chaque dessin à donnée (`d`), ce script :
 * 1. ouvre le SVG dans Chromium, animations ARRÊTÉES, et relève chaque tracé
 *    de texte : sa transformation vers le repère du dessin, ses couleurs
 *    calculées, et les autres tracés de même forme (le halo blanc qui le
 *    double) ;
 * 2. relit chaque ligne (`catalogue-instants/glyph-reader.ts`) : texte,
 *    police, taille, ligne de base, interlettrage ;
 * 3. désigne les lignes qui portent la donnée — celles que nomme le titre du
 *    sticker (`catalogue-instants/select.ts`), au plus trois emplacements ;
 * 4. range en ÉCHELLES les familles qui montrent une même donnée à des
 *    paliers différents (`catalogue-instants/scales.ts`, #23608) ;
 * 5. écrit `public/stickers/catalogue/instants-lignes.json`
 *    (`packages/shared/types/sticker-catalogue-instants.ts`).
 *
 * Un dessin entre dans l'index s'il a au moins une donnée relue. Ses lignes
 * illisibles restent dans son dessin, telles qu'elles sont.
 *
 * Usage : `bun scripts/catalogue-instants.ts [--ids <pack.nom>,…] [--report]`
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium } from '@playwright/test';

import type { StickerCatalogueEntry } from '@meeshy/shared/types/sticker-catalogue';
import { STICKER_INSTANT_MAX_DATA } from '@meeshy/shared/types/sticker-instant-tabs';
import {
  STICKER_CATALOGUE_INSTANTS_VERSION,
  STICKER_CATALOGUE_LINE_PREFIX,
  catalogueInstantSlots,
  type CatalogueInstant,
  type CatalogueInstantIndex,
  type CatalogueInstantLayer,
  type CatalogueInstantLine,
} from '@meeshy/shared/types/sticker-catalogue-instants';

import { pathDigest } from './catalogue-instants/blank';
import { clockOf, type Disc, type Polygon } from './catalogue-instants/clock';
import { displayOf } from './catalogue-instants/display';
import { gaugeOf, type Graduated } from './catalogue-instants/gauge';
import { scalesOf } from './catalogue-instants/scales';
import { CATALOGUE_FONTS, readableCatalogueFonts } from './catalogue-instants/fonts';
import { isCapsOnly, isTextPath, openReadableFont, readTextPath, type Reading } from './catalogue-instants/glyph-reader';
import { formsOf } from './catalogue-instants/form';
import { chooseData } from './catalogue-instants/select';
import { flowsOf, isTextContainer } from './catalogue-instants/texts';
import { filmSourceHash } from './sticker-lottie/film-index';
import { browserLaunch } from './sticker-lottie/parity';

const CATALOGUE = fileURLToPath(new URL('../public/stickers/catalogue', import.meta.url));
const INDEX_FILE = join(CATALOGUE, 'instants-lignes.json');
const BOX = 240;

const args = process.argv.slice(2);
const value = (name: string): string | undefined => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const ids = value('--ids')?.split(',');
const report = args.includes('--report');

type Painted = {
  readonly d: string;
  readonly m: readonly [number, number, number, number, number, number];
  readonly fill: string | null;
  readonly stroke: string | null;
  readonly sw: number;
  readonly opacity: number;
  /** Les classes animées entre le tracé et la racine (le tracé compris). */
  readonly animated: readonly string[];
};

const entries = (JSON.parse(readFileSync(join(CATALOGUE, 'core.json'), 'utf8')) as { readonly stickers: readonly StickerCatalogueEntry[] }).stickers.filter(
  (entry) => entry.r === 'svg' && (entry.d !== undefined || isTextContainer(entry.id)) && (ids === undefined || ids.includes(entry.id)),
);
const svgOf = (id: string): string => {
  const [pack, ...name] = id.split('.');
  return readFileSync(join(CATALOGUE, 'svg', pack as string, `${name.join('.')}.svg`), 'utf8');
};

const tables = readableCatalogueFonts().map(openReadableFont);
/** Les polices sans minuscules : leurs lignes sont en capitales, quoi que le relevé ait cru y lire. */
const capsOnly = new Set(tables.filter(isCapsOnly).map((table) => table.font.id));
const read = (d: string): Reading | null => {
  const reading = readTextPath(d, tables);
  return reading !== null && capsOnly.has(reading.font) ? { ...reading, text: reading.text.toLocaleUpperCase('fr') } : reading;
};
const round = (n: number, digits = 2): number => Number(n.toFixed(digits));
/** Une ligne d'au moins deux lettres, toutes capitales, est écrite en capitales. */
const isUpper = (text: string): boolean => (text.match(/\p{L}/gu) ?? []).length >= 2 && text === text.toUpperCase() && text !== text.toLowerCase();

/** Les tracés de texte du dessin, dans l'ordre du document, tels que Chromium les peint à l'arrêt. */
async function paintedTextPaths(page: import('@playwright/test').Page, svg: string): Promise<readonly Painted[]> {
  await page.setContent(`<html><body style="margin:0">${svg}</body></html>`);
  return page.evaluate((textMark) => {
    document.getAnimations().forEach((animation) => animation.cancel());
    const root = document.querySelector('svg') as SVGSVGElement;
    const toRoot = (root.getScreenCTM() as DOMMatrix).inverse();
    const hex = (color: string): string | null => {
      const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/.exec(color);
      if (m === null || m[4] === '0') return null;
      return `#${[m[1], m[2], m[3]].map((c) => Number(c).toString(16).padStart(2, '0')).join('')}`;
    };
    const mark = new RegExp(textMark);
    const drawn = (node: Element): { readonly element: SVGGraphicsElement; readonly shape: SVGPathElement; readonly ctm: DOMMatrix } | null => {
      if (node.closest('defs') !== null) return null;
      if (node instanceof SVGPathElement) return { element: node, shape: node, ctm: toRoot.multiply(node.getScreenCTM() as DOMMatrix) };
      const use = node as SVGUseElement;
      const target = document.getElementById((use.getAttribute('href') ?? use.getAttribute('xlink:href') ?? '').replace(/^#/, ''));
      if (!(target instanceof SVGPathElement)) return null;
      const ctm = DOMMatrix.fromMatrix(toRoot.multiply(use.getScreenCTM() as DOMMatrix)).translate(use.x.baseVal.value, use.y.baseVal.value);
      return { element: use, shape: target, ctm };
    };
    return Array.from(document.querySelectorAll('svg path, svg use'))
      .map(drawn)
      .filter((found): found is NonNullable<typeof found> => found !== null && mark.test(found.shape.getAttribute('d') ?? ''))
      .map(({ element, shape, ctm }) => {
        const style = getComputedStyle(element);
        let opacity = 1;
        for (let node: Element | null = element; node !== null && node !== root; node = node.parentElement) opacity *= Number(getComputedStyle(node).opacity);
        const sw = style.stroke === 'none' ? 0 : parseFloat(style.strokeWidth);
        const animated: string[] = [];
        for (let node: Element | null = element; node !== null && node !== root; node = node.parentElement) {
          if (getComputedStyle(node).animationName !== 'none') animated.push(...Array.from(node.classList));
        }
        return {
          d: shape.getAttribute('d') as string,
          m: [ctm.a, ctm.b, ctm.c, ctm.d, ctm.e, ctm.f] as [number, number, number, number, number, number],
          fill: style.fill === 'none' ? null : hex(style.fill),
          stroke: sw > 0 ? hex(style.stroke) : null,
          sw,
          opacity: opacity * Number(style.fillOpacity || '1'),
          animated,
        };
      });
  }, '[ML](-?[\\d.]+) (-?[\\d.]+)L\\1 \\2(?=[LQCZ ])');
}

/** Les polygones (`M … L … Z`) et les disques du dessin, dans le repère du dessin : de quoi trouver un cadran (#23606). */
async function paintedShapes(page: import('@playwright/test').Page): Promise<{ readonly polygons: readonly Polygon[]; readonly discs: readonly Disc[] }> {
  return page.evaluate(() => {
    const root = document.querySelector('svg') as SVGSVGElement;
    const toRoot = (root.getScreenCTM() as DOMMatrix).inverse();
    const hex = (color: string): string | null => {
      const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/.exec(color);
      if (m === null || m[4] === '0') return null;
      return `#${[m[1], m[2], m[3]].map((c) => Number(c).toString(16).padStart(2, '0')).join('')}`;
    };
    const ancestry = (element: Element): { animated: string[]; spins: boolean; opacity: number } => {
      const animated: string[] = [];
      let spins = false;
      let opacity = 1;
      for (let node: Element | null = element; node !== null && node !== root; node = node.parentElement) {
        const style = getComputedStyle(node);
        opacity *= Number(style.opacity);
        if (style.animationName === 'none') continue;
        animated.push(...Array.from(node.classList));
        spins ||= /spin|rot|tick|turn/.test(style.animationName);
      }
      return { animated, spins, opacity };
    };
    const at = (element: SVGGraphicsElement, x: number, y: number): [number, number] => {
      const ctm = toRoot.multiply(element.getScreenCTM() as DOMMatrix);
      return [ctm.a * x + ctm.c * y + ctm.e, ctm.b * x + ctm.d * y + ctm.f];
    };
    const polygons = Array.from(document.querySelectorAll('svg path'))
      .filter((path) => /^M\s*-?[\d.]+[ ,]-?[\d.]+(\s*L\s*-?[\d.]+[ ,]-?[\d.]+){2,7}\s*Z$/.test((path.getAttribute('d') ?? '').trim()))
      .map((path) => {
        const element = path as SVGPathElement;
        const style = getComputedStyle(element);
        const d = element.getAttribute('d') as string;
        const numbers = (d.match(/-?[\d.]+/g) ?? []).map(Number);
        const points = numbers.flatMap((n, i) => (i % 2 === 0 ? [at(element, n, numbers[i + 1] as number)] : []));
        const { animated, spins, opacity } = ancestry(element);
        const sw = style.stroke === 'none' ? 0 : parseFloat(style.strokeWidth);
        return { d, points, layer: { fill: style.fill === 'none' ? null : hex(style.fill), stroke: sw > 0 ? hex(style.stroke) : null, sw, opacity }, animated, spins };
      });
    const discs = Array.from(document.querySelectorAll('svg circle')).map((circle) => {
      const element = circle as SVGCircleElement;
      const [cx, cy] = at(element, element.cx.baseVal.value, element.cy.baseVal.value);
      const ctm = toRoot.multiply(element.getScreenCTM() as DOMMatrix);
      const fill = getComputedStyle(element).fill;
      return { cx, cy, r: element.r.baseVal.value * Math.hypot(ctm.a, ctm.b), fill: fill === 'none' ? null : hex(fill) };
    });
    return { polygons, discs };
  });
}

/**
 * Les pièces graduées du dessin (`data-f`, #23532), dans l'ordre de leur rang :
 * leur géométrie dans leur repère, leur matrice vers le repère du dessin, leur
 * peinture (un dégradé se relit dans ses `<stop>`).
 */
async function graduatedPieces(page: import('@playwright/test').Page): Promise<readonly Graduated[]> {
  return page.evaluate(() => {
    const root = document.querySelector('svg') as SVGSVGElement;
    const toRoot = (root.getScreenCTM() as DOMMatrix).inverse();
    const hex = (color: string): string | null => {
      const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/.exec(color);
      if (m === null || m[4] === '0') return null;
      return `#${[m[1], m[2], m[3]].map((c) => Number(c).toString(16).padStart(2, '0')).join('')}`;
    };
    const unit = (value: string | null, fallback: number): number => {
      if (value === null || value.trim() === '') return fallback;
      return value.trim().endsWith('%') ? parseFloat(value) / 100 : parseFloat(value);
    };
    type Paint = { color: string } | { gradient: { from: string; to: string; x1: number; y1: number; x2: number; y2: number } };
    const paint = (value: string): Paint | null => {
      if (value === 'none') return null;
      const reference = /url\(["']?#([^"')]+)["']?\)/.exec(value);
      if (reference === null) {
        const color = hex(value);
        return color === null ? null : { color };
      }
      const gradient = document.getElementById(reference[1] as string);
      if (!(gradient instanceof SVGLinearGradientElement) || gradient.getAttribute('gradientUnits') === 'userSpaceOnUse') return null;
      const stops = Array.from(gradient.querySelectorAll('stop')).map((stop) => hex(getComputedStyle(stop).stopColor));
      const [from, to] = [stops[0], stops.at(-1)];
      if (from === null || from === undefined || to === null || to === undefined) return null;
      return {
        gradient: {
          from,
          to,
          x1: unit(gradient.getAttribute('x1'), 0),
          y1: unit(gradient.getAttribute('y1'), 0),
          x2: unit(gradient.getAttribute('x2'), 1),
          y2: unit(gradient.getAttribute('y2'), 0),
        },
      };
    };
    return Array.from(document.querySelectorAll('svg [data-f]'))
      .filter((node): node is SVGGeometryElement => node instanceof SVGGeometryElement && node.closest('defs') === null)
      .map((element) => {
        const style = getComputedStyle(element);
        const ctm = toRoot.multiply(element.getScreenCTM() as DOMMatrix);
        let opacity = 1;
        for (let node: Element | null = element; node !== null && node !== root; node = node.parentElement) opacity *= Number(getComputedStyle(node).opacity);
        const number = (name: string): number => parseFloat(element.getAttribute(name) ?? '0') || 0;
        const tag = element.tagName.toLowerCase();
        const sw = style.stroke === 'none' ? 0 : parseFloat(style.strokeWidth);
        return {
          index: Number(element.getAttribute('data-f')),
          tag: tag === 'rect' ? 'rect' : tag === 'circle' ? 'circle' : 'path',
          d: element.getAttribute('d'),
          x: number('x'),
          y: number('y'),
          width: number('width'),
          height: number('height'),
          rx: number('rx'),
          cx: number('cx'),
          cy: number('cy'),
          r: number('r'),
          m: [ctm.a, ctm.b, ctm.c, ctm.d, ctm.e, ctm.f],
          fill: paint(style.fill),
          stroke: sw > 0 ? paint(style.stroke) : null,
          sw,
          cap: style.strokeLinecap === 'round' ? 'round' : 'butt',
          opacity: opacity * Number(style.fillOpacity || '1'),
        } as const;
      });
  });
}

type Line = { readonly key: string; readonly reading: Reading; readonly painted: readonly Painted[] };

const layerOf = (painted: Painted): CatalogueInstantLayer => ({ fill: painted.fill, stroke: painted.stroke, sw: round(painted.sw), opacity: round(painted.opacity) });

function instantOf(entry: StickerCatalogueEntry, svg: string, painted: readonly Painted[]): { readonly instant: CatalogueInstant | null; readonly lines: number; readonly read: number } {
  const shapes = [...new Set(painted.map((p) => p.d))].filter(isTextPath);
  const lines = shapes.flatMap((d, i): readonly Line[] => {
    const reading = read(d);
    return reading === null ? [] : [{ key: String(i), reading, painted: painted.filter((p) => p.d === d) }];
  });
  const flows = isTextContainer(entry.id) && lines.length === shapes.length ? flowsOf(lines.map((line) => ({ key: line.key, width: line.reading.end - line.reading.start }))) : [];
  const written = flows.length > 0 ? flows.map((flowed) => ({ key: flowed.key, slot: 'ligne.1', datum: 'texte', part: null })) : chooseData(
    lines.map((line) => ({ key: line.key, text: line.reading.text, size: line.reading.size })),
    entry.t,
    entry.d as string,
  );
  const forms = written.length === 0 && entry.d === 'heure' ? formsOf(entry.t, lines.map((line) => ({ key: line.key, text: line.reading.text }))) : [];
  const chosen = forms.length > 0 ? forms.map((shaped) => ({ key: shaped.key, slot: 'ligne.1', datum: 'heure', part: null })) : written;
  if (chosen.length === 0) return { instant: null, lines: shapes.length, read: lines.length };
  const formOf = (key: string): Pick<CatalogueInstantLine, 'form'> => {
    const shaped = forms.find((f) => f.key === key);
    return shaped === undefined ? {} : { form: shaped.form };
  };
  const flowOf = (key: string): Pick<CatalogueInstantLine, 'flow'> => {
    const flowed = flows.find((f) => f.key === key);
    return flowed === undefined ? {} : { flow: flowed.flow };
  };
  const indexLines = lines.map((line): CatalogueInstantLine => {
    const choice = chosen.find((c) => c.key === line.key);
    const ink = line.painted.at(-1) as Painted;
    const width = line.reading.end - line.reading.start;
    return {
      slot: choice?.slot ?? null,
      datum: choice?.datum ?? 'texte',
      text: line.reading.text,
      part: choice?.part === null || choice === undefined ? null : { separator: choice.part.separator, index: choice.part.index },
      up: isUpper(line.reading.text),
      font: line.reading.font,
      size: round(line.reading.size),
      x: round(line.reading.start + width / 2),
      y: round(line.reading.baseline),
      w: round(width),
      ls: round(line.reading.letterSpacing),
      m: ink.m.map((n) => round(n, 4)) as unknown as CatalogueInstantLine['m'],
      layers: line.painted.map(layerOf),
      pd: pathDigest(line.painted[0]?.d ?? ''),
      ...formOf(line.key),
      ...flowOf(line.key),
    };
  });
  const data = lines.filter((line) => chosen.some((c) => c.key === line.key));
  const freeze = [...new Set(data.flatMap((line) => line.painted.flatMap((p) => p.animated)))].sort();
  return {
    instant: { src: filmSourceHash(svg), freeze, lines: indexLines.filter((line) => line.slot !== null) },
    lines: shapes.length,
    read: lines.length,
  };
}

/**
 * Un dessin d'heure dont aucune ligne ne porte l'heure : ses aiguilles la
 * montrent peut-être. Le cadran prend l'emplacement suivant (#23606).
 */
function withClock(
  entry: StickerCatalogueEntry,
  svg: string,
  written: ReturnType<typeof instantOf>,
  shapes: { readonly polygons: readonly Polygon[]; readonly discs: readonly Disc[] },
): ReturnType<typeof instantOf> {
  const slots = written.instant === null ? [] : catalogueInstantSlots(written.instant);
  if (slots.some((slot) => slot.datum === 'heure') || slots.length >= STICKER_INSTANT_MAX_DATA) return written;
  const found = clockOf(entry.t, shapes.polygons, shapes.discs, `${STICKER_CATALOGUE_LINE_PREFIX}${slots.length + 1}`, pathDigest);
  if (found === null) return written;
  const base = written.instant ?? { src: filmSourceHash(svg), freeze: [], lines: [] };
  return { ...written, instant: { ...base, freeze: [...new Set([...base.freeze, ...found.animated])].sort(), clock: found.clock } };
}

/**
 * Un dessin d'heure sans ligne ni cadran qui porte l'heure : ses segments
 * l'allument peut-être. L'afficheur prend l'emplacement suivant (#23630).
 */
function withDisplay(
  entry: StickerCatalogueEntry,
  svg: string,
  written: ReturnType<typeof instantOf>,
  shapes: { readonly polygons: readonly Polygon[]; readonly discs: readonly Disc[] },
): ReturnType<typeof instantOf> {
  const slots = written.instant === null ? [] : catalogueInstantSlots(written.instant);
  if (slots.some((slot) => slot.datum === 'heure') || slots.length >= STICKER_INSTANT_MAX_DATA) return written;
  const found = displayOf(entry.t, shapes.polygons, shapes.discs, `${STICKER_CATALOGUE_LINE_PREFIX}${slots.length + 1}`, pathDigest);
  if (found === null) return written;
  const base = written.instant ?? { src: filmSourceHash(svg), freeze: [], lines: [] };
  return { ...written, instant: { ...base, freeze: [...new Set([...base.freeze, ...found.animated])].sort(), display: found.display } };
}

/**
 * Un dessin dont une pièce graduée montre la valeur de son premier
 * emplacement : la jauge s'y attache (#23532). Un refus laisse la pièce dans
 * le film, et `--report` le dit.
 */
function withGauge(entry: StickerCatalogueEntry, written: ReturnType<typeof instantOf>, graduated: readonly Graduated[]): ReturnType<typeof instantOf> {
  if (written.instant === null || graduated.length === 0) return written;
  const [first] = catalogueInstantSlots(written.instant);
  if (first === undefined) return written;
  const verdict = gaugeOf(entry.id.slice(entry.id.indexOf('.') + 1), graduated, first.slot, first.text);
  if ('refused' in verdict) {
    if (report) console.log(`${entry.id} | jauge refusée : ${verdict.refused}`);
    return written;
  }
  return { ...written, instant: { ...written.instant, gauge: verdict.gauge } };
}

const timed = async (entry: StickerCatalogueEntry, svg: string, written: ReturnType<typeof instantOf>, page: import('@playwright/test').Page): Promise<ReturnType<typeof instantOf>> => {
  const shapes = await paintedShapes(page);
  return withDisplay(entry, svg, withClock(entry, svg, written, shapes), shapes);
};

const browser = await chromium.launch(browserLaunch());
const page = await browser.newPage();
const items: Record<string, CatalogueInstant> = {};
const tally = { drawings: 0, lines: 0, read: 0, instants: 0 };
for (const entry of entries) {
  const svg = svgOf(entry.id);
  const written = instantOf(entry, svg, await paintedTextPaths(page, svg));
  const shown = entry.d === 'heure' ? await timed(entry, svg, written, page) : written;
  const result = svg.includes('data-f=') ? withGauge(entry, shown, await graduatedPieces(page)) : shown;
  tally.drawings += 1;
  tally.lines += result.lines;
  tally.read += result.read;
  if (result.instant === null) continue;
  tally.instants += 1;
  items[entry.id] = result.instant;
  if (report) console.log(`${entry.id} | ${entry.t} | ${result.instant.lines.map((l) => `${l.slot}=${l.text} [${l.font} ${l.size}]`).join(' / ')}`);
}
await browser.close();

const used = new Set(Object.values(items).flatMap((item) => item.lines.map((line) => line.font)));
const index: CatalogueInstantIndex = {
  v: STICKER_CATALOGUE_INSTANTS_VERSION,
  box: BOX,
  fonts: Object.fromEntries(CATALOGUE_FONTS.filter((font) => used.has(font.id)).map((font) => [font.id, { file: `fonts/${font.file}`, weight: font.weight }])),
  items: Object.fromEntries(Object.entries(items).sort(([a], [b]) => (a < b ? -1 : 1))),
  scales: scalesOf(items),
};
if (ids === undefined) writeFileSync(INDEX_FILE, `${JSON.stringify(index)}\n`);
console.log(
  `${tally.drawings} dessins à donnée · ${tally.lines} lignes de texte · ${tally.read} relues · ${tally.instants} Instants écrits dans leur style (${used.size} polices)`,
);
