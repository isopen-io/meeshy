/**
 * LES JAUGES DES INSTANTS (#23532) : une pièce graduée (`data-f`) MONTRE la
 * valeur que l'Instant écrit — l'anneau d'une batterie, l'aiguille d'un
 * compteur, la barre d'un sondage.
 *
 * Les dessins à pièces graduées sortent du générateur des Instants « nets »,
 * dont chaque habillage pose sa pièce d'une seule façon (`SKINS`) : un arc qui
 * part de midi (anneau) ou de neuf heures (demi-jauge), une barre qui
 * s'allonge (barre, pile, lecteur), une aiguille qui tourne sur 270° ou un
 * secteur qui s'ouvre (cadran). Ce module relit la pièce dans le dessin, lui
 * associe la LECTURE de sa valeur (`GAUGE_READINGS`), puis vérifie que le
 * texte d'exemple, lu ainsi, pose la pièce là où le dessin la montre : une
 * lecture qui ne reproduit pas le dessin n'entre pas, et la pièce reste
 * dessinée dans le film.
 *
 * Les bornes sont des conventions, une par dessin, choisies pour reproduire le
 * dessin d'exemple : la décision les liste. Une pièce qui ne suit aucune valeur
 * écrite (la progression d'un morceau, un colis « en route ») n'a pas de
 * lecture et reste dans son dessin.
 */
import {
  stickerGaugeFraction,
  stickerGaugeSchema,
  stickerGaugeShapes,
  type StickerGauge,
  type StickerGaugeMatrix,
  type StickerGaugePaint,
  type StickerGaugePiece,
  type StickerGaugeReading,
} from '@meeshy/shared/types/sticker-gauge';

/** Une pièce graduée telle que Chromium la peint, dans le repère de sa matrice. */
export type Graduated = {
  readonly index: number;
  readonly tag: 'path' | 'rect' | 'circle';
  readonly d: string | null;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly rx: number;
  readonly cx: number;
  readonly cy: number;
  readonly r: number;
  readonly m: StickerGaugeMatrix;
  readonly fill: StickerGaugePaint | null;
  readonly stroke: StickerGaugePaint | null;
  readonly sw: number;
  readonly cap: 'round' | 'butt';
  readonly opacity: number;
};

type Reading = {
  readonly reading: StickerGaugeReading;
  readonly min: number;
  readonly max: number;
  readonly log?: true;
  readonly invert?: true;
};

const percent: Reading = { reading: 'pourcentage', min: 0, max: 100 };
const fraction: Reading = { reading: 'fraction', min: 0, max: 1 };
const number = (min: number, max: number): Reading => ({ reading: 'nombre', min, max });
const minutes = (max: number, invert?: true): Reading => ({ reading: 'duree', min: 0, max, ...(invert === undefined ? {} : { invert }) });

/** La lecture de chaque dessin dont la pièce suit la valeur écrite, par nom de dessin du pack « instants ». */
export const GAUGE_READINGS: Readonly<Record<string, Reading>> = {
  'arrivee-anneau': minutes(36, true),
  'batterie-anneau': percent,
  'batterie-barre': percent,
  'batterie-pile': percent,
  'coeur-anneau': number(0, 180),
  'coeur-jauge': number(0, 180),
  'cuisine-anneau': minutes(60),
  'cuisine-cadran': minutes(50, true),
  'distance-jauge': { reading: 'distance', min: 0.1, max: 10_000, log: true },
  'ecran-anneau': number(0, 120),
  'ecran-barre': minutes(360),
  'ecran-jauge': number(0, 120),
  'energie-barre': percent,
  'energie-jauge': percent,
  'energie-pile': percent,
  'flamme-anneau': number(0, 30),
  'indices-anneau': number(0, 140),
  'indices-barre': percent,
  'indices-jauge': number(0, 10),
  'itineraire-barre': percent,
  'jauges-anneau': percent,
  'jauges-barre': percent,
  'jauges-jauge': percent,
  'jauges-pile': percent,
  'lecture-barre': number(0, 380),
  'liste-anneau': fraction,
  'liste-barre': fraction,
  'minuteur-anneau': minutes(30),
  'minuteur-cadran': minutes(30),
  'mode-anneau': minutes(22),
  'pas-anneau': number(0, 10_000),
  'pas-barre': number(0, 28),
  'pas-jauge': number(0, 10_000),
  'pomodoro-anneau': minutes(50),
  'pomodoro-cadran': minutes(50, true),
  'progression-anneau': fraction,
  'progression-barre': percent,
  'progression-jauge': percent,
  'rebours-anneau': { reading: 'nombre', min: 0, max: 30, invert: true },
  'reponse-anneau': minutes(10, true),
  'ressenti-jauge': number(-10, 40),
  'serie-anneau': number(0, 30),
  'soleil-jauge': { reading: 'heure', min: 300, max: 1140 },
  'sommeil-barre': minutes(500),
  'sondage-anneau': percent,
  'sondage-barre': percent,
  'sondage-jauge': percent,
  'vitesse-cadran': number(0, 180),
  'vitesse-jauge': number(0, 180),
};

