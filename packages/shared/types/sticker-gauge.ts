/**
 * LES JAUGES D'UN INSTANT (#23532) — une pièce graduée (l'anneau d'une
 * batterie, l'aiguille d'un compteur, la barre d'un sondage) qui MONTRE la
 * valeur que l'Instant écrit.
 *
 * Le film publié ne la porte pas : comme le texte d'une zone, le client la
 * peint par-dessus le film, à la valeur saisie dans l'emplacement `slot`.
 * Une jauge se lit ainsi :
 * 1. `stickerGaugeValue` tire un nombre du texte selon la lecture déclarée
 *    (un pourcentage, une fraction « 3/7 », une durée « 4 h 12 », une heure,
 *    une distance « 3,2 km »…) ; un texte qui n'en dit aucun ne peint rien ;
 * 2. `stickerGaugeFraction` le porte entre les bornes, en échelle linéaire ou
 *    logarithmique, retournée si la jauge se remplit quand la valeur baisse ;
 * 3. `stickerGaugeShapes` pose chaque pièce à cette fraction, dans le repère
 *    de la jauge (`m`, la matrice du dessin, s'applique par-dessus).
 *
 * Un client livré ignore `gauges` : il joue le film sans jauge et écrit le
 * texte. Une jauge que le lecteur ne comprend pas (une pièce d'un genre
 * inconnu) se retire seule, sans refuser le manifeste
 * (`readStickerGauges`).
 */
import * as z from 'zod/mini';

import { catalogueInstantClockTime } from './sticker-clock-time.js';

export const STICKER_GAUGE_READINGS = ['nombre', 'pourcentage', 'fraction', 'duree', 'heure', 'distance'] as const;
export type StickerGaugeReading = (typeof STICKER_GAUGE_READINGS)[number];

export const STICKER_GAUGE_LIMITS = {
  maxGauges: 2,
  maxPieces: 4,
  maxBands: 4,
  /** Une coordonnée tient dans trois carrés de 512 : le dessin et ses débords. */
  minCoordinate: -512,
  maxCoordinate: 1024,
  maxLength: 512,
  maxAngle: 720,
  maxSlotLength: 32,
} as const;

const COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

/** Une couleur pleine, ou un dégradé linéaire posé sur la boîte de la pièce peinte (comme `objectBoundingBox` en SVG). */
export type StickerGaugePaint =
  | { readonly color: string }
  | { readonly gradient: { readonly from: string; readonly to: string; readonly x1: number; readonly y1: number; readonly x2: number; readonly y2: number } };

/** Une peinture qui change avec la valeur : la première bande dont `upTo` atteint la fraction l'emporte, `paint` au-delà (la pile rougit sous 20 %). */
export type StickerGaugeBand = { readonly upTo: number; readonly paint: StickerGaugePaint };

/** Un arc tracé depuis `start` sur `sweep` × la fraction, en degrés, 0 à trois heures, dans le sens des aiguilles. */
export type StickerGaugeArc = {
  readonly kind: 'arc';
  readonly cx: number;
  readonly cy: number;
  readonly r: number;
  readonly start: number;
  readonly sweep: number;
  readonly width: number;
  readonly cap: 'round' | 'butt';
  readonly paint: StickerGaugePaint;
  readonly bands?: readonly StickerGaugeBand[];
  readonly opacity: number;
};

/** Une barre qui s'allonge vers la droite : `width` × la fraction, jamais moins de `floor` pixels. */
export type StickerGaugeBar = {
  readonly kind: 'barre';
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly radius: number;
  readonly floor: number;
  readonly paint: StickerGaugePaint;
  readonly bands?: readonly StickerGaugeBand[];
  readonly opacity: number;
};

/** Une aiguille qui tourne autour de (`cx`, `cy`), tracée du rayon `from` au rayon `to`. */
export type StickerGaugeNeedle = {
  readonly kind: 'aiguille';
  readonly cx: number;
  readonly cy: number;
  readonly from: number;
  readonly to: number;
  readonly start: number;
  readonly sweep: number;
  readonly width: number;
  readonly cap: 'round' | 'butt';
  readonly paint: StickerGaugePaint;
  readonly opacity: number;
};

