/**
 * RELIRE UN TEXTE VECTORISÉ (#23589) — les dessins du catalogue ont été
 * livrés avec leur texte converti en contours (#22809) : chaque ligne est UN
 * tracé, glyphe après glyphe, contour après contour. Ce module relit une telle
 * ligne : il confronte chaque contour aux glyphes d'une police connue — sa
 * boîte, son nombre de points, son barycentre — et rend le texte, la police,
 * la graisse, la taille, l'origine et la ligne de base.
 *
 * Rien n'est deviné : une ligne dont un contour ne correspond à aucun glyphe
 * d'une même police, à une même taille et sur une même ligne de base, n'est
 * pas relue (`null`).
 */
import { createRequire } from 'node:module';

export type Point = readonly [number, number];
export type Box = readonly [number, number, number, number];
export type Contour = { readonly points: number; readonly box: Box; readonly centre: Point; readonly outline: readonly Point[] };

type FontkitPath = { readonly commands: readonly { readonly command: string; readonly args: readonly number[] }[] };
type FontkitGlyph = { readonly id: number; readonly path: FontkitPath; readonly advanceWidth: number };
type FontkitFont = {
  readonly unitsPerEm: number;
  readonly variationAxes: Record<string, { readonly min: number; readonly max: number; readonly default: number }>;
  getVariation(settings: Record<string, number>): FontkitFont;
  glyphForCodePoint(codePoint: number): FontkitGlyph | null;
};

const fontkit = createRequire(import.meta.url)('fontkit') as { openSync(path: string): FontkitFont };

/** Les caractères qu'une ligne du catalogue peut porter. */
const CHARACTERS = [
  ...new Set(
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!?.,:;-–—+%°/\'’‘"“”«»()&@#*€$×=<>…~_·•|[]{}' +
      'ÀÂÄÇÉÈÊËÎÏÔÖÙÛÜŸàâäçéèêëîïôöùûüÿœŒæÆñÑáíóúÁÍÓÚ¡¿ßãõÃÕ' +
      '›‹→←↑↓',
  ),
];

/** Une police relue : son identifiant, son fichier, et la graisse à laquelle elle a servi. */
export type ReadableFont = { readonly id: string; readonly file: string; readonly weight: number | null };

type Glyph = { readonly character: string; readonly contours: readonly Contour[]; readonly advance: number };
type Table = { readonly font: ReadableFont; readonly glyphs: readonly Glyph[]; readonly unitsPerEm: number; readonly space: number };

const contourOf = (points: readonly Point[]): Contour => {
  const xs = points.map((point) => point[0]);
  const ys = points.map((point) => point[1]);
  return {
    points: points.length,
    box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)],
    centre: [xs.reduce((sum, x) => sum + x, 0) / points.length, ys.reduce((sum, y) => sum + y, 0) / points.length],
    outline: points,
  };
};

const glyphContours = (path: FontkitPath): readonly Contour[] =>
  path.commands
    .reduce<readonly (readonly Point[])[]>((contours, { command, args }) => {
      if (command === 'closePath') return contours;
      const points = Array.from({ length: args.length / 2 }, (_, i) => [args[2 * i] as number, args[2 * i + 1] as number] as const);
      return command === 'moveTo' ? [...contours, points] : [...contours.slice(0, -1), [...(contours.at(-1) ?? []), ...points]];
    }, [])
    .map(contourOf);

export function openReadableFont(font: ReadableFont): Table {
  const opened = fontkit.openSync(font.file);
  const instance = font.weight === null ? opened : opened.getVariation({ wght: font.weight });
  const glyphs = CHARACTERS.flatMap((character) => {
    const glyph = instance.glyphForCodePoint(character.codePointAt(0) as number);
    if (glyph === null || glyph.id === 0) return [];
    const contours = glyphContours(glyph.path);
    return contours.length === 0 ? [] : [{ character, contours, advance: glyph.advanceWidth }];
  });
  const space = instance.glyphForCodePoint(32)?.advanceWidth ?? instance.unitsPerEm / 4;
  return { font, glyphs, unitsPerEm: instance.unitsPerEm, space };
}

/** Les lettres sans hampe ni jambage : leur haut est la hauteur d'œil, celui de leur capitale la hauteur des capitales. */
const X_HEIGHT_LETTERS = 'acemnorsuvwxz';

/**
 * Une police SANS MINUSCULES (Bangers, Luckiest Guy, Bebas Neue) dessine ses minuscules à la hauteur des
 * capitales, souvent comme des variantes de celles-ci : le relevé ne peut pas les distinguer et lit « LYOn »
 * ce qui est écrit « LYON ». Elle se reconnaît à sa hauteur d'œil, égale à celle des capitales.
 */
