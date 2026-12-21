/**
 * LES CADRANS À AIGUILLES (#23606) : l'heure y est DESSINÉE, pas écrite.
 *
 * Une aiguille est un polygone qui passe par le pivot (un disque près duquel
 * elle tourne) et s'en éloigne d'au moins `MIN_REACH`. Son angle est celui de
 * sa pointe, le sommet le plus éloigné du pivot. Le relevé n'accepte un cadran
 * que si deux aiguilles montrent EXACTEMENT l'heure du titre, à `TOLERANCE`
 * degrés près : la plus courte les heures, la plus longue les minutes. Une
 * aiguille animée (la trotteuse qui tourne) n'est pas une donnée.
 */
import {
  catalogueInstantClockTime,
  catalogueInstantHandAngle,
  type CatalogueInstantClock,
  type CatalogueInstantHand,
  type CatalogueInstantLayer,
} from '@meeshy/shared/types/sticker-catalogue-instants';

export type Point = readonly [number, number];
export type Polygon = {
  readonly d: string;
  readonly points: readonly Point[];
  readonly layer: CatalogueInstantLayer;
  readonly animated: readonly string[];
  readonly spins: boolean;
};
export type Disc = { readonly cx: number; readonly cy: number; readonly r: number; readonly fill: string | null };

const MIN_REACH = 20;
const PIVOT_SLACK = 8;
export const TOLERANCE = 8;

const round = (n: number): number => Number(n.toFixed(2));
const angleOf = (pivot: Point, tip: Point): number => {
  const degrees = (Math.atan2(tip[0] - pivot[0], -(tip[1] - pivot[1])) * 180) / Math.PI;
  return (degrees + 360) % 360;
};
const gap = (a: number, b: number): number => {
  const raw = Math.abs(a - b) % 360;
  return raw > 180 ? 360 - raw : raw;
};

/** Le point du segment [a, b] le plus proche de `p`, et sa distance. */
const distanceToSegment = (p: Point, a: Point, b: Point): number => {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
};

type Candidate = { readonly polygon: Polygon; readonly reach: number; readonly angle: number };

const candidateOf = (polygon: Polygon, pivot: Point): Candidate | null => {
  if (polygon.spins || polygon.points.length < 3) return null;
  const tip = polygon.points.reduce((far, p) => (Math.hypot(p[0] - pivot[0], p[1] - pivot[1]) > Math.hypot(far[0] - pivot[0], far[1] - pivot[1]) ? p : far));
  const reach = Math.hypot(tip[0] - pivot[0], tip[1] - pivot[1]);
  const base = polygon.points.reduce((near, p) => (Math.hypot(p[0] - tip[0], p[1] - tip[1]) > Math.hypot(near[0] - tip[0], near[1] - tip[1]) ? p : near));
  if (reach < MIN_REACH || distanceToSegment(pivot, base, tip) > PIVOT_SLACK) return null;
  return { polygon, reach, angle: angleOf(pivot, tip) };
};

const handOf = (unit: CatalogueInstantHand['unit'], candidate: Candidate, digest: (d: string) => string): CatalogueInstantHand => ({
  unit,
  angle: round(candidate.angle),
  points: candidate.polygon.points.map(([x, y]) => [round(x), round(y)] as const),
  layers: [candidate.polygon.layer],
  pd: digest(candidate.polygon.d),
});

/**
 * Le cadran d'un dessin dont le titre dit l'heure (« Heure · cadran · 18:42 »),
 * ou `null` si deux aiguilles ne la montrent pas.
 */
export function clockOf(
  title: string,
  polygons: readonly Polygon[],
  discs: readonly Disc[],
  slot: string,
  digest: (d: string) => string,
): { readonly clock: CatalogueInstantClock; readonly animated: readonly string[] } | null {
  const text = /(\d{1,2}[:h]\d{2})/u.exec(title)?.[1];
  const time = text === undefined ? null : catalogueInstantClockTime(text);
  if (text === undefined || time === null) return null;
  const expected = { heure: catalogueInstantHandAngle('heure', time), minute: catalogueInstantHandAngle('minute', time) };
  const found = discs.flatMap((disc) => {
    const candidates = polygons.flatMap((polygon) => candidateOf(polygon, [disc.cx, disc.cy]) ?? []);
    const hour = candidates.filter((c) => gap(c.angle, expected.heure) <= TOLERANCE);
    const minute = candidates.filter((c) => gap(c.angle, expected.minute) <= TOLERANCE);
    const pair = hour.flatMap((h) => minute.filter((m) => m !== h && m.reach > h.reach).map((m) => [h, m] as const))[0];
    return pair === undefined ? [] : [{ disc, pair }];
  });
  const best = found[0];
  if (best === undefined) return null;
  const [hour, minute] = best.pair;
  return {
    clock: {
      slot,
      text,
      cx: round(best.disc.cx),
      cy: round(best.disc.cy),
      hands: [handOf('heure', hour, digest), handOf('minute', minute, digest)],
      cap: best.disc.fill === null ? null : { r: round(best.disc.r), fill: best.disc.fill },
    },
    animated: [...new Set([...hour.polygon.animated, ...minute.polygon.animated])].sort(),
  };
}