/** Un bouton posé au bout d'une pièce précédente (`on`, son rang dans `pieces`). */
export type StickerGaugeKnob = {
  readonly kind: 'bouton';
  readonly on: number;
  readonly r: number;
  readonly fill: string;
  readonly stroke: string | null;
  readonly strokeWidth: number;
};

export type StickerGaugePiece = StickerGaugeArc | StickerGaugeBar | StickerGaugeNeedle | StickerGaugeKnob;

export type StickerGaugeMatrix = readonly [number, number, number, number, number, number];

export type StickerGauge = {
  /** L'emplacement dont la valeur se lit : une zone de l'item (ou une ligne du relevé). */
  readonly slot: string;
  readonly reading: StickerGaugeReading;
  readonly min: number;
  readonly max: number;
  /** Une échelle logarithmique (une distance de 100 m à 10 000 km) ; `min` est alors positif. */
  readonly log?: true;
  /** La jauge se remplit quand la valeur BAISSE (un compte à rebours, une arrivée). */
  readonly invert?: true;
  /** La fraction peinte ne sort pas de [`floor`, `ceil`] : un anneau vide garde son point, un anneau plein sa jointure. */
  readonly floor: number;
  readonly ceil: number;
  /** La matrice du dessin, appliquée à toutes les pièces ; absente, l'identité. */
  readonly m?: StickerGaugeMatrix;
  readonly pieces: readonly StickerGaugePiece[];
};

const L = STICKER_GAUGE_LIMITS;
const finite = z.number().check(z.refine(Number.isFinite));
const coordinate = z.number().check(z.gte(L.minCoordinate), z.lte(L.maxCoordinate));
const length = z.number().check(z.gte(0), z.lte(L.maxLength));
const positive = z.number().check(z.gt(0), z.lte(L.maxLength));
const angle = z.number().check(z.gte(-L.maxAngle), z.lte(L.maxAngle));
const unit = z.number().check(z.gte(0), z.lte(1));
const opacity = z.number().check(z.gt(0), z.lte(1));
const color = z.string().check(z.regex(COLOR_PATTERN));
const cap = z.enum(['round', 'butt']);
const paint = z.union([
  z.object({ color }),
  z.object({ gradient: z.object({ from: color, to: color, x1: unit, y1: unit, x2: unit, y2: unit }) }),
]);

const isRising = (bands: readonly { readonly upTo: number }[]): boolean => bands.every((band, i) => i === 0 || band.upTo > (bands[i - 1]?.upTo ?? 1));
const bands = z.optional(z.array(z.object({ upTo: unit, paint })).check(z.maxLength(L.maxBands), z.refine(isRising)));
const arcSchema = z.object({ kind: z.literal('arc'), cx: coordinate, cy: coordinate, r: positive, start: angle, sweep: angle, width: positive, cap, paint, bands, opacity });
const barSchema = z.object({ kind: z.literal('barre'), x: coordinate, y: coordinate, width: positive, height: positive, radius: length, floor: length, paint, bands, opacity });
const needleSchema = z.object({ kind: z.literal('aiguille'), cx: coordinate, cy: coordinate, from: length, to: positive, start: angle, sweep: angle, width: positive, cap, paint, opacity });
const knobSchema = z.object({ kind: z.literal('bouton'), on: z.int().check(z.gte(0), z.lt(L.maxPieces)), r: positive, fill: color, stroke: z.nullable(color), strokeWidth: length });