export function isCapsOnly(table: Table): boolean {
  const top = (character: string): number | undefined => {
    const glyph = table.glyphs.find((candidate) => candidate.character === character);
    return glyph === undefined ? undefined : Math.max(...glyph.contours.map((contour) => contour.box[3]));
  };
  const ratios = [...X_HEIGHT_LETTERS].flatMap((lower) => {
    const small = top(lower);
    const capital = top(lower.toUpperCase());
    return small === undefined || capital === undefined || capital <= 0 ? [] : [small / capital];
  });
  return ratios.length > 0 && ratios.filter((ratio) => ratio > 0.9).length >= ratios.length * 0.8;
}

/** Les contours d'un tracé SVG en coordonnées absolues (`M`, `L`, `Q`, `C`, `Z`, tel que les émet un convertisseur de texte). */
export function pathContours(d: string): readonly Contour[] {
  return d
    .split(/(?=M)/)
    .filter((part) => part.trim() !== '')
    .map((part) => {
      const all = [...part.matchAll(/(-?\d*\.?\d+(?:e-?\d+)?)[ ,]+(-?\d*\.?\d+(?:e-?\d+)?)/g)].map((m) => [Number(m[1]), Number(m[2])] as const);
      const distinct = all.filter((point, i) => i === 0 || point[0] !== all[i - 1]?.[0] || point[1] !== all[i - 1]?.[1]);
      const first = distinct[0];
      const last = distinct.at(-1);
      const open = distinct.length > 1 && first !== undefined && last !== undefined && first[0] === last[0] && first[1] === last[1] ? distinct.slice(0, -1) : distinct;
      return contourOf(open);
    });
}

/** Un tracé de texte se reconnaît à la marque du convertisseur : un segment de longueur nulle (`L x y` répété). */
export const isTextPath = (d: string): boolean => /[ML](-?[\d.]+) (-?[\d.]+)L\1 \2(?=[LQCZ ])/.test(d);

export type Reading = {
  readonly text: string;
  readonly font: string;
  readonly size: number;
  /** L'origine du premier glyphe et la fin de l'avance du dernier, sur la ligne de base. */
  readonly start: number;
  readonly end: number;
  readonly baseline: number;
  /** L'espacement ajouté entre deux glyphes, en unités du dessin (0 sans interlettrage). */
  readonly letterSpacing: number;
};

type Fit = { readonly error: number; readonly origin: number };

/**
 * Le convertisseur simplifie parfois un contour : il en RETIRE des points alignés (l'accent d'un « É » en
 * Quicksand en perd deux). Il n'en ajoute jamais plus d'un : l'écart toléré n'est donc large que dans ce
 * sens, et borné à un point sur huit du contour.
 */
const POINT_SLACK = (points: number): number => Math.max(1, Math.floor(points / 4));

/**
 * Simplifié, un contour ne garde que des points du glyphe : chacun doit en retrouver un, à l'échelle et à
 * l'origine relues. La boîte et le nombre de points ne distinguent pas toujours deux lettres (« n » et « z »
 * en Caveat ont la même boîte, à un point près sur cent) ; le tracé, si.
 */
const traces = (found: Contour, expected: Contour, origin: number, baseline: number, scale: number, reach: number): boolean =>
  found.outline.every(([x, y]) =>
    expected.outline.some(([gx, gy]) => Math.abs(origin + gx * scale - x) <= reach && Math.abs(baseline - gy * scale - y) <= reach),
  );

function fitAt(contours: readonly Contour[], at: number, glyph: Glyph, scale: number, baseline: number): Fit | null {
  if (at + glyph.contours.length > contours.length) return null;
  const tolerance = Math.max(0.25, scale * 30);
  return glyph.contours.reduce<Fit | null>((fit, expected, k) => {
    if (fit === null) return null;
    const found = contours[at + k] as Contour;
    const missing = expected.points - 1 - found.points;
    if (missing < -1 || missing > POINT_SLACK(expected.points)) return null;
    const width = (expected.box[2] - expected.box[0]) * scale;
    const height = (expected.box[3] - expected.box[1]) * scale;
    const foundWidth = found.box[2] - found.box[0];
    const foundHeight = found.box[3] - found.box[1];
    if (Math.abs(width - foundWidth) > tolerance || Math.abs(height - foundHeight) > tolerance) return null;
    const top = baseline - expected.box[3] * scale;
    if (Math.abs(top - found.box[1]) > tolerance) return null;
    const origin = found.box[0] - expected.box[0] * scale;
    if (k > 0 && Math.abs(origin - fit.origin) > tolerance) return null;
    const centreX = origin + expected.centre[0] * scale;
    const centreY = baseline - expected.centre[1] * scale;
    if (Math.abs(centreX - found.centre[0]) > tolerance * 2.5 || Math.abs(centreY - found.centre[1]) > tolerance * 2.5) return null;
    if (!traces(found, expected, origin, baseline, scale, tolerance * 2)) return null;
    const error = Math.abs(width - foundWidth) + Math.abs(height - foundHeight) + Math.abs(top - found.box[1]) + Math.abs(expected.points - 1 - found.points) * scale * 5;
    return { error: fit.error + error, origin: k === 0 ? origin : fit.origin };
  }, { error: 0, origin: 0 });
}