/** Comment chaque habillage pose sa pièce, tel que le générateur la dessine. */
const SKINS = {
  anneau: { full: 360, floor: 0.03, ceil: 0.999 },
  jauge: { full: 180, floor: 0.03, ceil: 1 },
  barre: { full: 172, minWidth: 16 },
  pile: { full: 158, minWidth: 22 },
  lecteur: { full: 180, minWidth: 0 },
  /** L'aiguille d'un compteur part de 135° sur 270° et sort du cache du pivot (8) ; le secteur d'un minuteur s'ouvre de midi, sous le disque blanc du centre (40). */
  cadran: { needleStart: 135, needleSweep: 270, pivot: 8, disc: 40, floor: 0.02, ceil: 0.98 },
} as const;

const across = (from: string, to: string): StickerGaugePaint => ({ gradient: { from, to, x1: 0, y1: 0, x2: 1, y2: 0 } });

/** La pile du générateur rougit jusqu'à 20 %, jaunit jusqu'à la moitié, verdit au-delà : le dessin ne garde que le dégradé de son exemple. */
const PILE_BANDS = {
  paint: across('#22c55e', '#a3e635'),
  bands: [
    { upTo: 0.2, paint: across('#ef4444', '#fb7185') },
    { upTo: 0.5, paint: across('#f59e0b', '#fde047') },
  ],
} as const;

/** L'écart admis entre la pièce dessinée et la pièce que la lecture pose, en part de sa course. */
export const GAUGE_TOLERANCE = 0.05;

type Arc = { readonly cx: number; readonly cy: number; readonly r: number; readonly start: number; readonly sweep: number };

const DEGREES = 180 / Math.PI;
const round = (n: number, digits = 2): number => Number(n.toFixed(digits));

/** Le centre et les angles d'un arc de cercle SVG, depuis ses deux bouts (SVG 1.1, F.6.5). */
export function arcOf(x1: number, y1: number, radius: number, large: boolean, clockwise: boolean, x2: number, y2: number): Arc {
  const [hx, hy] = [(x1 - x2) / 2, (y1 - y2) / 2];
  const r = Math.max(radius, Math.hypot(hx, hy));
  const root = Math.sqrt(Math.max(0, (r * r - hx * hx - hy * hy) / (hx * hx + hy * hy || 1)));
  const sign = large === clockwise ? -1 : 1;
  const [ox, oy] = [sign * root * hy, -sign * root * hx];
  const [cx, cy] = [ox + (x1 + x2) / 2, oy + (y1 + y2) / 2];
  const start = Math.atan2(y1 - cy, x1 - cx) * DEGREES;
  const raw = Math.atan2(y2 - cy, x2 - cx) * DEGREES - start;
  const sweep = clockwise ? (raw < 0 ? raw + 360 : raw) : raw > 0 ? raw - 360 : raw;
  return { cx, cy, r, start, sweep };
}

const NUMBER = /-?\d*\.?\d+(?:e-?\d+)?/g;

/** Un tracé `M x y A r r 0 grand sens x y`, au besoin précédé d'un rayon `M c L p` (le secteur d'un minuteur). */
function arcPath(d: string): Arc | null {
  const found = /M\s*(-?[\d.]+)[ ,](-?[\d.]+)\s*(?:L\s*(-?[\d.]+)[ ,](-?[\d.]+)\s*)?A\s*([\d.]+)[ ,]([\d.]+)[ ,]0[ ,]([01])[ ,]?([01])[ ,]?(-?[\d.]+)[ ,](-?[\d.]+)\s*Z?\s*$/.exec(d.trim());
  if (found === null) return null;
  const values = found.slice(1).map((value) => (value === undefined ? null : Number(value)));
  const [mx, my, lx, ly, r, , large, clockwise, ex, ey] = values;
  const [x1, y1] = lx === null || ly === null ? [mx, my] : [lx, ly];
  if (x1 === null || y1 === null || x1 === undefined || y1 === undefined || r === null || r === undefined || ex === null || ex === undefined || ey === null || ey === undefined) return null;
  return onWholeDegree(arcOf(x1, y1, r, large === 1, clockwise === 1, ex, ey), x1, y1, ex, ey);
}