const gaugeShape = z.object({
  slot: z.string().check(z.minLength(1), z.maxLength(L.maxSlotLength)),
  reading: z.enum(STICKER_GAUGE_READINGS),
  min: finite,
  max: finite,
  log: z.optional(z.literal(true)),
  invert: z.optional(z.literal(true)),
  floor: unit,
  ceil: unit,
  m: z.optional(z.tuple([finite, finite, finite, finite, finite, finite])),
  pieces: z.array(z.union([arcSchema, barSchema, needleSchema, knobSchema])).check(z.minLength(1), z.maxLength(L.maxPieces)),
});

/** Les bornes se suivent, l'échelle logarithmique part d'un positif, un bouton suit une pièce peinte AVANT lui. */
const isCoherent = (gauge: z.infer<typeof gaugeShape>): boolean =>
  gauge.min < gauge.max &&
  gauge.floor <= gauge.ceil &&
  (gauge.log !== true || gauge.min > 0) &&
  gauge.pieces.every((piece, i) => piece.kind !== 'bouton' || (piece.on < i && gauge.pieces[piece.on]?.kind !== 'bouton'));

/** Le schéma d'UNE jauge, strict : l'écriture d'un pack le prend tel quel. */
export const stickerGaugeSchema = gaugeShape.check(z.refine(isCoherent));

/**
 * Les jauges qu'un lecteur comprend, dans l'ordre : une entrée illisible (un
 * genre de pièce venu d'une version plus récente) se retire, les autres
 * restent. `slots` borne les emplacements admis : une jauge qui lit un
 * emplacement absent se retire aussi.
 */
export function readStickerGauges(input: unknown, slots: readonly string[]): readonly StickerGauge[] {
  if (!Array.isArray(input)) return [];
  return input
    .slice(0, L.maxGauges)
    .flatMap((entry) => {
      const parsed = stickerGaugeSchema.safeParse(entry);
      return parsed.success && slots.includes(parsed.data.slot) ? [parsed.data] : [];
    });
}

// MARK: - La valeur écrite

const DIGITS: readonly (readonly [number, number])[] = [
  [0x0660, 0x0669],
  [0x06f0, 0x06f9],
];

/** Les chiffres arabes-indiens deviennent latins, le signe moins et les espaces fines deviennent ASCII. */
function normalized(text: string): string {
  return [...text]
    .map((char) => {
      const code = char.codePointAt(0) ?? 0;
      const range = DIGITS.find(([low, high]) => code >= low && code <= high);
      if (range !== undefined) return String(code - range[0]);
      if (char === '−' || char === '–') return '-';
      if (char === ' ' || char === ' ' || char === ' ') return ' ';
      if (char === '٫') return ',';
      return char;
    })
    .join('');
}

/**
 * Un nombre : le signe moins ne compte que détaché d'un mot (« J-12 » dit 12), les milliers se séparent d'une espace.
 * Les motifs s'écrivent sans `\b` : le miroir Swift les lit par ICU, dont la frontière de mot n'est pas celle de JavaScript.
 */
const NUMBER = /(?:(?<![\p{L}\p{N}])-)?(?:\d{1,3}(?: \d{3})+(?!\d)|\d+)(?:[.,]\d+)?/u;
const numberOf = (raw: string): number => Number(raw.replace(/ /g, '').replace(',', '.'));
const firstNumber = (text: string): number | null => {
  const found = NUMBER.exec(text);
  return found === null ? null : numberOf(found[0]);
};

const fractionOf = (text: string): number | null => {
  const found = /(\d+(?:[.,]\d+)?)\s*(?:\/|sur|of|de|von|di|من)\s*(\d+(?:[.,]\d+)?)/u.exec(text);
  if (found === null) return null;
  const whole = numberOf(found[2] ?? '');
  return whole > 0 ? numberOf(found[1] ?? '') / whole : null;
};