type Partial = { readonly glyphs: readonly Glyph[]; readonly error: number; readonly origins: readonly number[]; readonly end: number };

function readFrom(table: Table, contours: readonly Contour[], scale: number, baseline: number, first: Glyph, fit: Fit): Partial | null {
  const step = (at: number, done: Partial, budget: number): Partial | null => {
    if (at >= contours.length) return done;
    if (budget <= 0) return null;
    const candidates = table.glyphs
      .map((glyph) => ({ glyph, fit: fitAt(contours, at, glyph, scale, baseline) }))
      .filter((c): c is { readonly glyph: Glyph; readonly fit: Fit } => c.fit !== null && c.fit.origin > done.end - table.unitsPerEm * scale * 0.3)
      .sort((a, b) => b.glyph.contours.length - a.glyph.contours.length || a.fit.error - b.fit.error)
      .slice(0, 4);
    for (const candidate of candidates) {
      const next = step(
        at + candidate.glyph.contours.length,
        {
          glyphs: [...done.glyphs, candidate.glyph],
          error: done.error + candidate.fit.error,
          origins: [...done.origins, candidate.fit.origin],
          end: candidate.fit.origin + candidate.glyph.advance * scale,
        },
        budget - 1,
      );
      if (next !== null) return next;
    }
    return null;
  };
  return step(first.contours.length, { glyphs: [first], error: fit.error, origins: [fit.origin], end: fit.origin + first.advance * scale }, 200);
}

function readWith(table: Table, contours: readonly Contour[]): (Reading & { readonly score: number }) | null {
  const head = contours[0];
  if (head === undefined) return null;
  return table.glyphs.reduce<(Reading & { readonly score: number }) | null>((best, first) => {
    const expected = first.contours[0] as Contour;
    const height = expected.box[3] - expected.box[1];
    if (height <= 0) return best;
    const scale = (head.box[3] - head.box[1]) / height;
    if (!(scale > 0)) return best;
    const baseline = head.box[1] + expected.box[3] * scale;
    const fit = fitAt(contours, 0, first, scale, baseline);
    if (fit === null) return best;
    const read = readFrom(table, contours, scale, baseline, first, fit);
    if (read === null) return best;
    const score = read.error / contours.length;
    if (best !== null && best.score <= score) return best;
    const { text, letterSpacing } = spell(read, table, scale);
    return { text, font: table.font.id, size: scale * table.unitsPerEm, start: read.origins[0] as number, end: read.end, baseline, letterSpacing, score };
  }, null);
}

/**
 * Les écarts entre deux glyphes : l'interlettrage est leur médiane (un texte
 * espacé « T O K Y O » n'a pas d'espaces, il a un interlettrage), et une espace
 * est un écart qui dépasse l'interlettrage d'au moins une demi-espace.
 */
function spell(read: Partial, table: Table, scale: number): { readonly text: string; readonly letterSpacing: number } {
  const gaps = read.origins.slice(1).map((origin, i) => origin - ((read.origins[i] as number) + (read.glyphs[i] as Glyph).advance * scale));
  const sorted = [...gaps].sort((a, b) => a - b);
  const median = sorted.length === 0 ? 0 : (sorted[Math.floor((sorted.length - 1) / 2)] as number);
  const letterSpacing = Math.abs(median) < 0.3 ? 0 : median;
  const word = table.space * scale;
  const text = read.glyphs
    .map((glyph, i) => {
      const gap = i === 0 ? 0 : (gaps[i - 1] as number) - letterSpacing;
      const spaces = gap > word * 0.6 ? ' '.repeat(Math.max(1, Math.round(gap / (word + letterSpacing)))) : '';
      return spaces + glyph.character;
    })
    .join('');
  return { text, letterSpacing };
}

/** Relit une ligne de texte vectorisé avec les polices données ; la plus juste l'emporte. */
export function readTextPath(d: string, tables: readonly Table[]): Reading | null {
  const contours = pathContours(d);
  const best = tables.reduce<(Reading & { readonly score: number }) | null>((winner, table) => {
    const read = readWith(table, contours);
    return read !== null && (winner === null || read.score < winner.score) ? read : winner;
  }, null);
  if (best === null) return null;
  const { score: _score, ...reading } = best;
  return reading;
}