/**
 * Le générateur part d'un angle entier, depuis un point exact, et arrondit le
 * point d'arrivée au dixième : le centre se recalcule depuis le départ, à
 * l'angle entier le plus proche, puis le balayage depuis ce centre.
 */
function onWholeDegree(arc: Arc, x1: number, y1: number, x2: number, y2: number): Arc {
  const whole = Math.round(arc.start);
  const start = whole <= -180 ? whole + 360 : whole;
  const cx = x1 - arc.r * Math.cos(start / DEGREES);
  const cy = y1 - arc.r * Math.sin(start / DEGREES);
  const raw = Math.atan2(y2 - cy, x2 - cx) * DEGREES - start;
  const sweep = arc.sweep >= 0 ? (raw < 0 ? raw + 360 : raw) : raw > 0 ? raw - 360 : raw;
  return { cx, cy, r: arc.r, start, sweep };
}

/** Un tracé `M x y L x y` : une aiguille, son pivot au premier point. */
function needlePath(d: string): { readonly cx: number; readonly cy: number; readonly length: number; readonly angle: number } | null {
  if (!/^M\s*-?[\d.]+[ ,]-?[\d.]+\s*L\s*-?[\d.]+[ ,]-?[\d.]+$/.test(d.trim())) return null;
  const [cx, cy, x, y] = (d.match(NUMBER) ?? []).map(Number);
  if (cx === undefined || cy === undefined || x === undefined || y === undefined) return null;
  return { cx, cy, length: Math.hypot(x - cx, y - cy), angle: Math.atan2(y - cy, x - cx) * DEGREES };
}

const hexOf = (paint: StickerGaugePaint | null): string | null => (paint !== null && 'color' in paint ? paint.color : null);

/** La pièce de la jauge, et la course qu'elle montre dans le dessin (en part de sa course entière). */
type Read = { readonly piece: StickerGaugePiece; readonly shown: number | null };

function arcPiece(graduated: Graduated, full: number): Read | null {
  const arc = graduated.d === null ? null : arcPath(graduated.d);
  if (arc === null || graduated.stroke === null) return null;
  const sweep = Math.sign(arc.sweep) * full;
  return {
    piece: { kind: 'arc', cx: round(arc.cx), cy: round(arc.cy), r: round(arc.r), start: round(arc.start), sweep, width: round(graduated.sw), cap: graduated.cap, paint: graduated.stroke, opacity: round(graduated.opacity) },
    shown: arc.sweep / sweep,
  };
}

function sectorPiece(graduated: Graduated): Read | null {
  const arc = graduated.d === null ? null : arcPath(graduated.d);
  if (arc === null || graduated.fill === null) return null;
  const { disc } = SKINS.cadran;
  return {
    piece: { kind: 'arc', cx: round(arc.cx), cy: round(arc.cy), r: round((arc.r + disc) / 2), start: round(arc.start), sweep: 360, width: round(arc.r - disc), cap: 'butt', paint: graduated.fill, opacity: round(graduated.opacity) },
    shown: arc.sweep / 360,
  };
}

function needlePiece(graduated: Graduated): Read | null {
  const needle = graduated.d === null ? null : needlePath(graduated.d);
  if (needle === null || graduated.stroke === null) return null;
  const { needleStart, needleSweep, pivot } = SKINS.cadran;
  const turned = (((needle.angle - needleStart) % 360) + 360) % 360;
  return {
    piece: { kind: 'aiguille', cx: round(needle.cx), cy: round(needle.cy), from: pivot, to: round(needle.length), start: needleStart, sweep: needleSweep, width: round(graduated.sw), cap: graduated.cap, paint: graduated.stroke, opacity: round(graduated.opacity) },
    shown: turned / needleSweep,
  };
}

function barPiece(graduated: Graduated, skin: { readonly full: number; readonly minWidth: number }, banded = false): Read | null {
  if (graduated.tag !== 'rect' || graduated.fill === null) return null;
  const paint = banded ? { paint: PILE_BANDS.paint, bands: PILE_BANDS.bands } : { paint: graduated.fill };
  return {
    piece: { kind: 'barre', x: round(graduated.x), y: round(graduated.y), width: skin.full, height: round(graduated.height), radius: round(graduated.rx), floor: skin.minWidth, ...paint, opacity: round(graduated.opacity) },
    shown: graduated.width <= skin.minWidth ? null : graduated.width / skin.full,
  };
}

function knobPiece(graduated: Graduated, on: number): Read | null {
  const fill = hexOf(graduated.fill);
  if (graduated.tag !== 'circle' || fill === null) return null;
  return { piece: { kind: 'bouton', on, r: round(graduated.r), fill, stroke: hexOf(graduated.stroke), strokeWidth: round(graduated.sw) }, shown: null };
}