/** Une durée, en minutes : « 4 h 12 », « 12:30 » (minutes:secondes), « 25 min », « 40 s », sinon un nombre de minutes. */
const durationOf = (text: string): number | null => {
  const hours = /(\d+)\s*h\s*(\d{1,2})?/u.exec(text);
  if (hours !== null) return Number(hours[1]) * 60 + Number(hours[2] ?? 0);
  const clock = /(\d{1,3}):(\d{2})/.exec(text);
  if (clock !== null) return Number(clock[1]) + Number(clock[2]) / 60;
  const seconds = /(\d+(?:[.,]\d+)?)\s*s(?:ec)?(?![A-Za-z0-9_])/u.exec(text);
  if (seconds !== null && !/min/u.test(text)) return numberOf(seconds[1] ?? '') / 60;
  return firstNumber(text);
};

/**
 * Une heure du jour, en minutes depuis minuit : « 17:04 », « 17 h 04 », « 8h », « 7:53 PM » — la lecture des
 * aiguilles d'un cadran (`catalogueInstantClockTime`), la même pour la jauge.
 */
const clockOf = (text: string): number | null => {
  const time = catalogueInstantClockTime(text);
  return time === null ? null : time.hours * 60 + time.minutes;
};

/** Une distance, en kilomètres : « 3,2 km », « 850 m », « 2 mi ». */
const distanceOf = (text: string): number | null => {
  const found = new RegExp(`(${NUMBER.source})\\s*(km|mi|m)?(?![A-Za-z0-9_])`, 'u').exec(text);
  if (found === null) return null;
  const value = numberOf(found[1] ?? '');
  return found[2] === 'm' ? value / 1000 : found[2] === 'mi' ? value * 1.609344 : value;
};

/** Le nombre que le texte dit, selon la lecture de la jauge ; `null` quand il n'en dit aucun. */
export function stickerGaugeValue(reading: StickerGaugeReading, text: string): number | null {
  const plain = normalized(text);
  switch (reading) {
    case 'nombre':
    case 'pourcentage':
      return firstNumber(plain);
    case 'fraction':
      return fractionOf(plain);
    case 'duree':
      return durationOf(plain);
    case 'heure':
      return clockOf(plain);
    case 'distance':
      return distanceOf(plain);
  }
}

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

/** La fraction que la jauge peint pour ce texte, entre `floor` et `ceil` ; `null` quand le texte ne dit aucune valeur. */
export function stickerGaugeFraction(gauge: Pick<StickerGauge, 'reading' | 'min' | 'max' | 'log' | 'invert' | 'floor' | 'ceil'>, text: string): number | null {
  const value = stickerGaugeValue(gauge.reading, text);
  if (value === null || !Number.isFinite(value)) return null;
  const raw =
    gauge.log === true
      ? value <= 0
        ? 0
        : (Math.log10(value) - Math.log10(gauge.min)) / (Math.log10(gauge.max) - Math.log10(gauge.min))
      : (value - gauge.min) / (gauge.max - gauge.min);
  const filled = clamp(raw, 0, 1);
  return clamp(gauge.invert === true ? 1 - filled : filled, gauge.floor, gauge.ceil);
}

// MARK: - Les pièces posées

export type StickerGaugeShape =
  | { readonly kind: 'arc'; readonly cx: number; readonly cy: number; readonly r: number; readonly from: number; readonly to: number; readonly width: number; readonly cap: 'round' | 'butt'; readonly paint: StickerGaugePaint; readonly opacity: number }
  | { readonly kind: 'barre'; readonly x: number; readonly y: number; readonly width: number; readonly height: number; readonly radius: number; readonly paint: StickerGaugePaint; readonly opacity: number }
  | { readonly kind: 'aiguille'; readonly x1: number; readonly y1: number; readonly x2: number; readonly y2: number; readonly width: number; readonly cap: 'round' | 'butt'; readonly paint: StickerGaugePaint; readonly opacity: number }
  | { readonly kind: 'bouton'; readonly cx: number; readonly cy: number; readonly r: number; readonly fill: string; readonly stroke: string | null; readonly strokeWidth: number };

const RADIANS = Math.PI / 180;
const pointAt = (cx: number, cy: number, r: number, degrees: number): readonly [number, number] => [cx + r * Math.cos(degrees * RADIANS), cy + r * Math.sin(degrees * RADIANS)];

