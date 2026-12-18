/**
 * LES AFFICHEURS À SEGMENTS (#23630) : l'heure y est ALLUMÉE, pas écrite.
 *
 * Le dessin ne peint que les segments allumés : un « 2 » en a cinq, un « 9 »
 * six, et les positions éteintes n'existent pas dans le SVG. Le relevé range
 * chaque segment dans son chiffre (deux de chaque côté des deux points), lui
 * donne son rôle (a b c d e f g), vérifie que les segments présents écrivent
 * EXACTEMENT l'heure du titre, puis reconstitue chaque position éteinte en
 * déplaçant celle d'un autre chiffre qui l'a, du décalage que leurs segments
 * communs mesurent.
 */
import {
  CATALOGUE_INSTANT_DIGIT_SEGMENTS,
  catalogueInstantClockTime,
  catalogueInstantTimeDigits,
  type CatalogueInstantDisplay,
  type CatalogueInstantSegment,
} from '@meeshy/shared/types/sticker-catalogue-instants';

import type { Disc, Point, Polygon } from './clock';

const ROLES = ['a', 'b', 'c', 'd', 'e', 'f', 'g'] as const;
type Role = (typeof ROLES)[number];

/** Deux segments horizontaux d'un même chiffre ont leurs centres à moins de cette distance. */
const SAME_DIGIT = 12;
/** Les deux points sont deux disques l'un au-dessus de l'autre, à cet écart près. */
const COLON_SLACK = 3;

type Segment = { readonly polygon: Polygon; readonly cx: number; readonly cy: number; readonly horizontal: boolean };

const round = (n: number): number => Number(n.toFixed(2));
const mean = (values: readonly number[]): number => values.reduce((sum, v) => sum + v, 0) / values.length;

const segmentOf = (polygon: Polygon): Segment => {
  const xs = polygon.points.map(([x]) => x);
  const ys = polygon.points.map(([, y]) => y);
  return { polygon, cx: mean(xs), cy: mean(ys), horizontal: Math.max(...xs) - Math.min(...xs) > Math.max(...ys) - Math.min(...ys) };
};

/** Les centres des chiffres d'un côté des deux points, pris sur leurs segments horizontaux. */
const columns = (segments: readonly Segment[]): readonly number[] =>
  [...segments.filter((s) => s.horizontal)]
    .sort((a, b) => a.cx - b.cx)
    .reduce<readonly (readonly number[])[]>((groups, s) => {
      const last = groups.at(-1);
      return last !== undefined && s.cx - mean(last) < SAME_DIGIT ? [...groups.slice(0, -1), [...last, s.cx]] : [...groups, [s.cx]];
    }, [])
    .map(mean);

/**
 * Les deux chiffres d'un côté. Un chiffre sans segment horizontal (un « 1 »)
 * se place à un pas de son voisin, du côté où ses segments sont.
 */
const sideCenters = (side: readonly Segment[], found: readonly number[], pitch: number | null): readonly number[] | null => {
  if (found.length === 2) return found;
  const only = found[0];
  if (found.length !== 1 || only === undefined || pitch === null) return null;
  const away = side.filter((s) => Math.abs(s.cx - only) > pitch / 2);
  if (away.length === 0) return null;
  return mean(away.map((s) => s.cx)) < only ? [only - pitch, only] : [only, only + pitch];
};

const roleOf = (segment: Segment, center: number, top: number, bottom: number): Role => {
  const mid = (top + bottom) / 2;
  const quarter = (bottom - top) / 4;
  if (segment.horizontal) return segment.cy < mid - quarter ? 'a' : segment.cy > mid + quarter ? 'd' : 'g';
  const upper = segment.cy < mid;
  return segment.cx > center ? (upper ? 'b' : 'c') : upper ? 'f' : 'e';
};

type Digit = ReadonlyMap<Role, Segment>;

const centroidOf = (segment: Segment): Point => [segment.cx, segment.cy];