/** Les pièces d'un habillage, dans l'ordre du dessin, et la plage de fraction qu'il peint. */
function piecesOf(skin: string, graduated: readonly Graduated[]): { readonly reads: readonly (Read | null)[]; readonly floor: number; readonly ceil: number } | null {
  const [first, second] = graduated;
  if (first === undefined) return null;
  switch (skin) {
    case 'anneau':
      return graduated.length === 1 ? { reads: [arcPiece(first, SKINS.anneau.full)], floor: SKINS.anneau.floor, ceil: SKINS.anneau.ceil } : null;
    case 'jauge':
      return second === undefined ? null : { reads: [arcPiece(first, SKINS.jauge.full), knobPiece(second, 0)], floor: SKINS.jauge.floor, ceil: SKINS.jauge.ceil };
    case 'barre':
    case 'pile':
      return graduated.length === 1 ? { reads: [barPiece(first, SKINS[skin], skin === 'pile')], floor: 0, ceil: 1 } : null;
    case 'lecteur':
      return second === undefined ? null : { reads: [barPiece(first, SKINS.lecteur), knobPiece(second, 0)], floor: 0, ceil: 1 };
    case 'cadran':
      return graduated.length === 1 ? { reads: [needlePiece(first) ?? sectorPiece(first)], floor: SKINS.cadran.floor, ceil: SKINS.cadran.ceil } : null;
    default:
      return null;
  }
}

const IDENTITY: StickerGaugeMatrix = [1, 0, 0, 1, 0, 0];
const rounded = ([a, b, c, d, e, f]: StickerGaugeMatrix): StickerGaugeMatrix => [round(a, 6), round(b, 6), round(c, 6), round(d, 6), round(e, 6), round(f, 6)];
const sameMatrix = (a: StickerGaugeMatrix, b: StickerGaugeMatrix): boolean => a.every((value, i) => Math.abs(value - (b[i] ?? 0)) < 1e-6);

/** Ce que la lecture pose, mesuré comme le dessin : l'angle parcouru d'un arc, la largeur d'une barre, l'angle d'une aiguille. */
function course(gauge: StickerGauge, at: number): number | null {
  const [shape] = stickerGaugeShapes(gauge, at);
  const [piece] = gauge.pieces;
  if (shape === undefined || piece === undefined) return null;
  if (shape.kind === 'arc' && piece.kind === 'arc') return (shape.to - shape.from) / piece.sweep;
  if (shape.kind === 'barre' && piece.kind === 'barre') return shape.width / piece.width;
  if (piece.kind === 'aiguille') return at;
  return null;
}

export type GaugeVerdict = { readonly gauge: StickerGauge } | { readonly refused: string };

/**
 * La jauge d'un dessin du pack « instants », lue dans l'emplacement `slot`
 * dont le texte d'exemple est `text` ; un refus dit pourquoi la pièce reste
 * dessinée.
 */
export function gaugeOf(name: string, graduated: readonly Graduated[], slot: string, text: string): GaugeVerdict {
  const reading = GAUGE_READINGS[name];
  if (reading === undefined) return { refused: 'aucune valeur écrite ne commande la pièce' };
  const skin = name.slice(name.lastIndexOf('-') + 1);
  const ordered = [...graduated].sort((a, b) => a.index - b.index);
  const read = piecesOf(skin, ordered);
  if (read === null || read.reads.some((piece) => piece === null)) return { refused: `pièces illisibles pour l'habillage « ${skin} »` };
  const matrix = ordered[0]?.m ?? IDENTITY;
  if (ordered.some((piece) => !sameMatrix(piece.m, matrix))) return { refused: 'les pièces ne partagent pas une matrice' };
  const pieces = read.reads.flatMap((piece) => (piece === null ? [] : [piece.piece]));
  const gauge: StickerGauge = {
    slot,
    ...reading,
    floor: read.floor,
    ceil: read.ceil,
    ...(sameMatrix(matrix, IDENTITY) ? {} : { m: rounded(matrix) }),
    pieces,
  };
  if (!stickerGaugeSchema.safeParse(gauge).success) return { refused: 'jauge hors du format' };
  const at = stickerGaugeFraction(gauge, text);
  if (at === null) return { refused: `l'exemple « ${text} » ne se lit pas` };
  const shown = read.reads[0]?.shown ?? null;
  const posed = course(gauge, at);
  if (shown !== null && posed !== null && Math.abs(shown - posed) > GAUGE_TOLERANCE) {
    return { refused: `l'exemple « ${text} » pose la pièce à ${round(posed)}, le dessin la montre à ${round(shown)}` };
  }
  return { gauge };
}