const paintAt = (piece: Pick<StickerGaugeArc, 'paint' | 'bands'>, fraction: number): StickerGaugePaint =>
  piece.bands?.find((band) => fraction <= band.upTo)?.paint ?? piece.paint;

const placed = (piece: Exclude<StickerGaugePiece, StickerGaugeKnob>, fraction: number): Exclude<StickerGaugeShape, { readonly kind: 'bouton' }> => {
  switch (piece.kind) {
    case 'arc':
      return { kind: 'arc', cx: piece.cx, cy: piece.cy, r: piece.r, from: piece.start, to: piece.start + piece.sweep * fraction, width: piece.width, cap: piece.cap, paint: paintAt(piece, fraction), opacity: piece.opacity };
    case 'barre':
      return { kind: 'barre', x: piece.x, y: piece.y, width: Math.max(piece.floor, piece.width * fraction), height: piece.height, radius: piece.radius, paint: paintAt(piece, fraction), opacity: piece.opacity };
    case 'aiguille': {
      const turn = piece.start + piece.sweep * fraction;
      const [x1, y1] = pointAt(piece.cx, piece.cy, piece.from, turn);
      const [x2, y2] = pointAt(piece.cx, piece.cy, piece.to, turn);
      return { kind: 'aiguille', x1, y1, x2, y2, width: piece.width, cap: piece.cap, paint: piece.paint, opacity: piece.opacity };
    }
  }
};

/** Le bout d'une pièce posée : la fin de l'arc, l'extrémité droite de la barre, la pointe de l'aiguille. */
const endOf = (shape: StickerGaugeShape): readonly [number, number] => {
  switch (shape.kind) {
    case 'arc':
      return pointAt(shape.cx, shape.cy, shape.r, shape.to);
    case 'barre':
      return [shape.x + shape.width, shape.y + shape.height / 2];
    case 'aiguille':
      return [shape.x2, shape.y2];
    case 'bouton':
      return [shape.cx, shape.cy];
  }
};

/** Les pièces de la jauge, posées à cette fraction, dans l'ordre où elles se peignent. */
export function stickerGaugeShapes(gauge: Pick<StickerGauge, 'pieces'>, fraction: number): readonly StickerGaugeShape[] {
  return gauge.pieces.reduce<readonly StickerGaugeShape[]>((shapes, piece) => {
    if (piece.kind !== 'bouton') return [...shapes, placed(piece, fraction)];
    const anchor = shapes[piece.on];
    if (anchor === undefined) return shapes;
    const [cx, cy] = endOf(anchor);
    return [...shapes, { kind: 'bouton', cx, cy, r: piece.r, fill: piece.fill, stroke: piece.stroke, strokeWidth: piece.strokeWidth }];
  }, []);
}

/** Le tracé SVG d'un arc posé, en deux demi-arcs au-delà de 180° (un seul `A` ne ferme pas un cercle). */
export function stickerGaugeArcPath(shape: Pick<Extract<StickerGaugeShape, { readonly kind: 'arc' }>, 'cx' | 'cy' | 'r' | 'from' | 'to'>): string {
  const sweep = shape.to - shape.from;
  if (Math.abs(sweep) < 1e-6) return '';
  const direction = sweep > 0 ? 1 : 0;
  const middle = shape.from + sweep / 2;
  const [x0, y0] = pointAt(shape.cx, shape.cy, shape.r, shape.from);
  const [xm, ym] = pointAt(shape.cx, shape.cy, shape.r, middle);
  const [x1, y1] = pointAt(shape.cx, shape.cy, shape.r, shape.to);
  const f = (n: number): string => Number(n.toFixed(3)).toString();
  return `M${f(x0)} ${f(y0)}A${f(shape.r)} ${f(shape.r)} 0 0 ${direction} ${f(xm)} ${f(ym)}A${f(shape.r)} ${f(shape.r)} 0 0 ${direction} ${f(x1)} ${f(y1)}`;
}