/** Une position éteinte : celle du chiffre qui partage le plus de segments avec lui, déplacée de leur écart moyen. */
const rebuilt = (digits: readonly Digit[], at: number, role: Role): readonly Point[] | null => {
  const self = digits[at] as Digit;
  const donors = digits
    .flatMap((donor, index) => (index === at || !donor.has(role) ? [] : [{ donor, index, common: ROLES.filter((r) => self.has(r) && donor.has(r)) }]))
    .sort((x, y) => y.common.length - x.common.length || Math.abs(x.index - at) - Math.abs(y.index - at));
  const best = donors[0];
  if (best === undefined || best.common.length === 0) return null;
  const shifts = best.common.map((r) => {
    const [sx, sy] = centroidOf(self.get(r) as Segment);
    const [dx, dy] = centroidOf(best.donor.get(r) as Segment);
    return [sx - dx, sy - dy] as const;
  });
  const [tx, ty] = [mean(shifts.map(([x]) => x)), mean(shifts.map(([, y]) => y))];
  return (best.donor.get(role) as Segment).polygon.points.map(([x, y]) => [x + tx, y + ty] as const);
};

/**
 * L'afficheur d'un dessin dont le titre dit l'heure (« Heure · segments ·
 * 23:59 »), ou `null` si ses segments ne l'écrivent pas exactement.
 */
export function displayOf(
  title: string,
  polygons: readonly Polygon[],
  discs: readonly Disc[],
  slot: string,
  digest: (d: string) => string,
): { readonly display: CatalogueInstantDisplay; readonly animated: readonly string[] } | null {
  const text = /(\d{1,2}[:h]\d{2})/u.exec(title)?.[1];
  const time = text === undefined ? null : catalogueInstantClockTime(text);
  if (text === undefined || time === null) return null;
  const colon = discs.find((disc) => discs.some((other) => other !== disc && Math.abs(other.cx - disc.cx) <= COLON_SLACK && Math.abs(other.cy - disc.cy) > disc.r * 2));
  const quads = polygons.filter((p) => p.points.length === 4 && !p.spins && p.layer.fill !== null);
  const fills = [...new Set(quads.map((p) => p.layer.fill))];
  const ink = fills.map((fill) => quads.filter((p) => p.layer.fill === fill)).sort((x, y) => y.length - x.length)[0];
  if (colon === undefined || ink === undefined || ink.length < 7) return null;
  const segments = ink.map(segmentOf);
  const left = segments.filter((s) => s.cx < colon.cx);
  const right = segments.filter((s) => s.cx > colon.cx);
  const [foundLeft, foundRight] = [columns(left), columns(right)];
  const pitchOf = (found: readonly number[]): number | null => (found.length === 2 ? (found[1] as number) - (found[0] as number) : null);
  const leftCenters = sideCenters(left, foundLeft, pitchOf(foundRight));
  const rightCenters = sideCenters(right, foundRight, pitchOf(foundLeft));
  if (leftCenters === null || rightCenters === null) return null;
  const sides = [
    { members: left, centers: leftCenters },
    { members: right, centers: rightCenters },
  ];
  const cells = sides.flatMap(({ members, centers }) =>
    centers.map((center, index) => members.filter((s) => centers.reduce((near, c, i) => (Math.abs(s.cx - c) < Math.abs(s.cx - (centers[near] as number)) ? i : near), 0) === index).map((s) => ({ s, center }))),
  );
  const digits = cells.map((cell): Digit | null => {
    const ys = cell.flatMap(({ s }) => s.polygon.points.map(([, y]) => y));
    const [top, bottom] = [Math.min(...ys), Math.max(...ys)];
    const roles = cell.map(({ s, center }) => [roleOf(s, center, top, bottom), s] as const);
    const map = new Map(roles);
    return map.size === roles.length ? map : null;
  });
  if (digits.some((digit) => digit === null)) return null;
  const known = digits as readonly Digit[];
  const expected = catalogueInstantTimeDigits(time).map((digit) => CATALOGUE_INSTANT_DIGIT_SEGMENTS[digit] as string);
  if (known.some((digit, at) => ROLES.filter((r) => digit.has(r)).join('') !== expected[at])) return null;
  const built = known.map((digit, at) =>
    ROLES.map((role): CatalogueInstantSegment | null => {
      const drawn = digit.get(role);
      if (drawn !== undefined) return { points: drawn.polygon.points.map(([x, y]) => [round(x), round(y)] as const), pd: digest(drawn.polygon.d) };
      const points = rebuilt(known, at, role);
      return points === null ? null : { points: points.map(([x, y]) => [round(x), round(y)] as const), pd: null };
    }),
  );
  if (built.some((digit) => digit.some((segment) => segment === null))) return null;
  return {
    display: { slot, text, layers: [ink[0]?.layer ?? { fill: null, stroke: null, sw: 0, opacity: 1 }], digits: built as readonly (readonly CatalogueInstantSegment[])[] },
    animated: [...new Set(ink.flatMap((p) => p.animated))].sort(),
  };
}
